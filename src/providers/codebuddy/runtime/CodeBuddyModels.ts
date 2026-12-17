import { createConfigCatalogStore, ProviderModelCatalogController } from '../../../core/providers/models/ProviderModelCatalog';
import type { ProviderRuntimeHost } from '../../../core/providers/ProviderRuntimeHost';
import { decodeCodeBuddyConfig, getOrderedCodeBuddyVisibleModelIds, updateCodeBuddyConfig } from '../config';
import type { CodeBuddyModelCatalog } from './CodeBuddyModelCatalog';

export function createCodeBuddyModels(
  host: ProviderRuntimeHost,
  catalog: Pick<CodeBuddyModelCatalog, 'refresh'>,
): ProviderModelCatalogController {
  return new ProviderModelCatalogController({
    providerName: 'CodeBuddy',
    store: createConfigCatalogStore(host, {
      update: updateCodeBuddyConfig,
      read: (config, selection) => {
        const current = decodeCodeBuddyConfig(config, selection);
        return {
          aliases: current.modelAliases,
          enabled: current.enabled,
          models: (current.currentCatalog?.models ?? []).map(model => ({ id: model.rawId, name: model.displayName })),
          selectedIds: getOrderedCodeBuddyVisibleModelIds(current),
        };
      },
    }),
    discover: signal => catalog.refresh(signal),
  });
}
