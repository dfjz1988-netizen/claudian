import type { ProviderHost } from '../../../core/providers/ProviderHost';
import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type {
  ProviderWorkspaceRegistration,
  ProviderWorkspaceServices,
} from '../../../core/providers/types';
import { CodeBuddyCLIResolver } from '../runtime/CodeBuddyCLIResolver';
import { CodeBuddyModelCatalog } from '../runtime/CodeBuddyModelCatalog';
import { createCodeBuddyModels } from '../runtime/CodeBuddyModels';
import { CODEBUDDY_PROVIDER_ID } from '../settings';
import { codeBuddySettingsTabRenderer } from '../ui/CodeBuddySettingsTab';
import { CodeBuddyMetadataProbe } from './CodeBuddyMetadataProbe';

export interface CodeBuddyWorkspaceServices extends ProviderWorkspaceServices {
  cliResolver: CodeBuddyCLIResolver;
  modelCatalogOwner: CodeBuddyModelCatalog;
  dispose(): Promise<void>;
}

export async function createCodeBuddyWorkspaceServices(plugin: ProviderHost): Promise<CodeBuddyWorkspaceServices> {
  const runtimeHost = plugin.getRuntimeHost(CODEBUDDY_PROVIDER_ID);
  const metadataProbe = new CodeBuddyMetadataProbe(runtimeHost);
  const modelCatalogOwner = new CodeBuddyModelCatalog(runtimeHost, signal => metadataProbe.load(signal));
  const modelCatalog = createCodeBuddyModels(runtimeHost, modelCatalogOwner);
  const unregisterTransitionHook = plugin.executionLifecycleRegistry.registerTransitionHook(CODEBUDDY_PROVIDER_ID, {
    beforeTransition: async () => {
      modelCatalog.beginTransition();
      metadataProbe.beginEnvironmentTransition();
      await metadataProbe.quiesceForEnvironmentChange();
    },
    afterTransition: async () => {
      try {
        await metadataProbe.quiesceForEnvironmentChange();
      } finally {
        metadataProbe.endEnvironmentTransition();
        modelCatalog.endTransition();
      }
    },
  });

  return {
    cliResolver: new CodeBuddyCLIResolver(),
    modelCatalog,
    modelCatalogOwner,
    settingsTabRenderer: codeBuddySettingsTabRenderer,
    async dispose() {
      unregisterTransitionHook();
      modelCatalogOwner.dispose();
      await Promise.all([modelCatalog.dispose(), metadataProbe.dispose()]);
    },
  };
}

export const codeBuddyWorkspaceRegistration: ProviderWorkspaceRegistration<CodeBuddyWorkspaceServices> = {
  initialize: async ({ plugin }) => createCodeBuddyWorkspaceServices(plugin),
};

export function getCodeBuddyWorkspaceServices(): CodeBuddyWorkspaceServices {
  return ProviderWorkspaceRegistry.requireServices(CODEBUDDY_PROVIDER_ID) as CodeBuddyWorkspaceServices;
}
