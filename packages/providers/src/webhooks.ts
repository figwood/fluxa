import type {
  DeployProvider,
  DeployRequest,
  DeployResult,
  NotificationMessage,
  NotifierProvider,
  RepoProvider,
  RepoTag,
} from './types';

export interface WebhookDeployConfig {
  deployUrl: string;
  rollbackUrl?: string;
  healthUrl?: string;
  authHeader?: string;
}

export class WebhookDeployProvider implements DeployProvider {
  readonly name = 'webhook';

  constructor(private readonly config: WebhookDeployConfig) {}

  async deploy(req: DeployRequest): Promise<DeployResult> {
    const res = await fetch(this.config.deployUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.config.authHeader ? { Authorization: this.config.authHeader } : {}),
      },
      body: JSON.stringify(req),
    });
    const text = await res.text();
    return {
      externalId: res.headers.get('x-deployment-id') ?? `wh-${req.deploymentId}`,
      status: res.ok ? 'succeeded' : 'failed',
      logs: [
        `[fluxa:webhook] POST ${this.config.deployUrl} -> HTTP ${res.status}`,
        text.slice(0, 1000) || '(empty body)',
      ],
    };
  }

  async rollback(req: DeployRequest & { targetVersion: string }): Promise<DeployResult> {
    const url = this.config.rollbackUrl ?? this.config.deployUrl;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.config.authHeader ? { Authorization: this.config.authHeader } : {}),
      },
      body: JSON.stringify({ ...req, action: 'rollback' }),
    });
    const text = await res.text();
    return {
      externalId: `wh-rb-${req.deploymentId}`,
      status: res.ok ? 'succeeded' : 'failed',
      logs: [`[fluxa:webhook] ROLLBACK POST ${url} -> HTTP ${res.status}`, text.slice(0, 1000) || '(empty body)'],
    };
  }

  async healthCheck(serviceSlug: string, envKey: string): Promise<{ healthy: boolean; message: string }> {
    if (!this.config.healthUrl) {
      return { healthy: true, message: `${serviceSlug} (${envKey}) no healthUrl configured` };
    }
    try {
      const res = await fetch(this.config.healthUrl);
      return { healthy: res.ok, message: `${serviceSlug} (${envKey}) HTTP ${res.status}` };
    } catch (err) {
      return { healthy: false, message: err instanceof Error ? err.message : 'Health check failed' };
    }
  }
}

export class WebhookNotifierProvider implements NotifierProvider {
  readonly name = 'webhook';

  constructor(private readonly webhookUrl: string, private readonly authHeader?: string) {}

  async send(msg: NotificationMessage): Promise<{ delivered: boolean }> {
    const res = await fetch(this.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.authHeader ? { Authorization: this.authHeader } : {}),
      },
      body: JSON.stringify({
        text: `${msg.title}\n${msg.body}`,
        title: msg.title,
        body: msg.body,
        recipients: msg.recipients,
        metadata: msg.metadata ?? {},
      }),
    });
    return { delivered: res.ok };
  }
}

export class GitHubRepoProvider implements RepoProvider {
  readonly name = 'github';

  constructor(private readonly token?: string) {}

  private parseOwnerRepo(repoRef: string): { owner: string; repo: string } | null {
    const match = repoRef.match(/github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?/i);
    if (!match?.[1] || !match[2]) return null;
    return { owner: match[1], repo: match[2] };
  }

  async listTags(repoRef: string): Promise<RepoTag[]> {
    const parsed = this.parseOwnerRepo(repoRef);
    if (!parsed) return [];
    const res = await fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}/tags?per_page=20`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'fluxa-idp',
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{ name: string; commit: { sha: string } }>;
    return rows.map((row) => ({
      name: row.name,
      commitSha: row.commit.sha.slice(0, 7),
      url: `https://github.com/${parsed.owner}/${parsed.repo}/releases/tag/${encodeURIComponent(row.name)}`,
      createdAt: new Date().toISOString(),
    }));
  }

  getDiffUrl(repoRef: string, fromTag: string, toTag: string): string {
    const parsed = this.parseOwnerRepo(repoRef);
    const base = parsed ? `https://github.com/${parsed.owner}/${parsed.repo}` : repoRef;
    return `${base}/compare/${encodeURIComponent(fromTag)}...${encodeURIComponent(toTag)}`;
  }
}
