import type { ProviderCapabilities } from '../../core/providers/types';

/** CodeBuddy keeps history in Claudian's provider state and has no fork, rewind or ephemeral sessions. */
export const CODEBUDDY_PROVIDER_CAPABILITIES: Readonly<ProviderCapabilities> = Object.freeze({
  providerId: 'codebuddy',
  supportsResponseThroughput: false,
  supportsNativeHistory: false,
  supportsEphemeralSessions: false,
  supportsRewind: false,
  supportsFork: false,
  supportsProviderCommands: false,
  supportsImageAttachments: false,
  reasoningControl: 'effort',
});
