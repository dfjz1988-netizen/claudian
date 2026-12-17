import { randomUUID } from 'node:crypto';

import { appendExecutionContext } from '@/core/prompt/promptContext';
import {
  type ACPContentBlock,
  ACPInteractionController,
  type ACPPromptResponse,
  ACPRequestedTurn,
  type ACPRequestPermissionRequest,
  type ACPRequestPermissionResponse,
  type ACPSessionConfigOption,
  type ACPSessionModelState,
  type ACPSessionNotification,
  buildACPUsageInfo,
} from '@/providers/acp';

import {
  type ProviderExecutionRequest,
  type ProviderExecutionRun,
  type ProviderExecutionSession,
  type ProviderSessionConfig,
  type ProviderSessionEvent,
  type ProviderSessionInvalidation,
  type ProviderSessionSnapshot,
  type ProviderSessionStatus,
  RequestedRunChannel,
  SessionSnapshotState,
} from '../../../core/execution';
import type { ProviderRuntimeHost } from '../../../core/providers/ProviderRuntimeHost';
import {
  CODEBUDDY_MODE_CONFIG_ID,
  CODEBUDDY_MODEL_CONFIG_ID,
  CODEBUDDY_REASONING_CONFIG_ID,
  type CodeBuddyModel,
  decodeCodeBuddyModelId,
  readCodeBuddyConfigValue,
  readCodeBuddySessionModels,
  readCodeBuddyThinkingLevels,
} from '../models';
import {
  createCodeBuddyToolStreamAdapter,
  withCodeBuddyToolTitle,
} from '../normalization/codebuddyToolNormalization';
import { resolveCodeBuddyNativeMode } from '../permissionModes';
import { resolveCodeBuddyLaunchSpec } from '../runtime/CodeBuddyExecutionContext';
import { parseCodeBuddyProviderState } from '../types';
import { CODEBUDDY_ACP_ARGS, CodeBuddyNativeConnection } from './CodeBuddyNativeConnection';
import { describeCodeBuddyPermission } from './codebuddyPermission';

export interface CodeBuddyLiveModelSink {
  mergeLiveModels(models: CodeBuddyModel[], defaultModelId: string | null): Promise<unknown>;
}

export interface CodeBuddyExecutionSessionOptions {
  readonly modelSink?: CodeBuddyLiveModelSink;
}

interface ActiveExecution {
  readonly abortController: AbortController;
  /** Set once the run starts native work; cancelling before any prompt then retires the process. */
  nativeTouched: boolean;
  /** The in-flight `session/prompt`; only it can confirm cancellation. */
  prompt: Promise<ACPPromptResponse> | null;
  readonly request: ProviderExecutionRequest;
  readonly run: RequestedRunChannel;
  readonly turn: ACPRequestedTurn;
}

interface NativeOwner {
  configOptions: ACPSessionConfigOption[];
  initialized: boolean;
  loadedSessionId: string | null;
  readonly native: CodeBuddyNativeConnection;
  unsubscribe: () => void;
}

const CANCEL_SETTLE_TIMEOUT_MS = 2_000;

const RESTRICTED_TOOL_POLICY_MESSAGE = 'CodeBuddy native tools cannot enforce this restricted tool policy. Use a regular chat with native approvals.';

export class CodeBuddyExecutionSession implements ProviderExecutionSession {
  readonly providerId = 'codebuddy' as const;
  readonly sessionInstanceId = randomUUID();

  private active: ActiveExecution | null = null;
  private cancellationFlight: Promise<void> | null = null;
  private disposalFlight: Promise<void> | null = null;
  private disposed = false;
  private nativeConversationContextEstablished: boolean;
  private nativeOwner: NativeOwner | null = null;
  private nativeStartupFlight: Promise<NativeOwner> | null = null;
  private providerSessionId: string | undefined;
  private readonly interactionController: ACPInteractionController;
  private readonly state: SessionSnapshotState;
  private readonly tools = new Map<string, Record<string, unknown>>();

  constructor(
    private readonly host: ProviderRuntimeHost,
    private readonly config: ProviderSessionConfig,
    private readonly options: CodeBuddyExecutionSessionOptions = {},
  ) {
    this.providerSessionId = config.resumeSeed?.providerSessionId;
    const providerState = parseCodeBuddyProviderState(config.resumeSeed?.providerState);
    this.state = new SessionSnapshotState({
      providerId: this.providerId,
      providerState: { ...providerState },
      readProviderSessionId: () => this.providerSessionId,
      sessionInstanceId: this.sessionInstanceId,
    });
    this.nativeConversationContextEstablished = Boolean(
      this.providerSessionId && providerState.nativeConversationContextEstablished !== false,
    );
    this.interactionController = new ACPInteractionController({
      getTurnId: () => this.active?.run.turnId ?? null,
      interactionPort: config.interactionPort,
      presentPermission: request => describeCodeBuddyPermission(request, config.workingDirectory) ?? {
        description: request.toolCall.title || 'CodeBuddy permission request',
        toolName: request.toolCall.title || request.toolCall.kind || 'tool',
      },
      sessionInstanceId: this.sessionInstanceId,
    });
  }

  execute(request: ProviderExecutionRequest): ProviderExecutionRun {
    if (this.disposed) throw new Error('CodeBuddy execution session is disposed.');
    if (this.active) throw new Error('CodeBuddy execution session is already executing.');
    const run = new RequestedRunChannel({
      onCancel: source => { void this.#cancelRun(run, source === 'abort-signal' ? 'aborted' : 'cancelled'); },
      sessionInstanceId: this.sessionInstanceId,
    });
    const active: ActiveExecution = {
      abortController: new AbortController(),
      nativeTouched: false,
      prompt: null,
      request,
      run,
      turn: new ACPRequestedTurn({
        run,
        toolStreamAdapter: createCodeBuddyToolStreamAdapter(),
      }),
    };
    this.active = active;
    this.tools.clear();
    this.#updateSnapshot('executing');
    this.#emitCurrentSnapshot();
    run.attachAbortSignal(request.signal);
    if (!run.isCancellationRequested) void this.#performExecution(active);
    return run;
  }

  cancel(): void {
    this.active?.run.cancel();
  }

  getSnapshot(): ProviderSessionSnapshot {
    return this.state.getSnapshot();
  }

  getStatus(): ProviderSessionStatus {
    return this.state.status;
  }

  onEvent(listener: (event: ProviderSessionEvent) => void): () => void {
    return this.state.onEvent(listener);
  }

  dispose(): Promise<void> {
    if (this.disposalFlight) return this.disposalFlight;
    this.disposed = true;
    this.disposalFlight = (async () => {
      try {
        const active = this.active;
        if (active) await this.#cancelRun(active.run, 'session-disposed');
        if (this.cancellationFlight) await this.cancellationFlight;
        await this.#shutdownNative();
      } finally {
        this.interactionController.dispose();
        this.state.clearListeners();
        this.#updateSnapshot('disposed');
      }
    })();
    return this.disposalFlight;
  }

  async #performExecution(active: ActiveExecution): Promise<void> {
    if (active.request.toolPolicy.kind !== 'provider-default') {
      this.#failRecoverable(active, new Error(RESTRICTED_TOOL_POLICY_MESSAGE));
      return;
    }
    if (active.request.configuration.permissionMode && active.request.configuration.permissionMode !== 'default') {
      this.#failRecoverable(active, new Error('CodeBuddy only supports verified default permission mode in this plugin.'));
      return;
    }
    if (active.request.input.some(block => block.type !== 'text')) {
      this.#failRecoverable(active, new Error('CodeBuddy currently supports text input only.'));
      return;
    }
    let unsubscribeClose: (() => void) | undefined;
    try {
      if (this.cancellationFlight) await this.cancellationFlight;
      if (this.#isCancellationRequested(active)) return;
      active.nativeTouched = true;
      const owner = await this.#ensureSession(active);
      if (this.#isCancellationRequested(active)) return;
      await this.#applyConfiguration(owner, active);
      if (this.#isCancellationRequested(active)) return;
      const sessionId = this.providerSessionId!;
      active.turn.beginLiveOutput();
      const closed = new Promise<never>((_resolve, reject) => {
        unsubscribeClose = owner.native.onClose(error => reject(new Error('CodeBuddy transport closed', { cause: error })));
      });
      const blocks = buildPromptBlocks(active.request);
      // Consumers treat the first user boundary as the turn's own input; CodeBuddy does not echo it.
      active.run.emit({ content: getInputText(active.request), type: 'user_message_started' });
      const prompt = owner.native.prompt({ prompt: blocks, sessionId });
      active.prompt = prompt;
      const response = await Promise.race([closed, prompt]);
      if (this.#isCancellationRequested(active)) return;
      this.#finishCompleted(active, response);
    } catch (error) {
      if (this.#isCancellationRequested(active)) return;
      this.#failRecoverable(active, error);
    } finally {
      unsubscribeClose?.();
      this.tools.clear();
    }
  }

  async #ensureNative(active: ActiveExecution): Promise<NativeOwner> {
    const owner = this.nativeOwner;
    if (!this.nativeStartupFlight && owner?.initialized && owner.native.isAlive()) return owner;
    let flight = this.nativeStartupFlight;
    if (!flight) {
      flight = this.#startNative(active);
      this.nativeStartupFlight = flight;
      const clear = () => { if (this.nativeStartupFlight === flight) this.nativeStartupFlight = null; };
      flight.then(clear, clear);
    }
    const started = await flight;
    this.#throwIfCancellationRequested(active);
    return started;
  }

  async #startNative(active: ActiveExecution): Promise<NativeOwner> {
    const previous = this.nativeOwner;
    if (previous) await this.#shutdownNativeOwner(previous);
    const launch = await resolveCodeBuddyLaunchSpec(this.host, CODEBUDDY_ACP_ARGS, this.config.workingDirectory);
    // A run cancelled during CLI lookup must not spawn a process that cancellation then waits on.
    this.#throwIfCancellationRequested(active);
    const native = new CodeBuddyNativeConnection({
      launch,
      requestPermission: request => this.#handlePermission(request),
      version: this.host.clientVersion ?? '0.0.0',
    });
    const owner: NativeOwner = {
      configOptions: [],
      initialized: false,
      loadedSessionId: null,
      native,
      unsubscribe: () => {},
    };
    this.nativeOwner = owner;
    try {
      owner.unsubscribe = native.onNotification(notification => {
        if (this.#isCurrentOwner(owner)) this.#handleNotification(owner, notification);
      });
      await native.initialize();
      if (this.disposed || !this.#isCurrentOwner(owner)) throw new CodeBuddyExecutionCancellationError();
      owner.initialized = true;
      return owner;
    } catch (error) {
      await this.#shutdownNativeOwner(owner).catch(() => undefined);
      throw error;
    }
  }

  async #ensureSession(active: ActiveExecution): Promise<NativeOwner> {
    if (this.providerSessionId) {
      const owner = await this.#ensureNative(active);
      if (owner.loadedSessionId === this.providerSessionId) return owner;
      const response = await owner.native.resumeSession({
        cwd: owner.native.launch.targetCwd,
        mcpServers: [],
        sessionId: this.providerSessionId,
      });
      this.#captureSessionId(response.sessionId ?? this.providerSessionId);
      owner.loadedSessionId = this.providerSessionId!;
      this.#throwIfCancellationRequested(active);
      this.#adoptConfigOptions(owner, response.configOptions, response.models);
      this.#setNativeConversationContextEstablished(true);
      this.#updateSnapshot(this.active ? 'executing' : 'idle');
      this.#emitCurrentSnapshot();
      return owner;
    }
    const owner = await this.#ensureNative(active);
    const response = await owner.native.newSession({
      cwd: owner.native.launch.targetCwd,
      mcpServers: [],
    });
    // Publish the recoverable locator even when cancellation won the race.
    this.#captureSessionId(response.sessionId);
    owner.loadedSessionId = this.providerSessionId!;
    this.#setNativeConversationContextEstablished(false);
    this.#emitCurrentSnapshot();
    this.#throwIfCancellationRequested(active);
    this.#adoptConfigOptions(owner, response.configOptions, response.models);
    return owner;
  }

  #captureSessionId(sessionId: string): void {
    this.providerSessionId = sessionId;
    if (this.state.hasProviderStateValue('bindingRetired')) this.state.deleteProviderStateValue('bindingRetired');
  }

  async #applyConfiguration(owner: NativeOwner, active: ActiveExecution): Promise<void> {
    const sessionId = this.providerSessionId!;
    const { configuration } = active.request;
    await this.#ensureDefaultMode(owner, active, sessionId);
    const requested = configuration.model ?? this.host.providerSelection.model;
    const rawModel = requested ? decodeCodeBuddyModelId(requested) ?? requested.trim() : null;
    if (rawModel) {
      const { models } = readCodeBuddySessionModels(owner.configOptions);
      if (models.length > 0 && !models.some(model => model.rawId === rawModel)) {
        throw new Error(`CodeBuddy model "${rawModel}" is not available in this session.`);
      }
      await this.#setConfigOption(owner, active, sessionId, CODEBUDDY_MODEL_CONFIG_ID, rawModel);
    }
    const reasoning = configuration.reasoning?.trim();
    const efforts = readCodeBuddyThinkingLevels(owner.configOptions);
    if (reasoning && efforts.length > 0) {
      if (!efforts.some(effort => effort.value === reasoning)) {
        throw new Error(`CodeBuddy does not support thinking level "${reasoning}".`);
      }
      await this.#setConfigOption(owner, active, sessionId, CODEBUDDY_REASONING_CONFIG_ID, reasoning);
    }
  }

  async #ensureDefaultMode(owner: NativeOwner, active: ActiveExecution, sessionId: string): Promise<void> {
    const mode = resolveCodeBuddyNativeMode();
    if (readCodeBuddyConfigValue(owner.configOptions, CODEBUDDY_MODE_CONFIG_ID) === mode) return;
    await this.#setConfigOption(owner, active, sessionId, CODEBUDDY_MODE_CONFIG_ID, mode);
    if (readCodeBuddyConfigValue(owner.configOptions, CODEBUDDY_MODE_CONFIG_ID) !== mode) {
      throw new Error('CodeBuddy safe permission mode was not confirmed. No prompt was sent.');
    }
  }

  async #setConfigOption(
    owner: NativeOwner,
    active: ActiveExecution,
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<void> {
    if (readCodeBuddyConfigValue(owner.configOptions, configId) === value) return;
    const response = await owner.native.setConfigOption({ configId, sessionId, value });
    this.#throwIfCancellationRequested(active);
    this.#adoptConfigOptions(owner, response.configOptions);
  }

  /** Only session/new and resume responses carry the full model metadata, so only they report it. */
  #adoptConfigOptions(
    owner: NativeOwner,
    configOptions: ACPSessionConfigOption[] | null | undefined,
    sessionModels?: ACPSessionModelState | null,
  ): void {
    if (!configOptions?.length) return;
    owner.configOptions = configOptions;
    if (!sessionModels) return;
    const { currentModelId, models } = readCodeBuddySessionModels(configOptions, sessionModels);
    if (models.length > 0) {
      void this.options.modelSink?.mergeLiveModels(models, currentModelId).catch(() => undefined);
    }
  }

  #handlePermission(request: ACPRequestPermissionRequest): Promise<ACPRequestPermissionResponse> {
    const active = this.active;
    const cancelled: ACPRequestPermissionResponse = { outcome: { outcome: 'cancelled' } };
    if (!active || this.#isCancellationRequested(active) || request.sessionId !== this.providerSessionId) {
      return Promise.resolve(cancelled);
    }
    const policy = active.request.toolPolicy.kind;
    if (policy === 'passive' || policy === 'read-only') return Promise.resolve(cancelled);
    if (!Array.isArray(request.options) || request.options.length === 0) {
      active.run.emit({
        level: 'warning',
        message: 'CodeBuddy requested approval without any decision options. The request was rejected.',
        type: 'notice',
      });
      return Promise.resolve(cancelled);
    }
    const merged: ACPRequestPermissionRequest = {
      ...request,
      toolCall: this.#mergeToolCall(request),
    };
    if (!describeCodeBuddyPermission(merged, this.config.workingDirectory)) {
      active.run.emit({
        level: 'warning',
        message: 'CodeBuddy requested approval without enough operation information. The request was rejected.',
        type: 'notice',
      });
      return Promise.resolve(cancelled);
    }
    return this.interactionController.requestPermission(merged, active.abortController.signal);
  }

  #mergeToolCall(request: ACPRequestPermissionRequest): ACPRequestPermissionRequest['toolCall'] {
    const stored = this.tools.get(request.toolCall.toolCallId);
    return (stored ? { ...stored, ...request.toolCall } : request.toolCall);
  }

  #handleNotification(owner: NativeOwner, notification: ACPSessionNotification): void {
    const update = notification.update;
    if (update.sessionUpdate === 'available_commands_update' || update.sessionUpdate === 'session_info_update') {
      return;
    }
    const active = this.active;
    if (update.sessionUpdate === 'config_option_update') {
      this.#adoptConfigOptions(owner, update.configOptions);
      if (active?.turn.acceptingLiveOutput && !this.#hasDefaultMode(owner)) {
        this.#failRecoverable(active, new Error('CodeBuddy changed out of default permission mode. The task was stopped.'));
      }
      return;
    }
    if (!active || this.#isCancellationRequested(active) || notification.sessionId !== this.providerSessionId) return;
    switch (update.sessionUpdate) {
      case 'current_mode_update':
        if (update.currentModeId !== 'default' && active.turn.acceptingLiveOutput) {
          this.#failRecoverable(active, new Error('CodeBuddy changed out of default permission mode. The task was stopped.'));
        }
        return;
      case 'tool_call':
      case 'tool_call_update':
        this.#recordToolUpdate(update);
        active.turn.handleUpdate(withCodeBuddyToolTitle(update));
        return;
      case 'user_message_chunk':
        // Only a steer would echo a user message; the turn's own boundary is emitted when its prompt is sent.
        if (active.turn.acceptingLiveOutput) active.turn.accept();
        return;
      default:
        active.turn.handleUpdate(update);
    }
  }

  #recordToolUpdate(update: { toolCallId: string }): void {
    this.tools.set(update.toolCallId, { ...this.tools.get(update.toolCallId), ...update });
  }

  #hasDefaultMode(owner: NativeOwner): boolean {
    const mode = readCodeBuddyConfigValue(owner.configOptions, CODEBUDDY_MODE_CONFIG_ID);
    return mode === null || mode === resolveCodeBuddyNativeMode();
  }

  #finishCompleted(active: ActiveExecution, response: ACPPromptResponse): void {
    active.turn.accept(response.userMessageId ?? undefined);
    this.#setNativeConversationContextEstablished(true);
    if (response.usage) {
      const model = active.request.configuration.model
        ? decodeCodeBuddyModelId(active.request.configuration.model) ?? undefined
        : undefined;
      const usage = buildACPUsageInfo({ model, promptUsage: response.usage });
      if (usage) active.run.emit({ type: 'usage_updated', usage });
    }
    this.#updateSnapshot('idle');
    this.#emitCurrentSnapshot();
    active.abortController.abort();
    active.run.finish({
      providerPayload: response,
      reason: response.stopReason === 'max_tokens' ? 'max-tokens' : response.stopReason === 'end_turn' ? 'completed' : 'provider-ended',
      type: 'turn_completed',
    });
    active.turn.dispose();
    this.active = null;
  }

  #failUnrecoverable(active: ActiveExecution, message: string): void {
    this.#updateSnapshot('invalidated', { message, reason: 'configuration-changed', recoverable: false });
    this.#emitCurrentSnapshot();
    active.abortController.abort();
    active.run.finish({ category: 'configuration', message, recoverable: false, type: 'execution_error' });
    active.turn.dispose();
    if (this.active === active) this.active = null;
  }

  #failRecoverable(active: ActiveExecution, error: unknown): void {
    const message = describeError(error);
    const category = classifyError(error);
    this.#updateSnapshot('invalidated', {
      message,
      reason: category === 'provider-session-missing'
        ? 'provider-session-missing'
        : category === 'transport' ? 'transport-closed' : 'provider-error',
      recoverable: true,
    });
    this.#emitCurrentSnapshot();
    active.abortController.abort();
    active.run.finish({
      category,
      message,
      ...(category === 'provider-session-missing' && this.providerSessionId
        ? { missingProviderSessionId: this.providerSessionId }
        : {}),
      recoverable: true,
      type: 'execution_error',
    });
    active.turn.dispose();
    if (this.active === active) this.active = null;
  }

  async #cancelRun(run: RequestedRunChannel, reason: string): Promise<void> {
    const active = this.active;
    if (!active || active.run !== run || run.isTerminal) return;
    if (this.cancellationFlight) return this.cancellationFlight;
    this.#updateSnapshot('cancelling');
    this.#emitCurrentSnapshot();
    active.abortController.abort();
    this.interactionController.dismissAll('cancelled');
    const owner = this.nativeOwner;
    const sessionId = this.providerSessionId;
    const prompt = active.prompt;
    this.cancellationFlight = (async () => {
      try {
        if (owner && sessionId) {
          owner.native.cancel(sessionId);
          await owner.native.flush().catch(() => undefined);
          // CodeBuddy settles a cancelled prompt at once; a process that does not is replaced.
          if (prompt && !await settleWithin(prompt, CANCEL_SETTLE_TIMEOUT_MS)) await this.#shutdownNative();
        } else if (active.nativeTouched) {
          // Startup, resume or configuration was interrupted; its native outcome is unknown.
          await this.#shutdownNative();
        }
      } catch {
        // Teardown failure cannot replace the already-requested cancellation terminal.
      } finally {
        if (!this.disposed) {
          this.#updateSnapshot('idle');
          this.#emitCurrentSnapshot();
        }
        active.run.finish({ reason, type: 'cancelled' });
        active.turn.dispose();
        if (this.active === active) this.active = null;
      }
    })().finally(() => { this.cancellationFlight = null; });
    return this.cancellationFlight;
  }

  #isCancellationRequested(active: ActiveExecution): boolean {
    return this.disposed || active.run.isCancellationRequested || this.active !== active || active.run.isTerminal;
  }

  #throwIfCancellationRequested(active: ActiveExecution): void {
    if (this.#isCancellationRequested(active)) throw new CodeBuddyExecutionCancellationError();
  }

  async #shutdownNative(): Promise<void> {
    const flight = this.nativeStartupFlight;
    const owner = this.nativeOwner;
    if (owner) await this.#shutdownNativeOwner(owner);
    if (flight) await flight.catch(() => undefined);
    const remaining = this.nativeOwner;
    if (remaining) await this.#shutdownNativeOwner(remaining);
  }

  async #shutdownNativeOwner(owner: NativeOwner): Promise<void> {
    if (this.nativeOwner === owner) {
      this.nativeOwner = null;
      owner.unsubscribe();
    }
    await owner.native.shutdown();
  }

  #isCurrentOwner(owner: NativeOwner): boolean {
    return !this.disposed && this.nativeOwner === owner;
  }

  #setNativeConversationContextEstablished(established: boolean): void {
    this.nativeConversationContextEstablished = established;
    this.state.setProviderStateValue('nativeConversationContextEstablished', established);
  }

  #updateSnapshot(status: ProviderSessionStatus, invalidation?: ProviderSessionInvalidation): void {
    if (status === 'invalidated') this.state.invalidate(invalidation!);
    else this.state.setStatus(status);
  }

  #emitCurrentSnapshot(): void {
    const active = this.active;
    const event = { snapshot: this.state.getSnapshot(), type: 'session_state_changed' as const };
    if (active && !active.run.isTerminal) {
      active.run.emit(event);
      return;
    }
    this.state.emit(event);
  }
}

class CodeBuddyExecutionCancellationError extends Error {
  constructor() {
    super('CodeBuddy execution was cancelled.');
    this.name = 'CodeBuddyExecutionCancellationError';
  }
}

function getInputText(request: ProviderExecutionRequest): string {
  return request.input.filter(block => block.type === 'text').map(block => block.text).join('\n');
}

function buildPromptBlocks(request: ProviderExecutionRequest): ACPContentBlock[] {
  const blocks: ACPContentBlock[] = [];
  const instructions = request.configuration.systemInstructions.instructions;
  if (instructions) blocks.push({ text: instructions, type: 'text' });
  const text = appendExecutionContext(getInputText(request), request.context);
  if (text) blocks.push({ text, type: 'text' });
  return blocks;
}

async function settleWithin(promise: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  let timer: number | undefined;
  const timeout = new Promise<false>(resolve => { timer = window.setTimeout(() => resolve(false), timeoutMs); });
  try {
    return await Promise.race([promise.then(() => true, () => true), timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /auth|sign[ -]?in|log[ -]?in|credential|login/i.test(message)
    ? `${message}\nSign in by running the official CodeBuddy CLI in a terminal, then retry.`
    : message;
}

function classifyError(
  error: unknown,
): 'authentication' | 'configuration' | 'provider-session-missing' | 'transport' | 'unknown' {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (/auth|sign[ -]?in|log[ -]?in|credential|login/.test(message)) return 'authentication';
  if (message.includes('failed to read session')
    || (message.includes('session') && (message.includes('not found') || message.includes('missing')))) {
    return 'provider-session-missing';
  }
  if (message.includes('transport') || message.includes('closed')) return 'transport';
  if (message.includes('model') || message.includes('thinking level') || message.includes('config')
    || message.includes('permission mode')) {
    return 'configuration';
  }
  return 'unknown';
}
