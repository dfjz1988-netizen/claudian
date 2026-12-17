import { copyProviderHistoryState } from '@/core/providers/providerHistory';

import type {
  ProviderConversationHistoryService,
  ProviderHistoryEnvironment,
  ProviderHistoryInput,
  ProviderHistoryResult,
  ProviderHistoryUpdate,
} from '../../../core/providers/types';
import type { ChatMessage, ContentBlock, ToolCallInfo } from '../../../core/types';
import { clearCodeBuddyResumeState, parseCodeBuddyProviderState } from '../types';

const INLINE_BINARY_PATTERN = /data:[^\s"')]+;base64,[a-z0-9+/=]+/gi;

/**
 * CodeBuddy exposes no durable native transcript over ACP, so Claudian stores its own
 * projection in provider state. Tool inputs are intentionally dropped: they can be large
 * and are not needed to render replayed history.
 */
export class CodeBuddyConversationHistoryService implements ProviderConversationHistoryService {
  async hydrateConversationHistory(
    conversation: ProviderHistoryInput,
    _vaultPath: string | null,
    _pathContext?: ProviderHistoryEnvironment,
  ): Promise<ProviderHistoryUpdate> {
    const messages = readTranscriptMessages(conversation.providerState?.transcript);
    return messages.length > 0 ? { messages } : {};
  }

  async readNativeHistoryRevision(
    _conversation: ProviderHistoryInput,
    _vaultPath: string | null,
    _pathContext?: ProviderHistoryEnvironment,
  ): Promise<string | null> {
    return null;
  }

  resolveSessionIdForConversation(conversation: ProviderHistoryInput | null): string | null {
    return parseCodeBuddyProviderState(conversation?.providerState).bindingRetired
      ? null
      : conversation?.sessionId ?? null;
  }

  async resolveMissingConversationSession(
    input: ProviderHistoryInput,
    _vaultPath: string | null,
    missingProviderSessionId?: string,
  ): Promise<ProviderHistoryResult<'delete' | 'reset' | 'preserve'>> {
    const conversation = copyProviderHistoryState(input);
    if (!conversation.sessionId || conversation.sessionId !== missingProviderSessionId) {
      return { outcome: 'preserve' };
    }
    clearCodeBuddyResumeState(conversation);
    return { changes: conversation, outcome: 'reset' };
  }

  isPendingForkConversation(): boolean {
    return false;
  }

  buildForkProviderState(): Record<string, unknown> {
    throw new Error('CodeBuddy session fork is not supported.');
  }

  buildPersistedProviderState(
    conversation: ProviderHistoryInput,
  ): Record<string, unknown> | undefined {
    const state = { ...(conversation.providerState ?? {}) };
    if (conversation.messages.length > 0) {
      state.transcript = buildTranscriptMessages(conversation.messages);
    }
    return Object.keys(state).length > 0 ? state : undefined;
  }
}

function readTranscriptMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => (
      Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry)
      && typeof (entry as Record<string, unknown>).id === 'string'
      && typeof (entry as Record<string, unknown>).content === 'string'
      && typeof (entry as Record<string, unknown>).timestamp === 'number'
      && ((entry as Record<string, unknown>).role === 'user' || (entry as Record<string, unknown>).role === 'assistant')
    ))
    .map(entry => structuredClone(entry) as unknown as ChatMessage);
}

function buildTranscriptMessages(messages: readonly ChatMessage[]): Record<string, unknown>[] {
  return messages.map(message => ({
    id: message.id,
    role: message.role,
    timestamp: message.timestamp,
    content: stripInlineBinary(message.content),
    ...(message.displayContent !== undefined ? { displayContent: stripInlineBinary(message.displayContent) } : {}),
    ...(message.completedAt ? { completedAt: message.completedAt } : {}),
    ...(message.contentBlocks
      ? { contentBlocks: projectContentBlocks(message.contentBlocks) }
      : {}),
    ...(message.toolCalls ? { toolCalls: projectToolCalls(message.toolCalls) } : {}),
  }));
}

function projectContentBlocks(blocks: readonly ContentBlock[]): ContentBlock[] {
  return blocks
    .filter(block => block.type === 'text' || block.type === 'thinking' || block.type === 'tool_use')
    .map(block => ('content' in block ? { ...block, content: stripInlineBinary(block.content) } : block));
}

function projectToolCalls(toolCalls: readonly ToolCallInfo[]): Record<string, unknown>[] {
  return toolCalls.map(tool => ({
    id: tool.id,
    input: {},
    name: tool.name,
    status: tool.status,
    ...(tool.result ? { result: stripInlineBinary(tool.result) } : {}),
  }));
}

function stripInlineBinary(value: string): string {
  return value.replace(INLINE_BINARY_PATTERN, '[inline binary omitted]');
}
