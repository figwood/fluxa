import { createSeedData } from '@fluxa/db';
import { DEFAULT_RELEASE_CALENDAR, type ReleaseCalendarConfig } from '@fluxa/shared';
import { encryptSecret, decryptSecret } from './crypto';
import { getD1Artifact, putD1Artifact, truncateArtifact } from './d1-store';

export interface StoredUser {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string | null;
  authSource: 'local' | 'oidc' | 'demo';
  globalRoleIds?: string[];
  createdAt: number;
}

export interface StoredPermission {
  id: string;
  name: string;
  permission: string;
  description: string;
}

export interface StoredRole {
  id: string;
  scope: 'global' | 'system';
  name: string;
  description: string;
  isBuiltin: boolean;
  permissionIds: string[];
}

export interface StoredEnvironment {
  id: string;
  key: string;
  name: string;
  sortOrder: number;
  requiresApproval: boolean;
  runtimeType: 'k8s' | 'vm';
  runtimeConfigJson: string;
}

export interface StoredSystem {
  id: string;
  code: string;
  name: string;
  description: string;
  ownerEmail: string;
  envKeys: string[];
  notifyGroupId: string;
  createdAt: number;
}

export interface StoredSystemMember {
  id: string;
  systemId: string;
  userEmail: string;
  roleId: string;
}

export interface StoredService {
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

export interface StoredServiceEnvState {
  id: string;
  serviceId: string;
  envKey: string;
  activeVersion: string;
  lastDeployedAt: number | null;
  healthStatus: 'healthy' | 'degraded' | 'unknown';
}

export interface StoredEnvVar {
  id: string;
  scope: 'system' | 'service';
  scopeId: string;
  envKey: string;
  key: string;
  valueEncrypted: string;
  isSecret: boolean;
  updatedBy: string;
  updatedAt: number;
}

export interface StoredWorkflow {
  id: string;
  name: string;
  description: string;
  startStatusKey: string;
  conflictRulesJson: string;
  createdAt: number;
}

export interface StoredWorkflowStatus {
  id: string;
  workflowId: string;
  statusKey: string;
  name: string;
  category: 'draft' | 'approval' | 'deploying' | 'done' | 'failed' | 'in_progress';
  onEnterActionsJson: string;
  posX: number;
  posY: number;
}

export interface StoredWorkflowTransition {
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

export interface StoredRelease {
  id: string;
  releaseKey: string;
  systemId: string;
  workflowId: string;
  envKey: string;
  title: string;
  description: string;
  ccTo: string;
  envChangesJson?: string;
  statusKey: string;
  reporterEmail: string;
  assigneeEmail: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface StoredReleaseItem {
  id: string;
  releaseId: string;
  serviceId: string;
  targetVersion: string;
  previousVersion: string;
  sortOrder: number;
}

export interface StoredDeploymentRun {
  id: string;
  releaseId: string;
  serviceId: string;
  envKey: string;
  version: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'rolled_back';
  snapshotR2Key: string | null;
  logR2Key: string | null;
  workflowInstanceId: string | null;
  operatorEmail: string;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface StoredAuditLog {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  actorEmail: string;
  beforeJson: string | null;
  afterJson: string | null;
  createdAt: number;
}

export interface StoredIntegration {
  id: string;
  kind: 'repo' | 'deploy' | 'notifier';
  provider: 'simulated' | 'github' | 'gitlab' | 'webhook' | 'feishu' | 'slack';
  name: string;
  configEncryptedJson: string;
  enabled: boolean;
  createdAt: number;
}

export interface StoredNotifyGroup {
  id: string;
  name: string;
  type: 'slack' | 'lark' | 'dingtalk' | 'wecom' | 'teams' | 'discord' | 'telegram' | 'webhook' | 'email' | 'pagerduty';
  target: string;
  description: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredNotification {
  id: string;
  title: string;
  body: string;
  recipients: string[];
  channel: string;
  createdAt: number;
}

export interface StoredServiceTag {
  id: string;
  serviceId: string;
  name: string;
  commitSha: string;
  url?: string;
  source: 'ci' | 'manual' | 'github';
  createdAt: number;
  createdBy?: string;
}

export interface StoredCiToken {
  id: string;
  name: string;
  tokenHash: string;
  tokenPrefix: string;
  createdAt: number;
  createdBy: string;
  lastUsedAt?: number;
}

export interface FluxaDatabaseState {
  users: StoredUser[];
  permissions: StoredPermission[];
  roles: StoredRole[];
  environments: StoredEnvironment[];
  systems: StoredSystem[];
  systemMembers: StoredSystemMember[];
  services: StoredService[];
  serviceTags: StoredServiceTag[];
  ciTokens: StoredCiToken[];
  serviceEnvStates: StoredServiceEnvState[];
  envVars: StoredEnvVar[];
  workflows: StoredWorkflow[];
  workflowStatuses: StoredWorkflowStatus[];
  workflowTransitions: StoredWorkflowTransition[];
  releases: StoredRelease[];
  releaseItems: StoredReleaseItem[];
  deploymentRuns: StoredDeploymentRun[];
  auditLogs: StoredAuditLog[];
  integrations: StoredIntegration[];
  notifyGroups: StoredNotifyGroup[];
  notifications: StoredNotification[];
  artifacts: Record<string, string>;
  releaseCounter: number;
  releaseCalendar?: ReleaseCalendarConfig;
  seeded: boolean;
  setupCompleted?: boolean;
}

// 32-byte base64 key used only when ENCRYPTION_KEY env is unset in local dev / tests
export const DEFAULT_DEV_ENCRYPTION_KEY = 'Zmx1eGEtZGV2LWVuY3J5cHRpb24ta2V5LTMydi0xMjM=';
export const DEFAULT_DEV_JWT_SECRET = 'fluxa-dev-jwt-secret-change-in-production';

export function createEmptyState(): FluxaDatabaseState {
  return {
    users: [],
    permissions: [],
    roles: [],
    environments: [],
    systems: [],
    systemMembers: [],
    services: [],
    serviceTags: [],
    ciTokens: [],
    serviceEnvStates: [],
    envVars: [],
    workflows: [],
    workflowStatuses: [],
    workflowTransitions: [],
    releases: [],
    releaseItems: [],
    deploymentRuns: [],
    auditLogs: [],
    integrations: [],
    notifyGroups: [],
    notifications: [],
    artifacts: {},
    releaseCounter: 102,
    releaseCalendar: { ...DEFAULT_RELEASE_CALENDAR, allowedWeekdays: [...DEFAULT_RELEASE_CALENDAR.allowedWeekdays], overrides: {} },
    seeded: false,
    setupCompleted: true,
  };
}

export type PersistenceHook = {
  load(): Promise<FluxaDatabaseState | null>;
  save(state: FluxaDatabaseState): Promise<void>;
};

export interface FluxaStore {
  state: FluxaDatabaseState;
  encryptionKey: string;
  ensureSeeded(): Promise<void>;
  persist(): Promise<void>;
  putArtifact(key: string, value: string): Promise<void>;
  getArtifact(key: string): Promise<string | null>;
  recordAudit(entry: Omit<StoredAuditLog, 'id' | 'createdAt'>): void;
  encryptValue(value: string): Promise<string>;
  decryptValue(payload: string): Promise<string>;
  getUserPermissions(email: string, systemId?: string): { isSysAdmin: boolean; permissions: string[]; globalRoles: string[]; systemRoles: string[]; isSystemMember: boolean };
}

export async function createFluxaStore(options?: {
  encryptionKey?: string;
  persistence?: PersistenceHook;
  db?: D1Database;
  r2?: R2Bucket;
  demoMode?: boolean;
}): Promise<FluxaStore> {
  const demoMode = options?.demoMode !== false;
  const encryptionKey = options?.encryptionKey || DEFAULT_DEV_ENCRYPTION_KEY;
  const loaded = options?.persistence ? await options.persistence.load() : null;
  const state = loaded ?? createEmptyState();

  const store: FluxaStore = {
    state,
    encryptionKey,
    async ensureSeeded() {
      if (state.seeded) return;
      const seed = createSeedData();
      state.permissions = seed.permissions;
      state.roles = seed.roles;
      state.workflows = seed.workflows;
      state.workflowStatuses = seed.workflowStatuses;
      state.workflowTransitions = seed.workflowTransitions;

      if (!demoMode) {
        // Non-demo mode: clean database with only core RBAC roles/permissions and built-in workflow templates
        state.users = [];
        state.environments = [];
        state.systems = [];
        state.systemMembers = [];
        state.services = [];
        state.serviceEnvStates = [];
        state.envVars = [];
        state.releases = [];
        state.releaseItems = [];
        state.integrations = [];
        state.notifyGroups = [];
        state.releaseCounter = 100;
        state.setupCompleted = false;
        state.seeded = true;
        await store.persist();
        return;
      }

      state.users = seed.users.map((u) => ({ ...u, passwordHash: null }));
      state.environments = seed.environments;
      state.systems = seed.systems;
      state.systemMembers = seed.systemMembers;
      state.services = seed.services;
      state.serviceEnvStates = seed.serviceEnvStates;
      state.envVars = [];
      for (const ev of seed.envVars) {
        const valueEncrypted = await encryptSecret(ev.value, encryptionKey);
        state.envVars.push({
          id: ev.id,
          scope: ev.scope,
          scopeId: ev.scopeId,
          envKey: ev.envKey,
          key: ev.key,
          valueEncrypted,
          isSecret: ev.isSecret,
          updatedBy: ev.updatedBy,
          updatedAt: ev.updatedAt,
        });
      }
      state.releases = seed.releases;
      state.releaseItems = seed.releaseItems;
      state.integrations = [];
      for (const item of seed.integrations) {
        state.integrations.push({
          id: item.id,
          kind: item.kind,
          provider: item.provider,
          name: item.name,
          configEncryptedJson: await encryptSecret(item.configJson, encryptionKey),
          enabled: item.enabled,
          createdAt: item.createdAt,
        });
      }
      state.auditLogs.push({
        id: 'audit-seed-1',
        entityType: 'system',
        entityId: 'sys-payments',
        action: 'platform:seeded',
        actorEmail: 'admin@fluxa.dev',
        beforeJson: null,
        afterJson: JSON.stringify({ systems: seed.systems.length, services: seed.services.length, releases: seed.releases.length }),
        createdAt: Date.now(),
      });
      state.setupCompleted = true;
      state.seeded = true;
      await store.persist();
    },
    async persist() {
      if (options?.persistence) {
        await options.persistence.save(state);
      }
    },
    async putArtifact(key: string, value: string) {
      if (options?.r2) {
        await options.r2.put(key, value);
        return;
      }
      if (options?.db) {
        await putD1Artifact(options.db, key, value);
        return;
      }
      state.artifacts[key] = truncateArtifact(value);
      await store.persist();
    },
    async getArtifact(key: string) {
      if (options?.r2) {
        const obj = await options.r2.get(key);
        return obj ? obj.text() : null;
      }
      if (options?.db) {
        return getD1Artifact(options.db, key);
      }
      return state.artifacts[key] ?? null;
    },
    recordAudit(entry) {
      state.auditLogs.unshift({
        id: crypto.randomUUID(),
        ...entry,
        createdAt: Date.now(),
      });
      if (state.auditLogs.length > 500) {
        state.auditLogs.length = 500;
      }
    },
    encryptValue(value: string) {
      return encryptSecret(value, encryptionKey);
    },
    decryptValue(payload: string) {
      return decryptSecret(payload, encryptionKey);
    },
    getUserPermissions(email: string, systemId?: string) {
      const normalized = email.toLowerCase();
      const globalRoles: string[] = [];
      const systemRoles: string[] = [];
      const permSet = new Set<string>();

      const permById = new Map(state.permissions.map((p) => [p.id, p.permission]));
      const roleById = new Map(state.roles.map((r) => [r.id, r]));

      const user = state.users.find((u) => u.email.toLowerCase() === normalized);
      if (user?.globalRoleIds?.length) {
        for (const rid of user.globalRoleIds) {
          const role = roleById.get(rid);
          if (!role) continue;
          if (!globalRoles.includes(role.name)) globalRoles.push(role.name);
          for (const pid of role.permissionIds) {
            const p = permById.get(pid);
            if (p) permSet.add(p);
          }
        }
      }

      let isSystemMember = false;
      for (const member of state.systemMembers) {
        if (member.userEmail.toLowerCase() !== normalized) continue;
        if (systemId && member.systemId !== systemId) continue;
        isSystemMember = true;
        const role = roleById.get(member.roleId);
        if (!role) continue;
        if (role.scope === 'global') {
          if (!globalRoles.includes(role.name)) globalRoles.push(role.name);
        } else {
          if (!systemRoles.includes(role.name)) systemRoles.push(role.name);
        }
        for (const pid of role.permissionIds) {
          const p = permById.get(pid);
          if (p) permSet.add(p);
        }
      }

      const isSysAdmin =
        (demoMode && normalized === 'admin@fluxa.dev') ||
        globalRoles.includes('admin') ||
        globalRoles.includes('sys_admin') ||
        permSet.has('*');

      if (isSysAdmin) {
        if (!globalRoles.includes('sys_admin')) globalRoles.push('sys_admin');
        permSet.add('*');
      }

      return {
        isSysAdmin,
        permissions: Array.from(permSet),
        globalRoles,
        systemRoles,
        isSystemMember: isSysAdmin || isSystemMember,
      };
    },
  };

  await store.ensureSeeded();
  return store;
}
