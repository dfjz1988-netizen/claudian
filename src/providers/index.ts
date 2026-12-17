import { registerProviderModules } from '../core/providers/registerProviderModules';
import { antigravityProviderRegistration } from './antigravity/registration';
import { claudeProviderRegistration } from './claude/registration';
import { codeBuddyProviderRegistration } from './codebuddy/registration';
import { codexProviderRegistration } from './codex/registration';
import { deepseekProviderRegistration } from './deepseek/registration';
import { grokProviderRegistration } from './grok/registration';
import { opencodeProviderRegistration } from './opencode/registration';
import { piProviderRegistration } from './pi/registration';

export const BUILT_IN_PROVIDER_MODULES = [
  antigravityProviderRegistration,
  claudeProviderRegistration,
  codexProviderRegistration,
  codeBuddyProviderRegistration,
  deepseekProviderRegistration,
  grokProviderRegistration,
  opencodeProviderRegistration,
  piProviderRegistration,
] as const;

registerProviderModules(BUILT_IN_PROVIDER_MODULES);
