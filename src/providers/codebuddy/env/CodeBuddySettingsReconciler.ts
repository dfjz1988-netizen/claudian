import { getRuntimeEnvironmentText } from '../../../core/providers/providerEnvironment';
import type { ProviderSettingsReconciler } from '../../../core/providers/types';
import { decodeCodeBuddyModelId, encodeCodeBuddyModelId } from '../models';
import { computeCodeBuddyRuntimeInputHash } from '../runtime/CodeBuddyRuntimeEnvironment';
import {
  CODEBUDDY_PROVIDER_ID,
  getCodeBuddyProviderSettings,
  updateCodeBuddyProviderSettings,
} from '../settings';

export const codeBuddySettingsReconciler: ProviderSettingsReconciler = {
  reconcileModelWithEnvironment(settings) {
    const current = getCodeBuddyProviderSettings(settings);
    if (!current.enabled) return { changed: false };
    const environmentText = getRuntimeEnvironmentText(settings, CODEBUDDY_PROVIDER_ID);
    const environmentHash = computeCodeBuddyRuntimeInputHash(current, environmentText);
    if (current.environmentHash === environmentHash) return { changed: false };
    updateCodeBuddyProviderSettings(settings, { environmentHash });
    return { changed: true };
  },

  normalizeModelVariantSettings(settings): boolean {
    let changed = normalizeSelectionAt(settings, 'model');
    changed = normalizeSelectionAt(settings, 'titleGenerationModel') || changed;
    const saved = settings.savedProviderModel;
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      changed = normalizeSelectionAt(saved as Record<string, unknown>, CODEBUDDY_PROVIDER_ID) || changed;
    }
    return changed;
  },
};

function normalizeSelectionAt(settings: Record<string, unknown>, key: string): boolean {
  const current = settings[key];
  if (typeof current !== 'string') return false;
  const rawId = decodeCodeBuddyModelId(current);
  const normalized = rawId ? encodeCodeBuddyModelId(rawId) : null;
  if (normalized === null || normalized === current) return false;
  settings[key] = normalized;
  return true;
}
