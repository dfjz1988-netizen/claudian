import { selectModelMetadata } from '../../core/providers/models/selectedModelMetadata';
import { getProviderConfig, getProviderSelectionInputs, setProviderConfig } from '../../core/providers/providerConfig';
import {
  type CodeBuddyProviderSettings,
  decodeCodeBuddyConfig,
  getCodeBuddyMigratedVisibleModelIds,
  updateCodeBuddyConfig,
} from './config';

export const CODEBUDDY_PROVIDER_ID = 'codebuddy' as const;

/** Reads CodeBuddy's configuration from the settings document. */
export function getCodeBuddyProviderSettings(settings: Record<string, unknown>): CodeBuddyProviderSettings {
  return decodeCodeBuddyConfig(
    getProviderConfig(settings, CODEBUDDY_PROVIDER_ID),
    getProviderSelectionInputs(settings, CODEBUDDY_PROVIDER_ID),
  );
}

/** Writes CodeBuddy's configuration into the settings document. */
export function updateCodeBuddyProviderSettings(
  settings: Record<string, unknown>,
  updates: Partial<CodeBuddyProviderSettings>,
): CodeBuddyProviderSettings {
  const config = getProviderConfig(settings, CODEBUDDY_PROVIDER_ID);
  const next = updateCodeBuddyConfig(config, getProviderSelectionInputs(settings, CODEBUDDY_PROVIDER_ID), updates);
  setProviderConfig(settings, CODEBUDDY_PROVIDER_ID, config);
  return next;
}

/** Durable projection: only selected models persist; full discovery catalogs stay runtime-only. */
export function projectCodeBuddyModelSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const current = getCodeBuddyProviderSettings(settings);
  const visibleModels = getCodeBuddyMigratedVisibleModelIds(current);
  const selected = new Set(visibleModels);
  const selectedModelsByHost = Object.fromEntries(Object.entries(current.catalogsByHost).map(([host, catalog]) => [host, {
    ...catalog,
    defaultModelId: catalog.defaultModelId && selected.has(catalog.defaultModelId) ? catalog.defaultModelId : null,
    models: catalog.models.filter(model => selected.has(model.rawId)),
  }]));
  const config: Record<string, unknown> = {
    ...getProviderConfig(settings, CODEBUDDY_PROVIDER_ID),
    modelAliases: selectModelMetadata(current.modelAliases, selected),
    preferredReasoningByModel: selectModelMetadata(current.preferredReasoningByModel, selected),
    selectedModelsByHost,
    visibleModels,
  };
  delete config.catalogsByHost;
  delete config.currentCatalog;
  delete config.models;
  delete config.currentModelId;
  delete config.preferredThinkingByModel;
  return config;
}
