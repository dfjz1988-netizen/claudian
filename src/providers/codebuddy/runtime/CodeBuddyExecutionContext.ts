import { resolveExecutionTarget } from '@/core/process/execution-target/ExecutionTargetResolver';
import { buildTargetLaunchSpec } from '@/core/process/execution-target/TargetLaunchSpec';
import type { TargetLaunchSpec } from '@/core/process/execution-target/types';
import type { ProviderRuntimeHost } from '@/core/providers/ProviderRuntimeHost';
import type { ProviderCLIResolutionContext } from '@/core/providers/types';

import { resolveCodeBuddyLaunchCommand } from './CodeBuddyCmdLauncher';
import { buildCodeBuddyRuntimeEnv } from './CodeBuddyRuntimeEnvironment';

/** CodeBuddy runs on the host only; WSL installations are not supported. */
export async function resolveCodeBuddyLaunchSpec(
  host: ProviderRuntimeHost,
  args: readonly string[],
  hostCwd = host.workingDirectory ?? process.cwd(),
  ownerContext?: ProviderCLIResolutionContext,
): Promise<TargetLaunchSpec> {
  const resolved = await host.resolveCliPath(ownerContext) ?? 'codebuddy';
  const launch = await resolveCodeBuddyLaunchCommand(resolved, args);
  return buildTargetLaunchSpec({
    args: launch.args,
    command: launch.command,
    env: buildCodeBuddyRuntimeEnv(host.environmentText, resolved),
    hostCwd,
    target: resolveExecutionTarget({ settings: { installationMethod: 'native-windows', wslDistroOverride: '' } }),
  });
}
