import type { TargetLaunchSpec } from '@/core/process/execution-target/types';
import {
  ACPClientConnection,
  ACPJSONRPCTransport,
  type ACPNewSessionRequest,
  type ACPNewSessionResponse,
  type ACPPromptRequest,
  type ACPPromptResponse,
  type ACPRequestPermissionRequest,
  type ACPRequestPermissionResponse,
  type ACPResumeSessionRequest,
  type ACPResumeSessionResponse,
  type ACPSessionNotification,
  type ACPSetSessionConfigOptionRequest,
  type ACPSetSessionConfigOptionResponse,
  ACPSubprocess,
} from '@/providers/acp';

/** CodeBuddy's ACP entry point; the permission mode applies to every new native session. */
export const CODEBUDDY_ACP_ARGS = ['--acp', '--permission-mode', 'default'] as const;

export interface CodeBuddyNativeConnectionOptions {
  readonly launch: TargetLaunchSpec;
  readonly version: string;
  readonly requestPermission: (request: ACPRequestPermissionRequest) => Promise<ACPRequestPermissionResponse>;
}

/** One `codebuddy --acp` process and its ACP client. */
export class CodeBuddyNativeConnection {
  readonly launch: TargetLaunchSpec;
  private readonly client: ACPClientConnection;
  private readonly listeners = new Set<(notification: ACPSessionNotification) => void>();
  private readonly process: ACPSubprocess;
  private readonly transport: ACPJSONRPCTransport;
  private shutdownFlight: Promise<void> | null = null;

  constructor(options: CodeBuddyNativeConnectionOptions) {
    this.launch = options.launch;
    this.process = new ACPSubprocess({
      args: options.launch.args,
      command: options.launch.command,
      cwd: options.launch.spawnCwd,
      env: options.launch.env,
      windowsVerbatimArguments: options.launch.windowsVerbatimArguments,
    });
    this.process.start();
    this.transport = new ACPJSONRPCTransport({
      input: this.process.stdout,
      onClose: listener => this.process.onClose(listener),
      output: this.process.stdin,
    });
    this.client = new ACPClientConnection({
      clientInfo: { name: 'claudian-codebuddy', version: options.version },
      delegate: {
        onSessionNotification: notification => {
          for (const listener of this.listeners) listener(notification);
        },
        requestPermission: options.requestPermission,
      },
      transport: this.transport,
    });
  }

  async initialize(): Promise<void> {
    const response = await this.client.initialize();
    if (response.protocolVersion !== 1) {
      throw new Error('CodeBuddy requires ACP protocol version 1.');
    }
  }

  newSession(request: ACPNewSessionRequest): Promise<ACPNewSessionResponse> {
    return this.client.newSession(request);
  }

  resumeSession(request: ACPResumeSessionRequest): Promise<ACPResumeSessionResponse> {
    return this.client.resumeSession(request);
  }

  setConfigOption(request: ACPSetSessionConfigOptionRequest): Promise<ACPSetSessionConfigOptionResponse> {
    return this.client.setConfigOption(request);
  }

  prompt(request: ACPPromptRequest): Promise<ACPPromptResponse> {
    return this.client.prompt(request);
  }

  cancel(sessionId: string): void {
    this.client.cancel({ sessionId });
  }

  flush(): Promise<void> {
    return this.transport.flush();
  }

  isAlive(): boolean {
    return this.process.isAlive();
  }

  onClose(listener: (error?: Error) => void): () => void {
    return this.process.onClose(listener);
  }

  onNotification(listener: (notification: ACPSessionNotification) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  shutdown(): Promise<void> {
    this.shutdownFlight ??= (async () => {
      this.listeners.clear();
      this.client.dispose();
      this.transport.dispose();
      await this.process.shutdown();
    })();
    return this.shutdownFlight;
  }
}
