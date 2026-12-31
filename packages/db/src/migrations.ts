/**
 * Idempotent SQLite / Cloudflare D1 DDL matching `packages/db/src/schema.ts`.
 */
export const INIT_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT,
  auth_source TEXT NOT NULL DEFAULT 'local',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_builtin INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  permission TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  UNIQUE(role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS systems (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL,
  env_keys_json TEXT NOT NULL DEFAULT '[]',
  notify_group_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS system_members (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
  user_email TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id),
  UNIQUE(system_id, user_email, role_id)
);

CREATE TABLE IF NOT EXISTS environments (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  runtime_type TEXT NOT NULL DEFAULT 'k8s',
  runtime_config_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  repo_provider TEXT NOT NULL DEFAULT 'simulated',
  repo_ref TEXT NOT NULL DEFAULT '',
  deploy_provider TEXT NOT NULL DEFAULT 'simulated',
  deploy_config_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  UNIQUE(system_id, slug)
);

CREATE TABLE IF NOT EXISTS service_env_state (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  env_key TEXT NOT NULL,
  active_version TEXT NOT NULL DEFAULT '',
  last_deployed_at INTEGER,
  health_status TEXT NOT NULL DEFAULT 'unknown',
  UNIQUE(service_id, env_key)
);

CREATE TABLE IF NOT EXISTS env_vars (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  env_key TEXT NOT NULL,
  key TEXT NOT NULL,
  value_encrypted TEXT NOT NULL,
  is_secret INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(scope, scope_id, env_key, key)
);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start_status_key TEXT NOT NULL,
  conflict_rules_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_statuses (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  status_key TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'in_progress',
  on_enter_actions_json TEXT NOT NULL DEFAULT '[]',
  pos_x INTEGER NOT NULL DEFAULT 0,
  pos_y INTEGER NOT NULL DEFAULT 0,
  UNIQUE(workflow_id, status_key)
);

CREATE TABLE IF NOT EXISTS workflow_transitions (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  transition_key TEXT NOT NULL,
  name TEXT NOT NULL,
  from_status_key TEXT NOT NULL,
  to_status_key TEXT NOT NULL,
  required_permission TEXT NOT NULL DEFAULT '*',
  guard_rule_json TEXT,
  actions_json TEXT NOT NULL DEFAULT '[]',
  display_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE(workflow_id, transition_key)
);

CREATE TABLE IF NOT EXISTS releases (
  id TEXT PRIMARY KEY,
  release_key TEXT NOT NULL UNIQUE,
  system_id TEXT NOT NULL REFERENCES systems(id),
  workflow_id TEXT NOT NULL REFERENCES workflows(id),
  env_key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cc_to TEXT NOT NULL DEFAULT '',
  status_key TEXT NOT NULL,
  reporter_email TEXT NOT NULL,
  assignee_email TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS release_items (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES services(id),
  target_version TEXT NOT NULL,
  previous_version TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS deployment_runs (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES services(id),
  env_key TEXT NOT NULL,
  version TEXT NOT NULL,
  status TEXT NOT NULL,
  snapshot_r2_key TEXT,
  log_r2_key TEXT,
  workflow_instance_id TEXT,
  operator_email TEXT NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  config_encrypted_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS artifacts (
  key TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`;
