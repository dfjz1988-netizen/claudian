import type {
  ProviderExecutionBackend,
  ProviderExecutionSession,
  ProviderSessionConfig,
} from '../../../core/execution';
import type { ProviderRuntimeHost } from '../../../core/providers/ProviderRuntimeHost';
import {
  CodeBuddyExecutionSession,
  type CodeBuddyExecutionSessionOptions,
} from './CodeBuddyExecutionSession';

export class CodeBuddyExecutionBackend implements ProviderExecutionBackend {
  readonly providerId = 'codebuddy' as const;

  constructor(
    private readonly host: ProviderRuntimeHost,
    private readonly options: CodeBuddyExecutionSessionOptions = {},
  ) {}

  createSession(config: ProviderSessionConfig): ProviderExecutionSession {
    return new CodeBuddyExecutionSession(this.host, config, this.options);
  }
}
