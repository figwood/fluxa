export interface RepoTag {
  name: string;
  commitSha: string;
  url: string;
  createdAt: string;
}

export interface RepoProvider {
  readonly name: string;
  listTags(repoRef: string): Promise<RepoTag[]>;
  getDiffUrl(repoRef: string, fromTag: string, toTag: string): string;
}

export interface DeployRequest {
  deploymentId: string;
  serviceSlug: string;
  envKey: string;
  version: string;
  envVars: Record<string, string>;
}

export interface DeployResult {
  externalId: string;
  status: 'succeeded' | 'failed';
  logs: string[];
}

export interface DeployProvider {
  readonly name: string;
  deploy(req: DeployRequest): Promise<DeployResult>;
  rollback(req: DeployRequest & { targetVersion: string }): Promise<DeployResult>;
  healthCheck(serviceSlug: string, envKey: string): Promise<{ healthy: boolean; message: string }>;
}

export interface NotificationMessage {
  title: string;
  body: string;
  recipients: string[];
  metadata?: Record<string, string>;
}

export interface NotifierProvider {
  readonly name: string;
  send(msg: NotificationMessage): Promise<{ delivered: boolean }>;
}
