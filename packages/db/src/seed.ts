/**
 * Deterministic demo seed dataset for Fluxa IDP.
 * Used by both Node/Docker local store and Cloudflare D1 seeding.
 */
export interface SeedUser {
  id: string;
  email: string;
  displayName: string;
  authSource: 'local' | 'oidc' | 'demo';
  createdAt: number;
}

export interface SeedPermission {
  id: string;
  name: string;
  permission: string;
  description: string;
}

export interface SeedRole {
  id: string;
  scope: 'global' | 'system';
  name: string;
  description: string;
  isBuiltin: boolean;
  permissionIds: string[];
}

export interface SeedEnvironment {
  id: string;
  key: string;
  name: string;
  sortOrder: number;
  requiresApproval: boolean;
}

export interface SeedSystem {
  id: string;
  code: string;
  name: string;
  description: string;
  ownerEmail: string;
  createdAt: number;
}

export interface SeedSystemMember {
  id: string;
  systemId: string;
  userEmail: string;
  roleId: string;
}

export interface SeedService {
  id: string;
  systemId: string;
  slug: string;
  name: string;
  repoProvider: 'simulated' | 'github' | 'gitlab';
  repoRef: string;
  deployProvider: 'simulated' | 'webhook' | 'github-actions';
  deployConfigJson: string;
  createdAt: number;
}

export interface SeedServiceEnvState {
  id: string;
  serviceId: string;
  envKey: string;
  activeVersion: string;
  lastDeployedAt: number | null;
  healthStatus: 'healthy' | 'degraded' | 'unknown';
}

export interface SeedEnvVarPlain {
  id: string;
  scope: 'system' | 'service';
  scopeId: string;
  envKey: string;
  key: string;
  value: string;
  isSecret: boolean;
  updatedBy: string;
  updatedAt: number;
}

export interface SeedWorkflow {
  id: string;
  name: string;
  description: string;
  startStatusKey: string;
  createdAt: number;
}

export interface SeedWorkflowStatus {
  id: string;
  workflowId: string;
  statusKey: string;
  name: string;
  category: 'draft' | 'approval' | 'deploying' | 'done' | 'failed' | 'in_progress';
  onEnterActionsJson: string;
  posX: number;
  posY: number;
}

export interface SeedWorkflowTransition {
  id: string;
  workflowId: string;
  transitionKey: string;
  name: string;
  fromStatusKey: string;
  toStatusKey: string;
  requiredPermission: string;
  guardRuleJson: string | null;
  actionsJson: string;
  displayOrder: number;
}

export interface SeedRelease {
  id: string;
  releaseKey: string;
  systemId: string;
  workflowId: string;
  envKey: string;
  title: string;
  description: string;
  statusKey: string;
  reporterEmail: string;
  assigneeEmail: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SeedReleaseItem {
  id: string;
  releaseId: string;
  serviceId: string;
  targetVersion: string;
  previousVersion: string;
  sortOrder: number;
}

export interface SeedIntegration {
  id: string;
  kind: 'repo' | 'deploy' | 'notifier';
  provider: 'simulated' | 'github' | 'gitlab' | 'webhook' | 'feishu' | 'slack';
  name: string;
  configJson: string;
  enabled: boolean;
  createdAt: number;
}

export function createSeedData(now = Date.now()) {
  const day = 86_400_000;

  const permissions: SeedPermission[] = [
    { id: 'perm-all', name: 'All Permissions', permission: '*', description: 'Full platform administrator access' },
    { id: 'perm-system-all', name: 'System Admin', permission: 'system:*', description: 'Manage systems, members, and services' },
    { id: 'perm-service-deploy', name: 'Deploy Service', permission: 'service:deploy', description: 'Trigger deployments and rollbacks' },
    { id: 'perm-release-create', name: 'Create Release', permission: 'release:create', description: 'Open release requests' },
    { id: 'perm-release-approve', name: 'Approve Release', permission: 'release:approve', description: 'Approve or reject gated releases' },
    { id: 'perm-config-write', name: 'Manage Config', permission: 'config:write', description: 'Create or update environment variables and secrets' },
    { id: 'perm-workflow-write', name: 'Manage Workflow', permission: 'workflow:write', description: 'Edit release workflows and transition rules' },
  ];

  const roles: SeedRole[] = [
    {
      id: 'role-sys-admin',
      scope: 'global',
      name: 'sys_admin',
      description: 'Platform administrator with unrestricted access',
      isBuiltin: true,
      permissionIds: ['perm-all'],
    },
    {
      id: 'role-tech-lead',
      scope: 'system',
      name: 'tech_lead',
      description: 'System lead able to approve releases, manage config, and deploy',
      isBuiltin: true,
      permissionIds: ['perm-system-all', 'perm-service-deploy', 'perm-release-create', 'perm-release-approve', 'perm-config-write'],
    },
    {
      id: 'role-developer',
      scope: 'system',
      name: 'developer',
      description: 'Developer able to create releases and deploy to non-prod',
      isBuiltin: true,
      permissionIds: ['perm-release-create', 'perm-service-deploy'],
    },
  ];

  const users: SeedUser[] = [
    { id: 'user-admin', email: 'admin@fluxa.dev', displayName: 'Alice (SysAdmin)', authSource: 'demo', createdAt: now - 30 * day },
    { id: 'user-lead', email: 'lead@fluxa.dev', displayName: 'Bob (Tech Lead)', authSource: 'demo', createdAt: now - 25 * day },
    { id: 'user-dev', email: 'dev@fluxa.dev', displayName: 'Carol (Developer)', authSource: 'demo', createdAt: now - 20 * day },
  ];

  const environments: SeedEnvironment[] = [
    { id: 'env-dev', key: 'dev', name: 'Development', sortOrder: 1, requiresApproval: false },
    { id: 'env-staging', key: 'staging', name: 'Staging', sortOrder: 2, requiresApproval: false },
    { id: 'env-canary', key: 'canary', name: 'Canary', sortOrder: 3, requiresApproval: true },
    { id: 'env-prod', key: 'prod', name: 'Production', sortOrder: 4, requiresApproval: true },
  ];

  const systems: SeedSystem[] = [
    {
      id: 'sys-payments',
      code: 'payments',
      name: 'Payments Platform',
      description: 'Core checkout, ledger, and billing services.',
      ownerEmail: 'lead@fluxa.dev',
      createdAt: now - 20 * day,
    },
    {
      id: 'sys-edge',
      code: 'edge-gateway',
      name: 'Edge Gateway',
      description: 'API gateway, auth edge workers, and rate limiting.',
      ownerEmail: 'admin@fluxa.dev',
      createdAt: now - 15 * day,
    },
  ];

  const systemMembers: SeedSystemMember[] = [
    { id: 'sm-1', systemId: 'sys-payments', userEmail: 'lead@fluxa.dev', roleId: 'role-tech-lead' },
    { id: 'sm-2', systemId: 'sys-payments', userEmail: 'dev@fluxa.dev', roleId: 'role-developer' },
    { id: 'sm-3', systemId: 'sys-edge', userEmail: 'admin@fluxa.dev', roleId: 'role-tech-lead' },
    { id: 'sm-4', systemId: 'sys-edge', userEmail: 'dev@fluxa.dev', roleId: 'role-developer' },
  ];

  const services: SeedService[] = [
    {
      id: 'svc-checkout-api',
      systemId: 'sys-payments',
      slug: 'checkout-api',
      name: 'Checkout API',
      repoProvider: 'simulated',
      repoRef: 'https://github.com/fluxa-demo/checkout-api',
      deployProvider: 'simulated',
      deployConfigJson: '{}',
      createdAt: now - 18 * day,
    },
    {
      id: 'svc-ledger-worker',
      systemId: 'sys-payments',
      slug: 'ledger-worker',
      name: 'Ledger Worker',
      repoProvider: 'simulated',
      repoRef: 'https://github.com/fluxa-demo/ledger-worker',
      deployProvider: 'simulated',
      deployConfigJson: '{}',
      createdAt: now - 16 * day,
    },
    {
      id: 'svc-edge-router',
      systemId: 'sys-edge',
      slug: 'edge-router',
      name: 'Edge Router',
      repoProvider: 'simulated',
      repoRef: 'https://github.com/fluxa-demo/edge-router',
      deployProvider: 'simulated',
      deployConfigJson: '{}',
      createdAt: now - 14 * day,
    },
  ];

  const serviceEnvStates: SeedServiceEnvState[] = [
    { id: 'ses-1', serviceId: 'svc-checkout-api', envKey: 'dev', activeVersion: 'v1.4.0', lastDeployedAt: now - day, healthStatus: 'healthy' },
    { id: 'ses-2', serviceId: 'svc-checkout-api', envKey: 'staging', activeVersion: 'v1.3.2', lastDeployedAt: now - 2 * day, healthStatus: 'healthy' },
    { id: 'ses-3', serviceId: 'svc-checkout-api', envKey: 'prod', activeVersion: 'v1.3.1', lastDeployedAt: now - 5 * day, healthStatus: 'healthy' },
    { id: 'ses-4', serviceId: 'svc-ledger-worker', envKey: 'dev', activeVersion: 'v1.4.0', lastDeployedAt: now - day, healthStatus: 'healthy' },
    { id: 'ses-5', serviceId: 'svc-ledger-worker', envKey: 'prod', activeVersion: 'v1.3.1', lastDeployedAt: now - 6 * day, healthStatus: 'healthy' },
    { id: 'ses-6', serviceId: 'svc-edge-router', envKey: 'staging', activeVersion: 'v2.1.0', lastDeployedAt: now - 3 * day, healthStatus: 'healthy' },
    { id: 'ses-7', serviceId: 'svc-edge-router', envKey: 'prod', activeVersion: 'v2.0.4', lastDeployedAt: now - 7 * day, healthStatus: 'healthy' },
  ];

  const envVars: SeedEnvVarPlain[] = [
    { id: 'ev-1', scope: 'system', scopeId: 'sys-payments', envKey: 'prod', key: 'LOG_LEVEL', value: 'info', isSecret: false, updatedBy: 'lead@fluxa.dev', updatedAt: now - 5 * day },
    { id: 'ev-2', scope: 'system', scopeId: 'sys-payments', envKey: 'prod', key: 'OTEL_EXPORTER_ENDPOINT', value: 'https://otel.fluxa.dev', isSecret: false, updatedBy: 'lead@fluxa.dev', updatedAt: now - 5 * day },
    { id: 'ev-3', scope: 'system', scopeId: 'sys-payments', envKey: 'prod', key: 'STRIPE_API_KEY', value: 'sk_live_demo_redacted_9f8e7d', isSecret: true, updatedBy: 'lead@fluxa.dev', updatedAt: now - 4 * day },
    { id: 'ev-4', scope: 'service', scopeId: 'svc-checkout-api', envKey: 'prod', key: 'LOG_LEVEL', value: 'warn', isSecret: false, updatedBy: 'lead@fluxa.dev', updatedAt: now - 2 * day },
    { id: 'ev-5', scope: 'service', scopeId: 'svc-checkout-api', envKey: 'prod', key: 'CHECKOUT_TIMEOUT_MS', value: '4500', isSecret: false, updatedBy: 'lead@fluxa.dev', updatedAt: now - 2 * day },
    { id: 'ev-6', scope: 'service', scopeId: 'svc-checkout-api', envKey: 'staging', key: 'LOG_LEVEL', value: 'debug', isSecret: false, updatedBy: 'dev@fluxa.dev', updatedAt: now - day },
  ];

  const workflows: SeedWorkflow[] = [
    {
      id: 'wf-golden-path',
      name: 'Golden Path Release',
      description: 'Standard two-gate release pipeline: draft → pending approval → approved → deploying → released.',
      startStatusKey: 'draft',
      createdAt: now - 30 * day,
    },
  ];

  const workflowStatuses: SeedWorkflowStatus[] = [
    { id: 'ws-draft', workflowId: 'wf-golden-path', statusKey: 'draft', name: 'Draft', category: 'draft', onEnterActionsJson: '[]', posX: 220, posY: 0 },
    {
      id: 'ws-pending',
      workflowId: 'wf-golden-path',
      statusKey: 'pending_approval',
      name: 'Pending Approval',
      category: 'approval',
      onEnterActionsJson: JSON.stringify([{ type: 'notify', channel: 'in-app', template: 'Release awaiting approval', recipients: ['lead@fluxa.dev'] }]),
      posX: 220,
      posY: 130,
    },
    { id: 'ws-rejected', workflowId: 'wf-golden-path', statusKey: 'rejected', name: 'Rejected', category: 'failed', onEnterActionsJson: '[]', posX: 480, posY: 130 },
    { id: 'ws-approved', workflowId: 'wf-golden-path', statusKey: 'approved', name: 'Approved', category: 'in_progress', onEnterActionsJson: '[]', posX: 220, posY: 260 },
    { id: 'ws-deploying', workflowId: 'wf-golden-path', statusKey: 'deploying', name: 'Deploying', category: 'deploying', onEnterActionsJson: JSON.stringify([{ type: 'deploy' }]), posX: 220, posY: 390 },
    { id: 'ws-released', workflowId: 'wf-golden-path', statusKey: 'released', name: 'Released', category: 'done', onEnterActionsJson: '[]', posX: 220, posY: 520 },
    { id: 'ws-rolled-back', workflowId: 'wf-golden-path', statusKey: 'rolled_back', name: 'Rolled Back', category: 'failed', onEnterActionsJson: JSON.stringify([{ type: 'rollback' }]), posX: 480, posY: 455 },
  ];

  const workflowTransitions: SeedWorkflowTransition[] = [
    {
      id: 'wt-submit',
      workflowId: 'wf-golden-path',
      transitionKey: 'submit',
      name: 'Submit for Approval',
      fromStatusKey: 'draft,rejected',
      toStatusKey: 'pending_approval',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_lead' }] }),
      actionsJson: '[]',
      displayOrder: 1,
    },
    {
      id: 'wt-approve',
      workflowId: 'wf-golden-path',
      transitionKey: 'approve',
      name: 'Approve Release',
      fromStatusKey: 'pending_approval',
      toStatusKey: 'approved',
      requiredPermission: 'release:approve',
      guardRuleJson: JSON.stringify({ all: [{ inSystemRole: 'tech_lead' }, { neq: ['$operator', '$reporter'] }] }),
      actionsJson: '[]',
      displayOrder: 2,
    },
    {
      id: 'wt-reject',
      workflowId: 'wf-golden-path',
      transitionKey: 'reject',
      name: 'Reject Release',
      fromStatusKey: 'pending_approval',
      toStatusKey: 'rejected',
      requiredPermission: 'release:approve',
      guardRuleJson: JSON.stringify({ inSystemRole: 'tech_lead' }),
      actionsJson: '[]',
      displayOrder: 3,
    },
    {
      id: 'wt-deploy',
      workflowId: 'wf-golden-path',
      transitionKey: 'deploy',
      name: 'Start Deployment',
      fromStatusKey: 'approved',
      toStatusKey: 'deploying',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: JSON.stringify([{ type: 'deploy' }]),
      displayOrder: 4,
    },
    {
      id: 'wt-complete',
      workflowId: 'wf-golden-path',
      transitionKey: 'mark_released',
      name: 'Mark Released',
      fromStatusKey: 'deploying',
      toStatusKey: 'released',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 5,
    },
    {
      id: 'wt-rollback',
      workflowId: 'wf-golden-path',
      transitionKey: 'rollback',
      name: 'Rollback',
      fromStatusKey: 'deploying,released',
      toStatusKey: 'rolled_back',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: JSON.stringify([{ type: 'rollback' }]),
      displayOrder: 6,
    },
  ];

  const releases: SeedRelease[] = [
    {
      id: 'rel-101',
      releaseKey: 'REL-101',
      systemId: 'sys-payments',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Checkout API v1.3.2 latency patch',
      description: 'Reduces p99 payment intent creation latency by pooling upstream connections.',
      statusKey: 'pending_approval',
      reporterEmail: 'dev@fluxa.dev',
      assigneeEmail: 'lead@fluxa.dev',
      createdAt: now - 3 * 3600_000,
      updatedAt: now - 2 * 3600_000,
    },
    {
      id: 'rel-102',
      releaseKey: 'REL-102',
      systemId: 'sys-edge',
      workflowId: 'wf-golden-path',
      envKey: 'staging',
      title: 'Edge Router v2.1.0 canary rollout',
      description: 'Enables HTTP/3 coalescing in staging.',
      statusKey: 'approved',
      reporterEmail: 'admin@fluxa.dev',
      assigneeEmail: 'admin@fluxa.dev',
      createdAt: now - 8 * 3600_000,
      updatedAt: now - 3600_000,
    },
  ];

  const releaseItems: SeedReleaseItem[] = [
    { id: 'ri-1', releaseId: 'rel-101', serviceId: 'svc-checkout-api', targetVersion: 'v1.3.2', previousVersion: 'v1.3.1', sortOrder: 0 },
    { id: 'ri-2', releaseId: 'rel-102', serviceId: 'svc-edge-router', targetVersion: 'v2.1.0', previousVersion: 'v2.0.4', sortOrder: 0 },
  ];

  const integrations: SeedIntegration[] = [
    { id: 'int-sim-repo', kind: 'repo', provider: 'simulated', name: 'Built-in Simulated Repo', configJson: '{}', enabled: true, createdAt: now - 30 * day },
    { id: 'int-sim-deploy', kind: 'deploy', provider: 'simulated', name: 'Built-in Simulated Deployer', configJson: '{}', enabled: true, createdAt: now - 30 * day },
    { id: 'int-in-app-notify', kind: 'notifier', provider: 'simulated', name: 'In-App Console Notifier', configJson: '{}', enabled: true, createdAt: now - 30 * day },
  ];

  return {
    permissions,
    roles,
    users,
    environments,
    systems,
    systemMembers,
    services,
    serviceEnvStates,
    envVars,
    workflows,
    workflowStatuses,
    workflowTransitions,
    releases,
    releaseItems,
    integrations,
  };
}
