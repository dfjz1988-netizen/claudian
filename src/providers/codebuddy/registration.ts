import { NOOP_TASK_RESULT_INTERPRETER } from '../../core/providers/NoopTaskResultInterpreter';
import { getProviderConfig } from '../../core/providers/providerConfig';
import { hasStoredConfigNormalization } from '../../core/providers/settings/storedSettings';
import type { ProviderModule } from '../../core/providers/types';
import {
  codeBuddyWorkspaceRegistration,
  getCodeBuddyWorkspaceServices,
} from './app/CodeBuddyWorkspaceServices';
import { CODEBUDDY_PROVIDER_CAPABILITIES } from './capabilities';
import { codeBuddyModelPolicy } from './CodeBuddyModelPolicy';
import { getCodeBuddyMigratedVisibleModelIds } from './config';
import { codeBuddySettingsReconciler } from './env/CodeBuddySettingsReconciler';
import { CodeBuddyExecutionBackend } from './execution/CodeBuddyExecutionBackend';
import { CodeBuddyConversationHistoryService } from './history/CodeBuddyConversationHistoryService';
import {
  CODEBUDDY_PROVIDER_ID,
  getCodeBuddyProviderSettings,
  projectCodeBuddyModelSettings,
  updateCodeBuddyProviderSettings,
} from './settings';
import { codeBuddyChatUIConfig } from './ui/CodeBuddyChatUIConfig';

export const codeBuddyProviderRegistration: ProviderModule = {
  id: CODEBUDDY_PROVIDER_ID,
  blankTabOrder: 16,
  capabilities: CODEBUDDY_PROVIDER_CAPABILITIES,
  chatUIConfig: codeBuddyChatUIConfig,
  createExecutionBackend: plugin => new CodeBuddyExecutionBackend(plugin.getRuntimeHost(CODEBUDDY_PROVIDER_ID), {
    modelSink: getCodeBuddyWorkspaceServices().modelCatalogOwner,
  }),
  displayName: 'CodeBuddy',
  environmentKeyPatterns: [/^CODEBUDDY_HOME$/i],
  historyService: new CodeBuddyConversationHistoryService(),
  isEnabled: settings => getCodeBuddyProviderSettings(settings).enabled,
  modelPolicy: codeBuddyModelPolicy,
  setEnabled: (settings, enabled) => updateCodeBuddyProviderSettings(settings, { enabled }),
  settingsReconciler: codeBuddySettingsReconciler,
  settingsStorage: {
    hostScopedFields: ['cliPathsByHost', 'catalogsByHost', 'selectedModelsByHost'],
    normalizeStored(target, stored) {
      const storedConfig = getProviderConfig(stored, CODEBUDDY_PROVIDER_ID);
      const current = getCodeBuddyProviderSettings(stored);
      updateCodeBuddyProviderSettings(target, { ...current, visibleModels: getCodeBuddyMigratedVisibleModelIds(current) });
      return hasStoredConfigNormalization(storedConfig, getProviderConfig(target, CODEBUDDY_PROVIDER_ID));
    },
    projectPersistedConfig: projectCodeBuddyModelSettings,
  },
  taskResultInterpreter: NOOP_TASK_RESULT_INTERPRETER,
  workspace: codeBuddyWorkspaceRegistration,
};
