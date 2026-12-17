import { OwnedProbeRegistry } from '@/core/providers/metadata/OwnedProbeRegistry';
import { ProviderTransitionFence } from '@/core/providers/metadata/ProviderTransitionFence';
import type { ProviderRuntimeHost } from '@/core/providers/ProviderRuntimeHost';

import { CODEBUDDY_ACP_ARGS, CodeBuddyNativeConnection } from '../execution/CodeBuddyNativeConnection';
import { type CodeBuddyModel, readCodeBuddySessionModels } from '../models';
import { resolveCodeBuddyLaunchSpec } from '../runtime/CodeBuddyExecutionContext';

export interface CodeBuddyMetadata {
  readonly currentModelId: string | null;
  readonly models: CodeBuddyModel[];
}

const ABORT_MESSAGE = 'CodeBuddy metadata probe aborted';
const DISPOSED_MESSAGE = 'CodeBuddy metadata probe is disposed.';

/**
 * Reads models from a prompt-less session that is closed with its process. CodeBuddy does not
 * show ACP sessions in its conversation UI, so discovery leaves no visible conversation behind.
 */
export class CodeBuddyMetadataProbe {
  private disposeFlight: Promise<void> | null = null;
  private inFlight: Promise<CodeBuddyMetadata> | null = null;
  private readonly probes = new OwnedProbeRegistry<CodeBuddyNativeConnection>({
    abortMessage: ABORT_MESSAGE,
    dispose: native => native.shutdown(),
    unavailableError: () => new Error(DISPOSED_MESSAGE),
  });
  private readonly transitionFence = new ProviderTransitionFence({ abortMessage: ABORT_MESSAGE });

  constructor(private readonly host: ProviderRuntimeHost) {}

  /** Concurrent callers share one probe. */
  async load(signal?: AbortSignal): Promise<CodeBuddyMetadata> {
    if (this.transitionFence.isUnavailable()) {
      const available = await this.transitionFence.waitUntilAvailable(signal);
      if (!available) throw new Error(DISPOSED_MESSAGE);
    }
    if (signal?.aborted) throw new Error(ABORT_MESSAGE);
    if (!this.inFlight) {
      const flight = this.#probe();
      this.inFlight = flight;
      const clear = () => { if (this.inFlight === flight) this.inFlight = null; };
      flight.then(clear, clear);
    }
    const flight = this.inFlight;
    if (!signal) return flight;
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new Error(ABORT_MESSAGE));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([flight, aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort!);
    }
  }

  #probe(): Promise<CodeBuddyMetadata> {
    return this.probes.run({
      create: async (ownedSignal) => {
        const launch = await resolveCodeBuddyLaunchSpec(this.host, CODEBUDDY_ACP_ARGS);
        ownedSignal.throwIfAborted();
        return new CodeBuddyNativeConnection({
          launch,
          requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
          version: this.host.clientVersion ?? '0.0.0',
        });
      },
      initialize: native => native.initialize(),
      query: async (native, ownedSignal) => {
        const response = await native.newSession({ cwd: native.launch.targetCwd, mcpServers: [] });
        ownedSignal.throwIfAborted();
        const { currentModelId, models } = readCodeBuddySessionModels(response.configOptions, response.models);
        return { currentModelId, models };
      },
    });
  }

  beginEnvironmentTransition(): void {
    this.transitionFence.beginTransition();
  }

  endEnvironmentTransition(): void {
    this.transitionFence.endTransition();
  }

  quiesceForEnvironmentChange(): Promise<void> {
    return this.probes.quiesce();
  }

  dispose(): Promise<void> {
    if (this.disposeFlight) return this.disposeFlight;
    this.transitionFence.dispose();
    this.disposeFlight = this.probes.dispose();
    return this.disposeFlight;
  }
}
