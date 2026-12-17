import * as fs from 'node:fs';
import * as path from 'node:path';

import { normalizeConfiguredCLIPath } from '@/core/process/cliPath';
import { resolveExecutionTarget } from '@/core/process/execution-target/ExecutionTargetResolver';
import { probeTargetCLIInstallation } from '@/core/providers/cli/TargetCLIInstallationProbe';
import { getRuntimeEnvironmentText } from '@/core/providers/providerEnvironment';
import { CODEBUDDY_PROVIDER_ICON } from '@/shared/icons';
import { AccessibleSetting } from '@/shared/settings/AccessibleSetting';
import { renderCLIInstallationSetting } from '@/shared/settings/CLIInstallationSetting';

import { ProviderSettingsCoordinator } from '../../../core/providers/ProviderSettingsCoordinator';
import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type { ProviderSettingsTabRenderer } from '../../../core/providers/types';
import type { ClaudianSettings } from '../../../core/types';
import { t } from '../../../i18n/i18n';
import { renderEnvironmentSettingsSection } from '../../../shared/settings/EnvironmentSettingsSection';
import type { ProviderEnablementSettingOptions } from '../../../shared/settings/ProviderEnablementSetting';
import {
  renderLastEnabledProviderWarning,
  renderProviderModelEnablementWarning,
} from '../../../shared/settings/ProviderModelEnablementWarning';
import { renderProviderModelsSection } from '../../../shared/settings/ProviderModelsSection';
import type { CodeBuddyWorkspaceServices } from '../app/CodeBuddyWorkspaceServices';
import { buildCodeBuddyRuntimeEnv } from '../runtime/CodeBuddyRuntimeEnvironment';
import {
  CODEBUDDY_PROVIDER_ID,
  getCodeBuddyProviderSettings,
  updateCodeBuddyProviderSettings,
} from '../settings';

const DISPLAY_NAME = 'CodeBuddy';

export const codeBuddySettingsTabRenderer: ProviderSettingsTabRenderer = {
  render(container, context) {
    const settingsBag = context.plugin.settings as unknown as Record<string, unknown>;
    const hostnameKey = context.plugin.storage.installationKey;
    const workspace = getCodeBuddyWorkspaceServices();

    const enablement: Omit<ProviderEnablementSettingOptions, 'container' | 'description'> = {
      getValue: () => getCodeBuddyProviderSettings(settingsBag).enabled,
      name: t('settings.providerEnablement.name', { provider: DISPLAY_NAME }),
      onChange: async (enabled) => {
        if (!ProviderSettingsCoordinator.canApplyProviderEnablement(settingsBag, CODEBUDDY_PROVIDER_ID, enabled)) {
          lastProviderWarning.showFor();
          return;
        }
        let accepted = true;
        await context.plugin.runProviderExecutionTransition(
          [CODEBUDDY_PROVIDER_ID],
          async () => context.plugin.mutateSettings((settings) => {
            accepted = ProviderSettingsCoordinator.applyProviderEnablement(settings, CODEBUDDY_PROVIDER_ID, enabled);
          }),
        );
        if (accepted) lastProviderWarning.hide();
        else lastProviderWarning.showFor();
        modelWarning.context.notifyProviderModelOptionsChanged(CODEBUDDY_PROVIDER_ID);
      },
    };

    const installationContainer = container.createDiv();
    const lastProviderWarning = renderLastEnabledProviderWarning(container);
    const modelWarning = renderProviderModelEnablementWarning(container, context, {
      getHasEnabledModels: () => {
        const current = getCodeBuddyProviderSettings(settingsBag);
        return (current.visibleModels ?? current.currentCatalog?.models ?? []).length > 0;
      },
      getIsEnabled: () => getCodeBuddyProviderSettings(settingsBag).enabled,
      providerId: CODEBUDDY_PROVIDER_ID,
      providerName: DISPLAY_NAME,
    });

    renderCLIInstallationSetting({
      cliName: DISPLAY_NAME,
      container: installationContainer,
      enablement,
      getValue: () => {
        const current = getCodeBuddyProviderSettings(settingsBag);
        return current.cliPathsByHost[hostnameKey] ?? current.cliPath ?? '';
      },
      icon: CODEBUDDY_PROVIDER_ICON,
      inspect: async () => {
        const settings = context.plugin.settings as unknown as Record<string, unknown>;
        const config = getCodeBuddyProviderSettings(settings);
        const command = await context.plugin.getResolvedProviderCliPath(CODEBUDDY_PROVIDER_ID);
        return probeTargetCLIInstallation({
          args: ['--version'],
          command,
          configuredPath: config.cliPathsByHost[hostnameKey] || config.cliPath,
          env: buildCodeBuddyRuntimeEnv(getRuntimeEnvironmentText(settings, CODEBUDDY_PROVIDER_ID), command ?? ''),
          hostCwd: context.plugin.workingDirectory ?? process.cwd(),
          target: resolveExecutionTarget({ settings: { installationMethod: 'native-windows', wslDistroOverride: '' } }),
        });
      },
      name: t('settings.cliPath.genericName'),
      onChange: async (value) => {
        const cliPathsByHost = { ...getCodeBuddyProviderSettings(settingsBag).cliPathsByHost };
        if (value) cliPathsByHost[hostnameKey] = value;
        else delete cliPathsByHost[hostnameKey];
        await context.plugin.applyProviderRuntimeSettings(
          [CODEBUDDY_PROVIDER_ID],
          (settings: ClaudianSettings) => { updateCodeBuddyProviderSettings(settings, { cliPath: '', cliPathsByHost }); },
          () => workspace.cliResolver.reset(),
        );
        modelWarning.context.notifyProviderModelOptionsChanged(CODEBUDDY_PROVIDER_ID);
      },
      placeholder: process.platform === 'win32'
        ? 'C:\\Users\\you\\.codebuddy\\bin\\codebuddy.exe'
        : '~/.codebuddy/bin/codebuddy',
      validate: validateCLIPath,
    });

    new AccessibleSetting(container).setName('Models').setHeading();
    const modelPicker = renderProviderModelsSection(
      container, CODEBUDDY_PROVIDER_ID, DISPLAY_NAME, workspace.modelCatalog!, context.textEdits, () => modelWarning.refresh(),
    );

    renderEnvironmentSettingsSection({
      textEdits: context.textEdits,
      container,
      desc: t('settings.codebuddy.environment.desc'),
      heading: t('settings.environment'),
      name: t('settings.codebuddy.environment.name'),
      placeholder: 'CODEBUDDY_HOME=C:\\Users\\you\\.codebuddy',
      plugin: context.plugin,
      scope: `provider:${CODEBUDDY_PROVIDER_ID}`,
    });
    return modelPicker;
  },
};

function validateCLIPath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const expandedPath = normalizeConfiguredCLIPath(trimmed);
  if (!path.posix.isAbsolute(expandedPath) && !path.win32.isAbsolute(expandedPath)) {
    return t('settings.cliPath.validation.mustBeAbsolute');
  }
  try {
    if (!fs.existsSync(expandedPath)) return t('settings.cliPath.validation.notExist');
    if (!fs.statSync(expandedPath).isFile()) return t('settings.cliPath.validation.notFile');
    if (process.platform !== 'win32') fs.accessSync(expandedPath, fs.constants.X_OK);
  } catch {
    return process.platform === 'win32'
      ? t('settings.cliPath.validation.notAccessible')
      : t('settings.cliPath.validation.notExecutable');
  }
  return null;
}

function getCodeBuddyWorkspaceServices(): CodeBuddyWorkspaceServices {
  return ProviderWorkspaceRegistry.requireServices(CODEBUDDY_PROVIDER_ID) as CodeBuddyWorkspaceServices;
}
