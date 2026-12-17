import type {
  ProviderModelPolicy,
  ProviderUIOption,
} from '../../core/providers/types';
import { getOrderedCodeBuddyVisibleModelIds } from './config';
import {
  type CodeBuddyModel,
  decodeCodeBuddyModelId,
  encodeCodeBuddyModelId,
  findCodeBuddyModel,
  isCodeBuddyModelSelectionId,
  resolveCodeBuddyDefaultReasoning,
} from './models';
import { CODEBUDDY_PERMISSION_MODE_POLICY } from './permissionModes';
import {
  CODEBUDDY_PROVIDER_ID,
  getCodeBuddyProviderSettings,
  updateCodeBuddyProviderSettings,
} from './settings';

export const codeBuddyModelPolicy: ProviderModelPolicy = {
  permissionModes: CODEBUDDY_PERMISSION_MODE_POLICY,

  getModelOptions(settings): ProviderUIOption[] {
    const current = getCodeBuddyProviderSettings(settings);
    const catalogModels = current.currentCatalog?.models ?? [];
    const options: ProviderUIOption[] = [];
    for (const rawId of getOrderedCodeBuddyVisibleModelIds(current)) {
      const model = catalogModels.find(entry => entry.rawId === rawId);
      const value = encodeCodeBuddyModelId(rawId);
      if (!model || options.some(option => option.value === value)) continue;
      options.push({
        label: Object.hasOwn(current.modelAliases, rawId) ? current.modelAliases[rawId] : model.displayName,
        value,
      });
    }
    return options;
  },

  getDefaultModel(settings): string | null {
    const current = getCodeBuddyProviderSettings(settings);
    const rawId = getOrderedCodeBuddyVisibleModelIds(current)
      .find(id => current.currentCatalog?.models.some(model => model.rawId === id));
    return rawId ? encodeCodeBuddyModelId(rawId) : null;
  },

  ownsModel(model): boolean {
    return isCodeBuddyModelSelectionId(model);
  },

  supportsReasoningEffort(model, settings): boolean {
    return (getSelectedModel(model, settings)?.reasoningEfforts.length ?? 0) > 0;
  },

  getReasoningOptions(model, settings): ProviderUIOption[] {
    return (getSelectedModel(model, settings)?.reasoningEfforts ?? [])
      .map(effort => ({ label: effort.label, value: effort.value }));
  },

  getDefaultReasoningValue(model, settings): string {
    const rawId = decodeCodeBuddyModelId(model);
    const selected = getSelectedModel(model, settings);
    if (!rawId || !selected) return '';
    const preferred = getCodeBuddyProviderSettings(settings).preferredReasoningByModel;
    return resolveCodeBuddyDefaultReasoning(selected, Object.hasOwn(preferred, rawId) ? preferred[rawId] : undefined);
  },

  isDefaultModel(): boolean {
    return false;
  },

  applyModelDefaults(model, settings): void {
    if (!isRecord(settings)) return;
    const normalized = normalizeSelection(model);
    if (!isCodeBuddyModelSelectionId(normalized)) return;
    clearSavedEffortProjection(settings);
    settings.model = normalized;
    settings.effortLevel = this.getDefaultReasoningValue(normalized, settings);
  },

  applyModelProjectionDefaults(model, settings): void {
    if (!isRecord(settings)) return;
    clearSavedEffortProjection(settings);
    if (!decodeCodeBuddyModelId(model)) {
      delete settings.effortLevel;
      return;
    }
    settings.effortLevel = this.getDefaultReasoningValue(model, settings);
  },

  applyReasoningSelection(model, value, settings): void {
    if (!isRecord(settings)) return;
    const rawId = decodeCodeBuddyModelId(model);
    if (!rawId) {
      clearSavedEffortProjection(settings);
      delete settings.effortLevel;
      return;
    }
    const supported = new Set(getSelectedModel(model, settings)?.reasoningEfforts.map(effort => effort.value) ?? []);
    const preferredReasoningByModel = { ...getCodeBuddyProviderSettings(settings).preferredReasoningByModel };
    if (supported.has(value)) {
      Object.defineProperty(preferredReasoningByModel, rawId, { value, enumerable: true, writable: true, configurable: true });
    } else {
      delete preferredReasoningByModel[rawId];
    }
    updateCodeBuddyProviderSettings(settings, { preferredReasoningByModel });
  },

  normalizeModelVariant(model): string {
    return normalizeSelection(model);
  },
};

/** Only enabled models resolve; a selection missing from the catalog has no reasoning options. */
function getSelectedModel(model: string, settings: Record<string, unknown>): CodeBuddyModel | null {
  const rawId = decodeCodeBuddyModelId(model);
  if (!rawId) return null;
  const current = getCodeBuddyProviderSettings(settings);
  const catalogModels = current.currentCatalog?.models ?? [];
  const visible = current.visibleModels ?? catalogModels.map(entry => entry.rawId);
  if (!visible.includes(rawId)) return null;
  return findCodeBuddyModel(catalogModels, rawId) ?? { displayName: rawId, rawId, reasoningEfforts: [] };
}

function normalizeSelection(model: string): string {
  const rawId = decodeCodeBuddyModelId(model);
  return rawId ? encodeCodeBuddyModelId(rawId) : model;
}

function clearSavedEffortProjection(settings: Record<string, unknown>): void {
  if (isRecord(settings.savedProviderEffort)) delete settings.savedProviderEffort[CODEBUDDY_PROVIDER_ID];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
