import type { ProviderChatUIConfig } from '../../../core/providers/types';
import { CODEBUDDY_PROVIDER_ICON } from '../../../shared/icons';
import { codeBuddyModelPolicy } from '../CodeBuddyModelPolicy';
import { CODEBUDDY_PERMISSION_MODE_OPTIONS } from '../permissionModes';

export const codeBuddyChatUIConfig: ProviderChatUIConfig = {
  ...codeBuddyModelPolicy,
  getPermissionModeOptions() {
    return CODEBUDDY_PERMISSION_MODE_OPTIONS;
  },
  getProviderIcon() {
    return CODEBUDDY_PROVIDER_ICON;
  },
};
