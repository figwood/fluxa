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
  runtimeType: 'k8s' | 'vm';
  runtimeConfigJson: string;
}

export interface SeedSystem {
  id: string;
  code: string;
  name: string;
  description: string;
  ownerEmail: string;
  envKeys: string[];
  notifyGroupId: string;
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
  conflictRulesJson: string;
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
  ccTo: string;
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
    { id: 'perm-release-qa', name: 'QA Review', permission: 'release:qa_approve', description: 'Approve or reject QA review gates' },
    { id: 'perm-release-approve', name: 'Approve Release', permission: 'release:approve', description: 'Approve or reject production releases' },
    { id: 'perm-config-write', name: 'Manage Config', permission: 'config:write', description: 'Create or update environment variables and secrets' },
    { id: 'perm-workflow-write', name: 'Manage Workflow', permission: 'workflow:write', description: 'Edit release workflows and transition rules' },
  ];

  const roles: SeedRole[] = [
    {
      id: 'role-sys-admin',
      scope: 'global',
      name: 'admin',
      description: 'Platform administrator with unrestricted access',
      isBuiltin: true,
      permissionIds: ['perm-all'],
    },
    {
      id: 'role-tech-lead',
      scope: 'system',
      name: 'tech_leader',
      description: 'Project leader able to manage systems, config, create/approve releases, and deploy',
      isBuiltin: true,
      permissionIds: ['perm-system-all', 'perm-service-deploy', 'perm-release-create', 'perm-release-approve', 'perm-config-write'],
    },
    {
      id: 'role-qa',
      scope: 'system',
      name: 'qa',
      description: 'QA reviewer: cannot create releases, can approve/reject QA nodes',
      isBuiltin: true,
      permissionIds: ['perm-release-qa'],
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
    { id: 'user-admin', email: 'admin@fluxa.dev', displayName: 'Alice (Admin)', authSource: 'demo', createdAt: now - 30 * day },
    { id: 'user-lead', email: 'lead@fluxa.dev', displayName: 'Bob (Tech Leader)', authSource: 'demo', createdAt: now - 25 * day },
    { id: 'user-qa', email: 'qa@fluxa.dev', displayName: 'Dana (QA)', authSource: 'demo', createdAt: now - 22 * day },
    { id: 'user-dev', email: 'dev@fluxa.dev', displayName: 'Carol (Developer)', authSource: 'demo', createdAt: now - 20 * day },
  ];

  const environments: SeedEnvironment[] = [
    {
      id: 'env-dev',
      key: 'dev',
      name: 'Development',
      sortOrder: 1,
      requiresApproval: false,
      runtimeType: 'k8s',
      runtimeConfigJson: JSON.stringify({ cluster: 'dev-k8s', namespace: 'fluxa-dev' }),
    },
    {
      id: 'env-staging',
      key: 'staging',
      name: 'Staging',
      sortOrder: 2,
      requiresApproval: false,
      runtimeType: 'k8s',
      runtimeConfigJson: JSON.stringify({ cluster: 'staging-k8s', namespace: 'fluxa-staging' }),
    },
    {
      id: 'env-canary',
      key: 'canary',
      name: 'Canary',
      sortOrder: 3,
      requiresApproval: true,
      runtimeType: 'vm',
      runtimeConfigJson: JSON.stringify({ hosts: ['canary-01.internal', 'canary-02.internal'], region: 'us-east' }),
    },
    {
      id: 'env-prod',
      key: 'prod',
      name: 'Production',
      sortOrder: 4,
      requiresApproval: true,
      runtimeType: 'k8s',
      runtimeConfigJson: JSON.stringify({ cluster: 'prod-k8s', namespace: 'fluxa-prod' }),
    },
  ];

  const systems: SeedSystem[] = [
    {
      id: 'sys-payments',
      code: 'PAY',
      name: 'Payments Platform',
      description: 'Core checkout, ledger, and billing services.',
      ownerEmail: 'lead@fluxa.dev',
      envKeys: ['dev', 'staging', 'prod'],
      notifyGroupId: 'S07PAYMENTS',
      createdAt: now - 20 * day,
    },
    {
      id: 'sys-edge',
      code: 'EDGE',
      name: 'Edge Gateway',
      description: 'API gateway, auth edge workers, and rate limiting.',
      ownerEmail: 'admin@fluxa.dev',
      envKeys: ['staging', 'canary', 'prod'],
      notifyGroupId: 'S07EDGEGW',
      createdAt: now - 15 * day,
    },
  ];

  const systemMembers: SeedSystemMember[] = [
    { id: 'sm-1', systemId: 'sys-payments', userEmail: 'lead@fluxa.dev', roleId: 'role-tech-lead' },
    { id: 'sm-2', systemId: 'sys-payments', userEmail: 'qa@fluxa.dev', roleId: 'role-qa' },
    { id: 'sm-3', systemId: 'sys-payments', userEmail: 'dev@fluxa.dev', roleId: 'role-developer' },
    { id: 'sm-4', systemId: 'sys-edge', userEmail: 'admin@fluxa.dev', roleId: 'role-tech-lead' },
    { id: 'sm-5', systemId: 'sys-edge', userEmail: 'qa@fluxa.dev', roleId: 'role-qa' },
    { id: 'sm-6', systemId: 'sys-edge', userEmail: 'dev@fluxa.dev', roleId: 'role-developer' },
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
      description: 'Draft → Conflict Check → Deploy Staging → QA Review → Prod Approval → Approved → Window Check → Deploy Prod → Released.',
      startStatusKey: 'draft',
      conflictRulesJson: JSON.stringify({
        noDuplicateServices: true,
        noVersionDowngrade: true,
        blockOnEarlierPendingRelease: true,
        terminalStatuses: ['released', 'rolled_back', 'rejected', 'terminated'],
      }),
      createdAt: now - 30 * day,
    },
    {
      id: 'wf-env-vars',
      name: 'Environment Variables Release',
      description: 'Single-service CRUD workflow for staging and production environment variables.',
      startStatusKey: 'draft',
      conflictRulesJson: JSON.stringify({
        noDuplicateServices: true,
        noVersionDowngrade: true,
        blockOnEarlierPendingRelease: true,
        terminalStatuses: ['released', 'rolled_back', 'rejected', 'terminated'],
      }),
      createdAt: now - 30 * day,
    },
  ];

  const workflowStatuses: SeedWorkflowStatus[] = [
    { id: 'ws-draft', workflowId: 'wf-golden-path', statusKey: 'draft', name: 'Draft', category: 'draft', onEnterActionsJson: '[]', posX: 60, posY: 0 },
    {
      id: 'ws-conflict-check',
      workflowId: 'wf-golden-path',
      statusKey: 'conflict_check',
      name: 'Conflict Detection',
      category: 'in_progress',
      onEnterActionsJson: '[]',
      posX: 60,
      posY: 128,
    },
    {
      id: 'ws-conflict',
      workflowId: 'wf-golden-path',
      statusKey: 'conflict',
      name: 'Conflict',
      category: 'failed',
      onEnterActionsJson: '[]',
      posX: 330,
      posY: 128,
    },
    {
      id: 'ws-staging',
      workflowId: 'wf-golden-path',
      statusKey: 'staging_deploying',
      name: 'Deploy Staging',
      category: 'deploying',
      onEnterActionsJson: JSON.stringify([{ type: 'deploy', env: 'staging' }]),
      posX: 60,
      posY: 256,
    },
    {
      id: 'ws-qa',
      workflowId: 'wf-golden-path',
      statusKey: 'qa_review',
      name: 'QA Review',
      category: 'approval',
      onEnterActionsJson: JSON.stringify([{ type: 'notify', channel: 'in-app', template: 'Staging ready for QA verification', recipients: ['qa@fluxa.dev'] }]),
      posX: 60,
      posY: 384,
    },
    {
      id: 'ws-pending',
      workflowId: 'wf-golden-path',
      statusKey: 'pending_approval',
      name: 'Prod Approval',
      category: 'approval',
      onEnterActionsJson: JSON.stringify([{ type: 'notify', channel: 'in-app', template: 'QA passed — awaiting Tech Leader approval', recipients: ['lead@fluxa.dev'] }]),
      posX: 60,
      posY: 512,
    },
    { id: 'ws-approved', workflowId: 'wf-golden-path', statusKey: 'approved', name: 'Approved', category: 'in_progress', onEnterActionsJson: '[]', posX: 60, posY: 640 },
    {
      id: 'ws-window-check',
      workflowId: 'wf-golden-path',
      statusKey: 'window_check',
      name: 'Release Window Check',
      category: 'in_progress',
      onEnterActionsJson: '[]',
      posX: 60,
      posY: 768,
    },
    {
      id: 'ws-window-blocked',
      workflowId: 'wf-golden-path',
      statusKey: 'window_blocked',
      name: 'Outside Release Window',
      category: 'failed',
      onEnterActionsJson: '[]',
      posX: 330,
      posY: 768,
    },
    {
      id: 'ws-deploying',
      workflowId: 'wf-golden-path',
      statusKey: 'deploying',
      name: 'Deploy Prod',
      category: 'deploying',
      onEnterActionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]),
      posX: 60,
      posY: 896,
    },
    { id: 'ws-released', workflowId: 'wf-golden-path', statusKey: 'released', name: 'Released', category: 'done', onEnterActionsJson: '[]', posX: 60, posY: 1024 },
    { id: 'ws-rejected', workflowId: 'wf-golden-path', statusKey: 'rejected', name: 'Rejected', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 448 },
    {
      id: 'ws-rolled-back',
      workflowId: 'wf-golden-path',
      statusKey: 'rolled_back',
      name: 'Rolled Back',
      category: 'failed',
      onEnterActionsJson: JSON.stringify([{ type: 'rollback', env: 'prod' }]),
      posX: 330,
      posY: 960,
    },
    // Environment Variables Release workflow statuses
    { id: 'ws-ev-draft', workflowId: 'wf-env-vars', statusKey: 'draft', name: 'Draft', category: 'draft', onEnterActionsJson: '[]', posX: 60, posY: 0 },
    { id: 'ws-ev-conflict-check', workflowId: 'wf-env-vars', statusKey: 'conflict_check', name: 'Conflict Detection', category: 'in_progress', onEnterActionsJson: '[]', posX: 60, posY: 128 },
    { id: 'ws-ev-conflict', workflowId: 'wf-env-vars', statusKey: 'conflict', name: 'Conflict', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 128 },
    { id: 'ws-ev-staging', workflowId: 'wf-env-vars', statusKey: 'staging_deploying', name: 'Deploy Staging', category: 'deploying', onEnterActionsJson: JSON.stringify([{ type: 'deploy', env: 'staging' }]), posX: 60, posY: 256 },
    { id: 'ws-ev-qa', workflowId: 'wf-env-vars', statusKey: 'qa_review', name: 'QA Review', category: 'approval', onEnterActionsJson: JSON.stringify([{ type: 'notify', channel: 'in-app', template: 'Env vars applied to staging — awaiting QA', recipients: ['qa@fluxa.dev'] }]), posX: 60, posY: 384 },
    { id: 'ws-ev-pending', workflowId: 'wf-env-vars', statusKey: 'pending_approval', name: 'Prod Approval', category: 'approval', onEnterActionsJson: JSON.stringify([{ type: 'notify', channel: 'in-app', template: 'Env vars QA passed — awaiting Tech Leader approval', recipients: ['lead@fluxa.dev'] }]), posX: 60, posY: 512 },
    { id: 'ws-ev-approved', workflowId: 'wf-env-vars', statusKey: 'approved', name: 'Approved', category: 'in_progress', onEnterActionsJson: '[]', posX: 60, posY: 640 },
    { id: 'ws-ev-window-check', workflowId: 'wf-env-vars', statusKey: 'window_check', name: 'Release Window Check', category: 'in_progress', onEnterActionsJson: '[]', posX: 60, posY: 768 },
    { id: 'ws-ev-window-blocked', workflowId: 'wf-env-vars', statusKey: 'window_blocked', name: 'Outside Release Window', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 768 },
    { id: 'ws-ev-deploying', workflowId: 'wf-env-vars', statusKey: 'deploying', name: 'Deploy Prod', category: 'deploying', onEnterActionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]), posX: 60, posY: 896 },
    { id: 'ws-ev-released', workflowId: 'wf-env-vars', statusKey: 'released', name: 'Released', category: 'done', onEnterActionsJson: '[]', posX: 60, posY: 1024 },
    { id: 'ws-ev-rejected', workflowId: 'wf-env-vars', statusKey: 'rejected', name: 'Rejected', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 448 },
    { id: 'ws-ev-rolled-back', workflowId: 'wf-env-vars', statusKey: 'rolled_back', name: 'Rolled Back', category: 'failed', onEnterActionsJson: JSON.stringify([{ type: 'rollback', env: 'prod' }]), posX: 330, posY: 960 },
    { id: 'ws-terminated', workflowId: 'wf-golden-path', statusKey: 'terminated', name: 'Terminated', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 0 },
    { id: 'ws-ev-terminated', workflowId: 'wf-env-vars', statusKey: 'terminated', name: 'Terminated', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 0 },
    { id: 'ws-failed', workflowId: 'wf-golden-path', statusKey: 'failed', name: 'Deploy Failed', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 256 },
    { id: 'ws-ev-failed', workflowId: 'wf-env-vars', statusKey: 'failed', name: 'Deploy Failed', category: 'failed', onEnterActionsJson: '[]', posX: 330, posY: 256 },
  ];

  const workflowTransitions: SeedWorkflowTransition[] = [
    {
      id: 'wt-start',
      workflowId: 'wf-golden-path',
      transitionKey: 'start',
      name: 'Start',
      fromStatusKey: 'draft,rejected',
      toStatusKey: 'conflict_check',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: '[]',
      displayOrder: 1,
    },
    {
      id: 'wt-mark-conflict',
      workflowId: 'wf-golden-path',
      transitionKey: 'mark_conflict',
      name: 'Mark Conflict',
      fromStatusKey: 'conflict_check',
      toStatusKey: 'conflict',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: '[]',
      displayOrder: 2,
    },
    {
      id: 'wt-recheck-conflict',
      workflowId: 'wf-golden-path',
      transitionKey: 'recheck_conflict',
      name: 'Re-check Conflicts',
      fromStatusKey: 'conflict',
      toStatusKey: 'conflict_check',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: '[]',
      displayOrder: 3,
    },
    {
      id: 'wt-deploy-staging',
      workflowId: 'wf-golden-path',
      transitionKey: 'deploy_staging',
      name: 'Deploy to Staging',
      fromStatusKey: 'conflict_check',
      toStatusKey: 'staging_deploying',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'staging' }]),
      displayOrder: 4,
    },
    {
      id: 'wt-submit-qa',
      workflowId: 'wf-golden-path',
      transitionKey: 'submit_qa',
      name: 'Submit for QA',
      fromStatusKey: 'staging_deploying',
      toStatusKey: 'qa_review',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 3,
    },
    {
      id: 'wt-retry-staging',
      workflowId: 'wf-golden-path',
      transitionKey: 'retry_staging',
      name: 'Retry Staging Deploy',
      fromStatusKey: 'qa_review,failed',
      toStatusKey: 'staging_deploying',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'staging' }]),
      displayOrder: 11,
    },
    {
      id: 'wt-qa-approve',
      workflowId: 'wf-golden-path',
      transitionKey: 'qa_approve',
      name: 'QA Approve',
      fromStatusKey: 'qa_review',
      toStatusKey: 'pending_approval',
      requiredPermission: 'release:qa_approve',
      guardRuleJson: JSON.stringify({ inSystemRole: 'qa' }),
      actionsJson: '[]',
      displayOrder: 4,
    },
    {
      id: 'wt-qa-reject',
      workflowId: 'wf-golden-path',
      transitionKey: 'qa_reject',
      name: 'QA Reject',
      fromStatusKey: 'qa_review',
      toStatusKey: 'rejected',
      requiredPermission: 'release:qa_approve',
      guardRuleJson: JSON.stringify({ inSystemRole: 'qa' }),
      actionsJson: '[]',
      displayOrder: 5,
    },
    {
      id: 'wt-approve',
      workflowId: 'wf-golden-path',
      transitionKey: 'approve',
      name: 'Approve Prod',
      fromStatusKey: 'pending_approval',
      toStatusKey: 'approved',
      requiredPermission: 'release:approve',
      guardRuleJson: JSON.stringify({ all: [{ inSystemRole: 'tech_leader' }, { neq: ['$operator', '$reporter'] }] }),
      actionsJson: '[]',
      displayOrder: 6,
    },
    {
      id: 'wt-reject',
      workflowId: 'wf-golden-path',
      transitionKey: 'reject',
      name: 'Reject',
      fromStatusKey: 'pending_approval',
      toStatusKey: 'rejected',
      requiredPermission: 'release:approve',
      guardRuleJson: JSON.stringify({ inSystemRole: 'tech_leader' }),
      actionsJson: '[]',
      displayOrder: 7,
    },
    {
      id: 'wt-deploy',
      workflowId: 'wf-golden-path',
      transitionKey: 'deploy',
      name: 'Deploy Prod',
      fromStatusKey: 'approved',
      toStatusKey: 'window_check',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 8,
    },
    {
      id: 'wt-enter-deploy',
      workflowId: 'wf-golden-path',
      transitionKey: 'enter_deploy',
      name: 'Proceed to Prod Deploy',
      fromStatusKey: 'window_check',
      toStatusKey: 'deploying',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]),
      displayOrder: 8,
    },
    {
      id: 'wt-mark-window-blocked',
      workflowId: 'wf-golden-path',
      transitionKey: 'mark_window_blocked',
      name: 'Block Outside Window',
      fromStatusKey: 'window_check',
      toStatusKey: 'window_blocked',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 8,
    },
    {
      id: 'wt-retry-window-check',
      workflowId: 'wf-golden-path',
      transitionKey: 'retry_window_check',
      name: 'Retry Window Check',
      fromStatusKey: 'window_blocked',
      toStatusKey: 'window_check',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 8,
    },
    {
      id: 'wt-force-deploy',
      workflowId: 'wf-golden-path',
      transitionKey: 'force_deploy',
      name: 'Emergency Deploy Prod',
      fromStatusKey: 'window_blocked',
      toStatusKey: 'deploying',
      requiredPermission: '*',
      guardRuleJson: JSON.stringify({ isSysAdmin: true }),
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]),
      displayOrder: 8,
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
      displayOrder: 9,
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
      actionsJson: JSON.stringify([{ type: 'rollback', env: 'prod' }]),
      displayOrder: 10,
    },
    // Environment Variables Release workflow transitions
    {
      id: 'wt-ev-start',
      workflowId: 'wf-env-vars',
      transitionKey: 'start',
      name: 'Start',
      fromStatusKey: 'draft,rejected',
      toStatusKey: 'conflict_check',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: '[]',
      displayOrder: 1,
    },
    {
      id: 'wt-ev-mark-conflict',
      workflowId: 'wf-env-vars',
      transitionKey: 'mark_conflict',
      name: 'Mark Conflict',
      fromStatusKey: 'conflict_check',
      toStatusKey: 'conflict',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: '[]',
      displayOrder: 2,
    },
    {
      id: 'wt-ev-recheck-conflict',
      workflowId: 'wf-env-vars',
      transitionKey: 'recheck_conflict',
      name: 'Re-check Conflicts',
      fromStatusKey: 'conflict',
      toStatusKey: 'conflict_check',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: '[]',
      displayOrder: 3,
    },
    {
      id: 'wt-ev-deploy-staging',
      workflowId: 'wf-env-vars',
      transitionKey: 'deploy_staging',
      name: 'Deploy to Staging',
      fromStatusKey: 'conflict_check',
      toStatusKey: 'staging_deploying',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ any: [{ isReporter: true }, { inSystemRole: 'tech_leader' }] }),
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'staging' }]),
      displayOrder: 4,
    },
    {
      id: 'wt-ev-submit-qa',
      workflowId: 'wf-env-vars',
      transitionKey: 'submit_qa',
      name: 'Submit for QA',
      fromStatusKey: 'staging_deploying',
      toStatusKey: 'qa_review',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 2,
    },
    {
      id: 'wt-ev-retry-staging',
      workflowId: 'wf-env-vars',
      transitionKey: 'retry_staging',
      name: 'Retry Staging Deploy',
      fromStatusKey: 'qa_review,failed',
      toStatusKey: 'staging_deploying',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'staging' }]),
      displayOrder: 11,
    },
    {
      id: 'wt-ev-qa-approve',
      workflowId: 'wf-env-vars',
      transitionKey: 'qa_approve',
      name: 'QA Approve',
      fromStatusKey: 'qa_review',
      toStatusKey: 'pending_approval',
      requiredPermission: 'release:qa_approve',
      guardRuleJson: JSON.stringify({ inSystemRole: 'qa' }),
      actionsJson: '[]',
      displayOrder: 3,
    },
    {
      id: 'wt-ev-qa-reject',
      workflowId: 'wf-env-vars',
      transitionKey: 'qa_reject',
      name: 'QA Reject',
      fromStatusKey: 'qa_review',
      toStatusKey: 'rejected',
      requiredPermission: 'release:qa_approve',
      guardRuleJson: JSON.stringify({ inSystemRole: 'qa' }),
      actionsJson: '[]',
      displayOrder: 4,
    },
    {
      id: 'wt-ev-approve',
      workflowId: 'wf-env-vars',
      transitionKey: 'approve',
      name: 'Approve Prod',
      fromStatusKey: 'pending_approval',
      toStatusKey: 'approved',
      requiredPermission: 'release:approve',
      guardRuleJson: JSON.stringify({ all: [{ inSystemRole: 'tech_leader' }, { neq: ['$operator', '$reporter'] }] }),
      actionsJson: '[]',
      displayOrder: 5,
    },
    {
      id: 'wt-ev-reject',
      workflowId: 'wf-env-vars',
      transitionKey: 'reject',
      name: 'Reject',
      fromStatusKey: 'pending_approval',
      toStatusKey: 'rejected',
      requiredPermission: 'release:approve',
      guardRuleJson: JSON.stringify({ inSystemRole: 'tech_leader' }),
      actionsJson: '[]',
      displayOrder: 6,
    },
    {
      id: 'wt-ev-deploy',
      workflowId: 'wf-env-vars',
      transitionKey: 'deploy',
      name: 'Deploy Prod',
      fromStatusKey: 'approved',
      toStatusKey: 'window_check',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 7,
    },
    {
      id: 'wt-ev-enter-deploy',
      workflowId: 'wf-env-vars',
      transitionKey: 'enter_deploy',
      name: 'Proceed to Prod Deploy',
      fromStatusKey: 'window_check',
      toStatusKey: 'deploying',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]),
      displayOrder: 7,
    },
    {
      id: 'wt-ev-mark-window-blocked',
      workflowId: 'wf-env-vars',
      transitionKey: 'mark_window_blocked',
      name: 'Block Outside Window',
      fromStatusKey: 'window_check',
      toStatusKey: 'window_blocked',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 7,
    },
    {
      id: 'wt-ev-retry-window-check',
      workflowId: 'wf-env-vars',
      transitionKey: 'retry_window_check',
      name: 'Retry Window Check',
      fromStatusKey: 'window_blocked',
      toStatusKey: 'window_check',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 7,
    },
    {
      id: 'wt-ev-force-deploy',
      workflowId: 'wf-env-vars',
      transitionKey: 'force_deploy',
      name: 'Emergency Deploy Prod',
      fromStatusKey: 'window_blocked',
      toStatusKey: 'deploying',
      requiredPermission: '*',
      guardRuleJson: JSON.stringify({ isSysAdmin: true }),
      actionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]),
      displayOrder: 7,
    },
    {
      id: 'wt-ev-complete',
      workflowId: 'wf-env-vars',
      transitionKey: 'mark_released',
      name: 'Mark Released',
      fromStatusKey: 'deploying',
      toStatusKey: 'released',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: '[]',
      displayOrder: 8,
    },
    {
      id: 'wt-ev-rollback',
      workflowId: 'wf-env-vars',
      transitionKey: 'rollback',
      name: 'Rollback',
      fromStatusKey: 'deploying,released',
      toStatusKey: 'rolled_back',
      requiredPermission: 'service:deploy',
      guardRuleJson: null,
      actionsJson: JSON.stringify([{ type: 'rollback', env: 'prod' }]),
      displayOrder: 9,
    },
    {
      id: 'wt-terminate',
      workflowId: 'wf-golden-path',
      transitionKey: 'terminate',
      name: 'Terminate',
      fromStatusKey: '*',
      toStatusKey: 'terminated',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ isReporter: true }),
      actionsJson: '[]',
      displayOrder: 99,
    },
    {
      id: 'wt-ev-terminate',
      workflowId: 'wf-env-vars',
      transitionKey: 'terminate',
      name: 'Terminate',
      fromStatusKey: '*',
      toStatusKey: 'terminated',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ isReporter: true }),
      actionsJson: '[]',
      displayOrder: 99,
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
      ccTo: 'lead@fluxa.dev, admin@fluxa.dev',
      statusKey: 'qa_review',
      reporterEmail: 'dev@fluxa.dev',
      assigneeEmail: 'qa@fluxa.dev',
      createdAt: now - 3 * 3600_000,
      updatedAt: now - 2 * 3600_000,
    },
    {
      id: 'rel-102',
      releaseKey: 'REL-102',
      systemId: 'sys-edge',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Edge Router v2.1.0 HTTP/3 rollout',
      description: 'Enables HTTP/3 coalescing after staging soak test.',
      ccTo: 'qa@fluxa.dev',
      statusKey: 'pending_approval',
      reporterEmail: 'dev@fluxa.dev',
      assigneeEmail: 'lead@fluxa.dev',
      createdAt: now - 1 * day,
      updatedAt: now - 18 * 3600_000,
    },
    {
      id: 'rel-100',
      releaseKey: 'REL-100',
      systemId: 'sys-payments',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Ledger Worker v1.3.1 retry guard',
      description: 'Adds idempotency key checks on webhook retries.',
      ccTo: '',
      statusKey: 'released',
      reporterEmail: 'dev@fluxa.dev',
      assigneeEmail: 'lead@fluxa.dev',
      createdAt: now - 2 * day,
      updatedAt: now - 2 * day + 3600_000,
    },
    {
      id: 'rel-099',
      releaseKey: 'REL-099',
      systemId: 'sys-edge',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Edge Router v2.0.5 rate limit fix',
      description: 'Fixes burst token bucket calculation.',
      ccTo: '',
      statusKey: 'released',
      reporterEmail: 'lead@fluxa.dev',
      assigneeEmail: 'admin@fluxa.dev',
      createdAt: now - 4 * day,
      updatedAt: now - 4 * day + 7200_000,
    },
    {
      id: 'rel-098',
      releaseKey: 'REL-098',
      systemId: 'sys-payments',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Checkout API v1.3.0 tax helper',
      description: 'Rolled back due to mismatch in VAT rounding.',
      ccTo: 'lead@fluxa.dev',
      statusKey: 'rolled_back',
      reporterEmail: 'dev@fluxa.dev',
      assigneeEmail: 'lead@fluxa.dev',
      createdAt: now - 6 * day,
      updatedAt: now - 6 * day + 5400_000,
    },
    {
      id: 'rel-097',
      releaseKey: 'REL-097',
      systemId: 'sys-payments',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Ledger Worker v1.2.9 metrics',
      description: 'Adds Prometheus latency histograms.',
      ccTo: '',
      statusKey: 'released',
      reporterEmail: 'dev@fluxa.dev',
      assigneeEmail: 'lead@fluxa.dev',
      createdAt: now - 11 * day,
      updatedAt: now - 11 * day + 3600_000,
    },
    {
      id: 'rel-096',
      releaseKey: 'REL-096',
      systemId: 'sys-edge',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Edge Router v2.0.4 TLS 1.3 tuning',
      description: 'Improves handshake reuse.',
      ccTo: '',
      statusKey: 'released',
      reporterEmail: 'admin@fluxa.dev',
      assigneeEmail: 'admin@fluxa.dev',
      createdAt: now - 17 * day,
      updatedAt: now - 17 * day + 3600_000,
    },
    {
      id: 'rel-095',
      releaseKey: 'REL-095',
      systemId: 'sys-payments',
      workflowId: 'wf-golden-path',
      envKey: 'prod',
      title: 'Checkout API v1.2.8 coupon validation',
      description: 'Prevents duplicate coupon stacking.',
      ccTo: '',
      statusKey: 'released',
      reporterEmail: 'dev@fluxa.dev',
      assigneeEmail: 'lead@fluxa.dev',
      createdAt: now - 23 * day,
      updatedAt: now - 23 * day + 3600_000,
    },
  ];

  const releaseItems: SeedReleaseItem[] = [
    { id: 'ri-1', releaseId: 'rel-101', serviceId: 'svc-checkout-api', targetVersion: 'v1.3.2', previousVersion: 'v1.3.1', sortOrder: 0 },
    { id: 'ri-2', releaseId: 'rel-102', serviceId: 'svc-edge-router', targetVersion: 'v2.1.0', previousVersion: 'v2.0.4', sortOrder: 0 },
    { id: 'ri-3', releaseId: 'rel-100', serviceId: 'svc-ledger-worker', targetVersion: 'v1.3.1', previousVersion: 'v1.2.9', sortOrder: 0 },
    { id: 'ri-4', releaseId: 'rel-099', serviceId: 'svc-edge-router', targetVersion: 'v2.0.5', previousVersion: 'v2.0.4', sortOrder: 0 },
    { id: 'ri-5', releaseId: 'rel-098', serviceId: 'svc-checkout-api', targetVersion: 'v1.3.0', previousVersion: 'v1.2.8', sortOrder: 0 },
    { id: 'ri-6', releaseId: 'rel-097', serviceId: 'svc-ledger-worker', targetVersion: 'v1.2.9', previousVersion: 'v1.2.8', sortOrder: 0 },
    { id: 'ri-7', releaseId: 'rel-096', serviceId: 'svc-edge-router', targetVersion: 'v2.0.4', previousVersion: 'v2.0.3', sortOrder: 0 },
    { id: 'ri-8', releaseId: 'rel-095', serviceId: 'svc-checkout-api', targetVersion: 'v1.2.8', previousVersion: 'v1.2.7', sortOrder: 0 },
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
