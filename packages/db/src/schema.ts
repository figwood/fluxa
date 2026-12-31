import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// ---------------------------------------------------------------------------
// Identity & Scoped RBAC
// ---------------------------------------------------------------------------

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash'),
  authSource: text('auth_source').notNull().default('local'), // local | oidc | demo
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

export const roles = sqliteTable('roles', {
  id: text('id').primaryKey(),
  scope: text('scope').notNull(), // global | system
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  isBuiltin: integer('is_builtin', { mode: 'boolean' }).notNull().default(false),
});

export const permissions = sqliteTable('permissions', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  permission: text('permission').notNull(), // e.g. "*", "system:*", "release:approve"
  description: text('description').notNull().default(''),
});

export const rolePermissions = sqliteTable(
  'role_permissions',
  {
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: text('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (table) => [uniqueIndex('uk_role_permission').on(table.roleId, table.permissionId)],
);

// ---------------------------------------------------------------------------
// Service Catalog: System -> Service -> Environment
// ---------------------------------------------------------------------------

export const systems = sqliteTable('systems', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  ownerEmail: text('owner_email').notNull(),
  envKeysJson: text('env_keys_json').notNull().default('[]'),
  notifyGroupId: text('notify_group_id').notNull().default(''),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

export const systemMembers = sqliteTable(
  'system_members',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id')
      .notNull()
      .references(() => systems.id, { onDelete: 'cascade' }),
    userEmail: text('user_email').notNull(),
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id),
  },
  (table) => [uniqueIndex('uk_system_member').on(table.systemId, table.userEmail, table.roleId)],
);

export const environments = sqliteTable('environments', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(), // dev | staging | prod | canary
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  requiresApproval: integer('requires_approval', { mode: 'boolean' }).notNull().default(false),
  runtimeType: text('runtime_type').notNull().default('k8s'), // k8s | vm
  runtimeConfigJson: text('runtime_config_json').notNull().default('{}'),
});

export const services = sqliteTable(
  'services',
  {
    id: text('id').primaryKey(),
    systemId: text('system_id')
      .notNull()
      .references(() => systems.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    repoProvider: text('repo_provider').notNull().default('simulated'),
    repoRef: text('repo_ref').notNull().default(''),
    deployProvider: text('deploy_provider').notNull().default('simulated'),
    deployConfigJson: text('deploy_config_json').notNull().default('{}'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [uniqueIndex('uk_system_service_slug').on(table.systemId, table.slug)],
);

export const serviceEnvState = sqliteTable(
  'service_env_state',
  {
    id: text('id').primaryKey(),
    serviceId: text('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    envKey: text('env_key').notNull(),
    activeVersion: text('active_version').notNull().default(''),
    lastDeployedAt: integer('last_deployed_at', { mode: 'timestamp_ms' }),
    healthStatus: text('health_status').notNull().default('unknown'), // healthy | degraded | unknown
  },
  (table) => [uniqueIndex('uk_service_env').on(table.serviceId, table.envKey)],
);

// ---------------------------------------------------------------------------
// Layered Environment Config (Metadata in D1, Immutable Snapshots in R2)
// ---------------------------------------------------------------------------

export const envVars = sqliteTable(
  'env_vars',
  {
    id: text('id').primaryKey(),
    scope: text('scope').notNull(), // system | service
    scopeId: text('scope_id').notNull(),
    envKey: text('env_key').notNull(),
    key: text('key').notNull(),
    valueEncrypted: text('value_encrypted').notNull(),
    isSecret: integer('is_secret', { mode: 'boolean' }).notNull().default(false),
    updatedBy: text('updated_by').notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [uniqueIndex('uk_env_var').on(table.scope, table.scopeId, table.envKey, table.key)],
);

// ---------------------------------------------------------------------------
// Configurable Release Workflows (JSON Rule & Action DSL)
// ---------------------------------------------------------------------------

export const workflows = sqliteTable('workflows', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  startStatusKey: text('start_status_key').notNull(),
  conflictRulesJson: text('conflict_rules_json').notNull().default('{}'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

export const workflowStatuses = sqliteTable(
  'workflow_statuses',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    statusKey: text('status_key').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull().default('in_progress'), // draft | approval | deploying | done | failed
    onEnterActionsJson: text('on_enter_actions_json').notNull().default('[]'),
    posX: integer('pos_x').notNull().default(0),
    posY: integer('pos_y').notNull().default(0),
  },
  (table) => [uniqueIndex('uk_workflow_status').on(table.workflowId, table.statusKey)],
);

export const workflowTransitions = sqliteTable(
  'workflow_transitions',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    transitionKey: text('transition_key').notNull(),
    name: text('name').notNull(),
    fromStatusKey: text('from_status_key').notNull(), // comma-separated or "*"
    toStatusKey: text('to_status_key').notNull(),
    requiredPermission: text('required_permission').notNull().default('*'),
    guardRuleJson: text('guard_rule_json'),
    actionsJson: text('actions_json').notNull().default('[]'),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (table) => [uniqueIndex('uk_workflow_transition').on(table.workflowId, table.transitionKey)],
);

// ---------------------------------------------------------------------------
// Release Requests, Deployments & Audit Trail
// ---------------------------------------------------------------------------

export const releases = sqliteTable('releases', {
  id: text('id').primaryKey(),
  releaseKey: text('release_key').notNull().unique(), // e.g. REL-101
  systemId: text('system_id')
    .notNull()
    .references(() => systems.id),
  workflowId: text('workflow_id')
    .notNull()
    .references(() => workflows.id),
  envKey: text('env_key').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  ccTo: text('cc_to').notNull().default(''),
  statusKey: text('status_key').notNull(),
  reporterEmail: text('reporter_email').notNull(),
  assigneeEmail: text('assignee_email'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

export const releaseItems = sqliteTable('release_items', {
  id: text('id').primaryKey(),
  releaseId: text('release_id')
    .notNull()
    .references(() => releases.id, { onDelete: 'cascade' }),
  serviceId: text('service_id')
    .notNull()
    .references(() => services.id),
  targetVersion: text('target_version').notNull(),
  previousVersion: text('previous_version').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const deploymentRuns = sqliteTable('deployment_runs', {
  id: text('id').primaryKey(),
  releaseId: text('release_id')
    .notNull()
    .references(() => releases.id, { onDelete: 'cascade' }),
  serviceId: text('service_id')
    .notNull()
    .references(() => services.id),
  envKey: text('env_key').notNull(),
  version: text('version').notNull(),
  status: text('status').notNull(), // queued | running | succeeded | failed | rolled_back
  snapshotR2Key: text('snapshot_r2_key'), // Immutable JSON config snapshot stored in R2
  logR2Key: text('log_r2_key'),
  workflowInstanceId: text('workflow_instance_id'),
  operatorEmail: text('operator_email').notNull(),
  startedAt: integer('started_at', { mode: 'timestamp_ms' }),
  finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
});

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  entityType: text('entity_type').notNull(), // release | service | env_var | workflow
  entityId: text('entity_id').notNull(),
  action: text('action').notNull(), // e.g. transition:approve, config:update, deploy:rollback
  actorEmail: text('actor_email').notNull(),
  beforeJson: text('before_json'),
  afterJson: text('after_json'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

// ---------------------------------------------------------------------------
// Pluggable Integrations (typed JSON config, no magic ext_field columns)
// ---------------------------------------------------------------------------

export const integrations = sqliteTable('integrations', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(), // repo | deploy | notifier
  provider: text('provider').notNull(), // simulated | github | gitlab | webhook | feishu | slack
  name: text('name').notNull(),
  configEncryptedJson: text('config_encrypted_json').notNull().default('{}'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

// ---------------------------------------------------------------------------
// Artifacts (Config Snapshots & Deployment Logs — stored in D1 by default)
// ---------------------------------------------------------------------------

export const artifacts = sqliteTable('artifacts', {
  key: text('key').primaryKey(),
  content: text('content').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});
