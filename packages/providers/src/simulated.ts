import type {
  DeployProvider,
  DeployRequest,
  DeployResult,
  NotifierProvider,
  NotificationMessage,
  RepoProvider,
  RepoTag,
} from './types';

/**
 * Built-in Simulated providers so Fluxa works end-to-end as a public IDP demo
 * on Cloudflare without requiring external GitLab/Portainer credentials.
 */
export class SimulatedRepoProvider implements RepoProvider {
  readonly name = 'simulated';

  async listTags(repoRef: string): Promise<RepoTag[]> {
    const baseUrl = repoRef || 'https://github.com/fluxa-demo/service';
    return [
      { name: 'v1.4.0', commitSha: '9f8e7d6', url: `${baseUrl}/releases/tag/v1.4.0`, createdAt: '2026-12-20T08:00:00Z' },
      { name: 'v1.3.2', commitSha: '4c3b2a1', url: `${baseUrl}/releases/tag/v1.3.2`, createdAt: '2026-12-10T08:00:00Z' },
      { name: 'v1.3.1', commitSha: '1a2b3c4', url: `${baseUrl}/releases/tag/v1.3.1`, createdAt: '2026-12-01T08:00:00Z' },
    ];
  }

  getDiffUrl(repoRef: string, fromTag: string, toTag: string): string {
    const baseUrl = repoRef || 'https://github.com/fluxa-demo/service';
    return `${baseUrl}/compare/${encodeURIComponent(fromTag)}...${encodeURIComponent(toTag)}`;
  }
}

export class SimulatedDeployProvider implements DeployProvider {
  readonly name = 'simulated';
  private readonly delayMs: number;

  constructor(options?: { delayMs?: number }) {
    this.delayMs = options?.delayMs ?? 0;
  }

  private async simulateLatency(): Promise<number> {
    if (this.delayMs <= 0) return 0;
    const jitter = Math.floor((Math.random() - 0.5) * Math.min(600, this.delayMs * 0.5));
    const waitMs = Math.max(20, this.delayMs + jitter);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return waitMs;
  }

  async deploy(req: DeployRequest): Promise<DeployResult> {
    const started = Date.now();
    await this.simulateLatency();
    const shouldFail = req.version.includes('fail');
    const elapsedMs = Date.now() - started;
    return {
      externalId: `sim-${req.deploymentId}`,
      status: shouldFail ? 'failed' : 'succeeded',
      logs: [
        `[fluxa:simulated] Deploying ${req.serviceSlug}@${req.version} to ${req.envKey}`,
        `[fluxa:simulated] Loaded ${Object.keys(req.envVars).length} resolved env vars`,
        shouldFail
          ? `[fluxa:simulated] ERROR: Simulated health probe failed for ${req.version} (${elapsedMs}ms)`
          : `[fluxa:simulated] Deployment healthy and serving traffic (${elapsedMs}ms)`,
      ],
    };
  }

  async rollback(req: DeployRequest & { targetVersion: string }): Promise<DeployResult> {
    const started = Date.now();
    await this.simulateLatency();
    const elapsedMs = Date.now() - started;
    return {
      externalId: `sim-rb-${req.deploymentId}`,
      status: 'succeeded',
      logs: [
        `[fluxa:simulated] Rolling back ${req.serviceSlug} in ${req.envKey} to ${req.targetVersion}`,
        `[fluxa:simulated] Rollback completed successfully (${elapsedMs}ms)`,
      ],
    };
  }

  async healthCheck(serviceSlug: string, envKey: string): Promise<{ healthy: boolean; message: string }> {
    return {
      healthy: true,
      message: `${serviceSlug} (${envKey}) responded 200 OK`,
    };
  }
}

export class ConsoleNotifierProvider implements NotifierProvider {
  readonly name = 'in-app';

  async send(msg: NotificationMessage): Promise<{ delivered: boolean }> {
    console.log(
      JSON.stringify({
        event: 'fluxa.notification',
        title: msg.title,
        recipients: msg.recipients,
      }),
    );
    return { delivered: true };
  }
}
