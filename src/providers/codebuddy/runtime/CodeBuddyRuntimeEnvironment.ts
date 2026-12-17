import * as os from 'node:os';
import * as path from 'node:path';

import { getInstallationKey } from '@/core/device/InstallationKey';
import { getEnhancedPath, parseEnvironmentVariables } from '@/core/process/env';

import { createEnvironmentRuntimeInputFingerprint, createRuntimeInputFingerprint } from '../../../core/providers/settings/RuntimeInputFingerprint';
import type { CodeBuddyProviderSettings } from '../config';

/**
 * CodeBuddy receives only the operating-system, proxy, certificate and terminal variables it
 * needs to run. Account credentials stay in its own native configuration.
 */
const CODEBUDDY_PASSTHROUGH_ENV_KEYS: ReadonlySet<string> = new Set([
  'ALL_PROXY',
  'APPDATA',
  'CODEBUDDY_HOME',
  'COMMONPROGRAMFILES',
  'COMMONPROGRAMFILES(X86)',
  'COMSPEC',
  'CURL_CA_BUNDLE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'LOCALAPPDATA',
  'LOGNAME',
  'NO_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'NODE_USE_ENV_PROXY',
  'NODE_USE_SYSTEM_CA',
  'PATH',
  'PATHEXT',
  'PROCESSOR_ARCHITECTURE',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'SSL_CERT_DIR',
  'SSL_CERT_FILE',
  'SYSTEMROOT',
  'TEMP',
  'TERM',
  'TMP',
  'TMPDIR',
  'TZ',
  'USER',
  'USERNAME',
  'USERPROFILE',
  'WINDIR',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
]);

const CODEBUDDY_SESSION_ENV_PATTERN = /^(HOME|USERPROFILE|CODEBUDDY_HOME|XDG_.*)$/i;

export function filterCodeBuddyEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(environment)) {
    if (value === undefined || !CODEBUDDY_PASSTHROUGH_ENV_KEYS.has(key.toUpperCase())) continue;
    filtered[key] = value;
  }
  return filtered;
}

export function buildCodeBuddyRuntimeEnv(environmentText: string, cliPath: string): Record<string, string> {
  const configured = parseEnvironmentVariables(environmentText);
  const env = filterCodeBuddyEnvironment({ ...process.env, ...configured });
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = getEnhancedPath(env[pathKey], cliPath || undefined);
  return env;
}

/** Fingerprint of the launch inputs: this installation's CLI path and the environment. */
export function computeCodeBuddyRuntimeInputHash(
  settings: Pick<CodeBuddyProviderSettings, 'cliPath' | 'cliPathsByHost'>,
  environmentText: string,
): string {
  return createEnvironmentRuntimeInputFingerprint(environmentText, {
    hostnameCliPath: (settings.cliPathsByHost[getInstallationKey()] ?? settings.cliPath ?? '').trim(),
    processEnvironment: JSON.stringify(filterCodeBuddyEnvironment(process.env)),
  });
}

/** CodeBuddy's native data root; its session database follows HOME or an explicit CODEBUDDY_HOME. */
export function resolveCodeBuddyStoreRoot(
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const configured = environment.CODEBUDDY_HOME?.trim();
  if (configured) return path.resolve(configured);
  const home = platform === 'win32'
    ? environment.USERPROFILE || os.homedir()
    : environment.HOME || os.homedir();
  return home ? path.join(home, '.codebuddy') : null;
}

/** Fingerprint of the inputs that select CodeBuddy's native session store or account scope. */
export function computeCodeBuddySessionEnvironmentHash(environmentText: string): string {
  const environment = { ...process.env, ...parseEnvironmentVariables(environmentText) };
  const sessionEnvironment = Object.entries(environment)
    .filter(([key]) => CODEBUDDY_SESSION_ENV_PATTERN.test(key))
    .sort(([left], [right]) => left.localeCompare(right));
  return createRuntimeInputFingerprint({
    additionalInputs: {
      sessionEnvironment: JSON.stringify(sessionEnvironment),
      store: resolveCodeBuddyStoreRoot(environment, process.platform) ?? undefined,
    },
    environmentKeys: [],
    environmentText: '',
  });
}
