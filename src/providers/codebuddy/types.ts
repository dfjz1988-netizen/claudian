import type { Conversation } from '@/core/types';

export interface CodeBuddyProviderState {
  /** Set when a native session can no longer be resumed; the local transcript stays readable. */
  bindingRetired?: boolean;
  /** False until a new native session accepts its first prompt; until then history is replayed inline. */
  nativeConversationContextEstablished?: boolean;
}

export const CODEBUDDY_PROVIDER_STATE_KEYS = [
  'bindingRetired',
  'nativeConversationContextEstablished',
  'transcript',
] as const;

export function parseCodeBuddyProviderState(value: unknown): CodeBuddyProviderState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  return {
    ...(typeof record.bindingRetired === 'boolean' ? { bindingRetired: record.bindingRetired } : {}),
    ...(typeof record.nativeConversationContextEstablished === 'boolean'
      ? { nativeConversationContextEstablished: record.nativeConversationContextEstablished }
      : {}),
  };
}

export function buildPersistedCodeBuddyProviderState(
  state: CodeBuddyProviderState,
): CodeBuddyProviderState | undefined {
  const persisted = parseCodeBuddyProviderState(state);
  return Object.keys(persisted).length > 0 ? persisted : undefined;
}

/** Retires the resume binding while keeping the locally stored transcript readable. */
export function clearCodeBuddyResumeState(
  conversation: Pick<Conversation, 'sessionId' | 'providerState'>,
): boolean {
  const sessionId = conversation.sessionId;
  if (!sessionId) return false;
  conversation.providerState = {
    ...conversation.providerState,
    bindingRetired: true,
    nativeConversationContextEstablished: false,
  };
  conversation.sessionId = null;
  return true;
}
