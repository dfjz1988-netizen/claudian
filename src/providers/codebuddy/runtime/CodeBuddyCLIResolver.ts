import * as path from 'node:path';

import { findBinaryInDirectories, resolveConfiguredCLIPath } from '@/core/process/cliBinaryLocator';

import { CachedProviderCLIResolver } from '../../../core/providers/cli/CachedProviderCLIResolver';
import { getRuntimeEnvironmentText } from '../../../core/providers/providerEnvironment';
import { CODEBUDDY_PROVIDER_ID, getCodeBuddyProviderSettings } from '../settings';

export class CodeBuddyCLIResolver {
  private readonly resolver = new CachedProviderCLIResolver({
    binaryName: 'codebuddy',
    getSettingsProjection: (settings) => {
      const providerSettings = getCodeBuddyProviderSettings(settings);
      return {
        cliPathsByHost: providerSettings.cliPathsByHost,
        environmentText: getRuntimeEnvironmentText(settings, CODEBUDDY_PROVIDER_ID),
      };
    },
    providerId: CODEBUDDY_PROVIDER_ID,
    resolve: (context, resolveDefault) => (
      resolveConfiguredCLIPath(context.hostnamePath)
      ?? findDefaultCodeBuddyPath(context.environmentVariables)
      ?? resolveDefault()
    ),
  });

  resolveFromSettings(settings: Record<string, unknown>): string | null {
    return this.resolver.resolveFromSettings(settings);
  }

  reset(): void {
    this.resolver.reset();
  }
}

/** The official installer's per-user location, searched before PATH. */
function findDefaultCodeBuddyPath(environment: Readonly<Record<string, string>>): string | null {
  const home = process.platform === 'win32'
    ? environment.USERPROFILE || process.env.USERPROFILE || environment.HOME || process.env.HOME
    : environment.HOME || process.env.HOME || environment.USERPROFILE || process.env.USERPROFILE;
  const binaryNames = process.platform === 'win32'
    ? ['codebuddy.exe', 'codebuddy.cmd', 'codebuddy']
    : ['codebuddy'];
  const directories = [
    home ? path.join(home, '.codebuddy', 'bin') : null,
    // The Windows installer uses this per-user location; PATH may also expose an older npm shim.
    process.platform === 'win32' && process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'codebuddy', 'bin')
      : null,
  ].filter((directory): directory is string => Boolean(directory));
  return findBinaryInDirectories(directories, binaryNames, process.platform);
}
