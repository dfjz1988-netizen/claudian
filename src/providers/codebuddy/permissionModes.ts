import type {
  ProviderPermissionModeOption,
  ProviderPermissionModePolicy,
} from '../../core/providers/types';

export const CODEBUDDY_PERMISSION_MODES = ['default'] as const;

export const CODEBUDDY_PERMISSION_MODE_POLICY: ProviderPermissionModePolicy = Object.freeze({
  values: CODEBUDDY_PERMISSION_MODES,
  fallbackValue: 'default',
  defaultValue: 'default',
});

export const CODEBUDDY_PERMISSION_MODE_OPTIONS: readonly ProviderPermissionModeOption[] = Object.freeze([
  { value: 'default', label: 'Default (native approvals)' },
]);

/**
 * CodeBuddy's verified safe mode. `--permission-mode default` sets the process default, but the
 * native session mode can still come from the user's CLI settings, so every run confirms it.
 */
export function resolveCodeBuddyNativeMode(): 'default' {
  return 'default';
}

export function shouldAutoApproveCodeBuddyPermission(): boolean {
  return false;
}
