import { Hono } from 'hono';
import {
  addSystemMemberSchema,
  checkPermission,
  createEnvironmentSchema,
  createIntegrationSchema,
  createNotifyGroupSchema,
  createReleaseSchema,
  createRoleSchema,
  createServiceSchema,
  createSystemSchema,
  createWorkflowSchema,
  createWorkflowStatusSchema,
  createWorkflowTransitionSchema,
  evaluateCondition,
  evaluateConflictChecks,
  evaluateReleaseWindow,
  isValidTimeZone,
  loginSchema,
  mergeEnvVars,
  normalizeConflictConfig,
  normalizeReleaseCalendarConfig,
  redactEnvVars,
  registerSchema,
  setReleaseCalendarOverrideSchema,
  transitionReleaseSchema,
  updateEnvironmentSchema,
  updateIntegrationSchema,
  updateNotifyGroupSchema,
  updateReleaseCalendarSchema,
  updateReleaseSchema,
  updateRoleSchema,
  updateServiceSchema,
  updateSystemSchema,
  upsertEnvVarSchema,
  type ConflictCheckConfig,
  type EnvChangeInput,
  type ReleaseCalendarConfig,
  type RuleAction,
  type RuleCondition,
  type RuleContext,
} from '@fluxa/shared';
import { createSeedData } from '@fluxa/db';
import {
  ConsoleNotifierProvider,
  GitHubRepoProvider,
  SimulatedDeployProvider,
  SimulatedRepoProvider,
  WebhookDeployProvider,
  WebhookNotifierProvider,
} from '@fluxa/providers';
import { hashPassword, signJwt, verifyJwt, verifyPassword } from './auth';
import {
  DEFAULT_DEV_ENCRYPTION_KEY,
  DEFAULT_DEV_JWT_SECRET,
  createFluxaStore,
  type FluxaDatabaseState,
  type FluxaStore,
  type PersistenceHook,
} from './store';
import { loadD1AppState, loadD1AppStateVersion, saveD1AppState } from './d1-store';
import type { FluxaEnv } from './types';

export interface CreateAppOptions {
  persistence?: PersistenceHook;
  encryptionKey?: string;
  jwtSecret?: string;
  r2?: R2Bucket;
  demoMode?: boolean;
}

interface Actor {
  id: string;
  email: string;
  displayName: string;
}

type AppVariables = {
  store: FluxaStore;
  actor: Actor | null;
  jwtSecret: string;
};

const isTestRuntime = typeof process !== 'undefined' && Boolean(process.env?.VITEST);
const simRepo = new SimulatedRepoProvider();
const simDeploy = new SimulatedDeployProvider({ delayMs: isTestRuntime ? 40 : 1200 });
const consoleNotifier = new ConsoleNotifierProvider();

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function createApp(options?: CreateAppOptions) {
  const app = new Hono<{ Bindings: FluxaEnv; Variables: AppVariables }>();
  let storePromise: Promise<FluxaStore> | null = null;
  let lastD1Version: number | null = null;

  const isDemoMode = (env?: FluxaEnv) => {
    if (options?.demoMode !== undefined) return options.demoMode;
    const raw = (env?.DEMO ?? (typeof process !== 'undefined' ? process.env?.DEMO : undefined) ?? '').trim().toLowerCase();
    if (!raw) return true;
    return raw !== '0' && raw !== 'false';
  };

  const getStore = async (env?: FluxaEnv) => {
    const demoMode = isDemoMode(env);
    const db = env?.DB;
    if (!storePromise) {
      const persistence: PersistenceHook | undefined = options?.persistence
        ? options.persistence
        : db
          ? {
              async load() {
                const loaded = await loadD1AppState<FluxaDatabaseState>(db);
                if (!loaded) return null;
                lastD1Version = loaded.updatedAt;
                return loaded.state;
              },
              async save(state) {
                lastD1Version = await saveD1AppState(db, state);
              },
            }
          : undefined;

      storePromise = createFluxaStore({
        persistence,
        encryptionKey: options?.encryptionKey ?? env?.ENCRYPTION_KEY ?? DEFAULT_DEV_ENCRYPTION_KEY,
        db,
        r2: options?.r2 ?? env?.ARTIFACTS,
        demoMode,
      });
    }

    const store = await storePromise;

    // Cross-isolate sync on Cloudflare Workers when backed by D1
    if (!options?.persistence && db) {
      const remoteVersion = await loadD1AppStateVersion(db);
      if (remoteVersion !== null && remoteVersion !== lastD1Version) {
        const fresh = await loadD1AppState<FluxaDatabaseState>(db);
        if (fresh) {
          Object.assign(store.state, fresh.state);
          lastD1Version = fresh.updatedAt;
        }
      }
    }

    // Ensure notifyGroups array exists and seed default groups only in demo mode
    if (!Array.isArray(store.state.notifyGroups)) {
      store.state.notifyGroups = [];
    }
    if (demoMode && store.state.notifyGroups.length === 0) {
      const nowTs = Date.now();
      store.state.notifyGroups.push(
        {
          id: 'S07PAYMENTS',
          name: 'Payments Releases',
          type: 'slack',
          target: '#payments-releases (S07PAYMENTS)',
          description: 'Payments platform release and rollback notifications',
          enabled: true,
          createdAt: nowTs,
          updatedAt: nowTs,
        },
        {
          id: 'S07EDGEGW',
          name: 'Edge Gateway Alerts',
          type: 'slack',
          target: '#edge-gateway (S07EDGEGW)',
          description: 'Edge gateway deployment alerts',
          enabled: true,
          createdAt: nowTs,
          updatedAt: nowTs,
        },
      );
      await store.persist();
    }

    // Ensure new built-in wf-env-vars workflow (with conflict_check & conflict) exists even on previously seeded D1 app_state
    const hasEnvVarsWf = store.state.workflows.some((w) => w.id === 'wf-env-vars');
    const hasEnvVarsConflictCheck = store.state.workflowStatuses.some(
      (s) => s.workflowId === 'wf-env-vars' && s.statusKey === 'conflict_check',
    );
    if (!hasEnvVarsWf || !hasEnvVarsConflictCheck) {
      const seed = createSeedData();
      const seedWf = seed.workflows.find((w) => w.id === 'wf-env-vars');
      if (seedWf) {
        const existingWf = store.state.workflows.find((w) => w.id === 'wf-env-vars');
        if (existingWf) {
          existingWf.conflictRulesJson = seedWf.conflictRulesJson;
        } else {
          store.state.workflows.push(seedWf);
        }
        store.state.workflowStatuses = [
          ...store.state.workflowStatuses.filter((s) => s.workflowId !== 'wf-env-vars'),
          ...seed.workflowStatuses.filter((s) => s.workflowId === 'wf-env-vars'),
        ];
        store.state.workflowTransitions = [
          ...store.state.workflowTransitions.filter((t) => t.workflowId !== 'wf-env-vars'),
          ...seed.workflowTransitions.filter((t) => t.workflowId === 'wf-env-vars'),
        ];
        await store.persist();
      }
    }

    // Ensure every workflow has the 'terminated' status, wildcard 'terminate' transition for reporter, and 'terminated' in terminalStatuses
    let workflowUpdated = false;
    for (const wf of store.state.workflows) {
      if (!store.state.workflowStatuses.some((s) => s.workflowId === wf.id && s.statusKey === 'terminated')) {
        store.state.workflowStatuses.push({
          id: `ws-${wf.id}-terminated`,
          workflowId: wf.id,
          statusKey: 'terminated',
          name: 'Terminated',
          category: 'failed',
          onEnterActionsJson: '[]',
          posX: 330,
          posY: 0,
        });
        workflowUpdated = true;
      }
      if (!store.state.workflowStatuses.some((s) => s.workflowId === wf.id && s.statusKey === 'failed')) {
        store.state.workflowStatuses.push({
          id: `ws-${wf.id}-failed`,
          workflowId: wf.id,
          statusKey: 'failed',
          name: 'Deploy Failed',
          category: 'failed',
          onEnterActionsJson: '[]',
          posX: 330,
          posY: 256,
        });
        workflowUpdated = true;
      }
      if (!store.state.workflowTransitions.some((t) => t.workflowId === wf.id && t.transitionKey === 'terminate')) {
        store.state.workflowTransitions.push({
          id: `wt-${wf.id}-terminate`,
          workflowId: wf.id,
          transitionKey: 'terminate',
          name: 'Terminate',
          fromStatusKey: '*',
          toStatusKey: 'terminated',
          requiredPermission: 'release:create',
          guardRuleJson: JSON.stringify({ isReporter: true }),
          actionsJson: '[]',
          displayOrder: 99,
        });
        workflowUpdated = true;
      }
      if (
        store.state.workflowStatuses.some((s) => s.workflowId === wf.id && s.statusKey === 'staging_deploying') &&
        !store.state.workflowTransitions.some((t) => t.workflowId === wf.id && t.transitionKey === 'retry_staging')
      ) {
        store.state.workflowTransitions.push({
          id: `wt-${wf.id}-retry-staging`,
          workflowId: wf.id,
          transitionKey: 'retry_staging',
          name: 'Retry Staging Deploy',
          fromStatusKey: 'qa_review,failed',
          toStatusKey: 'staging_deploying',
          requiredPermission: 'service:deploy',
          guardRuleJson: null,
          actionsJson: JSON.stringify([{ type: 'deploy', env: 'staging' }]),
          displayOrder: 11,
        });
        workflowUpdated = true;
      }
      const cfg = normalizeConflictConfig(safeJsonParse<Partial<ConflictCheckConfig>>(wf.conflictRulesJson, {}));
      if (!cfg.terminalStatuses.includes('terminated')) {
        cfg.terminalStatuses = [...cfg.terminalStatuses, 'terminated'];
        wf.conflictRulesJson = JSON.stringify(cfg);
        workflowUpdated = true;
      }
      if (!cfg.terminalStatuses.includes('failed')) {
        cfg.terminalStatuses = [...cfg.terminalStatuses, 'failed'];
        wf.conflictRulesJson = JSON.stringify(cfg);
        workflowUpdated = true;
      }
      const hasApproved = store.state.workflowStatuses.some((s) => s.workflowId === wf.id && s.statusKey === 'approved');
      const hasDeploying = store.state.workflowStatuses.some((s) => s.workflowId === wf.id && s.statusKey === 'deploying');
      if (hasApproved && hasDeploying) {
        if (!store.state.workflowStatuses.some((s) => s.workflowId === wf.id && s.statusKey === 'window_check')) {
          store.state.workflowStatuses.push({
            id: `ws-${wf.id}-window-check`,
            workflowId: wf.id,
            statusKey: 'window_check',
            name: 'Release Window Check',
            category: 'in_progress',
            onEnterActionsJson: '[]',
            posX: 60,
            posY: 768,
          });
          workflowUpdated = true;
        }
        if (!store.state.workflowStatuses.some((s) => s.workflowId === wf.id && s.statusKey === 'window_blocked')) {
          store.state.workflowStatuses.push({
            id: `ws-${wf.id}-window-blocked`,
            workflowId: wf.id,
            statusKey: 'window_blocked',
            name: 'Outside Release Window',
            category: 'failed',
            onEnterActionsJson: '[]',
            posX: 330,
            posY: 768,
          });
          workflowUpdated = true;
        }
        const deployEdge = store.state.workflowTransitions.find(
          (t) => t.workflowId === wf.id && t.transitionKey === 'deploy',
        );
        if (deployEdge && deployEdge.toStatusKey === 'deploying') {
          deployEdge.toStatusKey = 'window_check';
          deployEdge.actionsJson = '[]';
          workflowUpdated = true;
        }
        const deployOrder = deployEdge?.displayOrder ?? 8;
        if (!store.state.workflowTransitions.some((t) => t.workflowId === wf.id && t.transitionKey === 'enter_deploy')) {
          store.state.workflowTransitions.push({
            id: `wt-${wf.id}-enter-deploy`,
            workflowId: wf.id,
            transitionKey: 'enter_deploy',
            name: 'Proceed to Prod Deploy',
            fromStatusKey: 'window_check',
            toStatusKey: 'deploying',
            requiredPermission: 'service:deploy',
            guardRuleJson: null,
            actionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]),
            displayOrder: deployOrder,
          });
          workflowUpdated = true;
        }
        if (!store.state.workflowTransitions.some((t) => t.workflowId === wf.id && t.transitionKey === 'mark_window_blocked')) {
          store.state.workflowTransitions.push({
            id: `wt-${wf.id}-mark-window-blocked`,
            workflowId: wf.id,
            transitionKey: 'mark_window_blocked',
            name: 'Block Outside Window',
            fromStatusKey: 'window_check',
            toStatusKey: 'window_blocked',
            requiredPermission: 'service:deploy',
            guardRuleJson: null,
            actionsJson: '[]',
            displayOrder: deployOrder,
          });
          workflowUpdated = true;
        }
        if (!store.state.workflowTransitions.some((t) => t.workflowId === wf.id && t.transitionKey === 'retry_window_check')) {
          store.state.workflowTransitions.push({
            id: `wt-${wf.id}-retry-window-check`,
            workflowId: wf.id,
            transitionKey: 'retry_window_check',
            name: 'Retry Window Check',
            fromStatusKey: 'window_blocked',
            toStatusKey: 'window_check',
            requiredPermission: 'service:deploy',
            guardRuleJson: null,
            actionsJson: '[]',
            displayOrder: deployOrder,
          });
          workflowUpdated = true;
        }
        if (!store.state.workflowTransitions.some((t) => t.workflowId === wf.id && t.transitionKey === 'force_deploy')) {
          store.state.workflowTransitions.push({
            id: `wt-${wf.id}-force-deploy`,
            workflowId: wf.id,
            transitionKey: 'force_deploy',
            name: 'Emergency Deploy Prod',
            fromStatusKey: 'window_blocked',
            toStatusKey: 'deploying',
            requiredPermission: '*',
            guardRuleJson: JSON.stringify({ isSysAdmin: true }),
            actionsJson: JSON.stringify([{ type: 'deploy', env: 'prod' }]),
            displayOrder: deployOrder,
          });
          workflowUpdated = true;
        }
      }
    }
    if (!store.state.releaseCalendar) {
      store.state.releaseCalendar = normalizeReleaseCalendarConfig(null);
      workflowUpdated = true;
    }
    if (workflowUpdated) {
      await store.persist();
    }

    return store;
  };

  // Structured JSON logging & store/auth hydration
  app.use('*', async (c, next) => {
    const start = Date.now();
    const store = await getStore(c.env);
    const jwtSecret = options?.jwtSecret ?? c.env?.JWT_SECRET ?? DEFAULT_DEV_JWT_SECRET;
    c.set('store', store);
    c.set('jwtSecret', jwtSecret);

    const authHeader = c.req.header('authorization') ?? '';
    let actor: Actor | null = null;
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      const payload = await verifyJwt(token, jwtSecret);
      if (payload) {
        actor = { id: payload.sub, email: payload.email, displayName: payload.displayName };
      }
    }
    c.set('actor', actor);

    await next();
    console.log(
      JSON.stringify({
        service: 'fluxa-api',
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        durationMs: Date.now() - start,
      }),
    );
  });

  // Helper to resolve effective env vars for a service + environment
  async function resolveServiceEnv(store: FluxaStore, serviceId: string, envKey: string) {
    const service = store.state.services.find((s) => s.id === serviceId);
    if (!service) return [];
    const entries = [];
    for (const ev of store.state.envVars) {
      if (ev.envKey !== envKey) continue;
      const matchesSystem = ev.scope === 'system' && ev.scopeId === service.systemId;
      const matchesService = ev.scope === 'service' && ev.scopeId === service.id;
      if (!matchesSystem && !matchesService) continue;
      const value = await store.decryptValue(ev.valueEncrypted);
      entries.push({
        scope: ev.scope,
        envKey: ev.envKey,
        key: ev.key,
        value,
        isSecret: ev.isSecret,
      });
    }
    return mergeEnvVars(entries, envKey);
  }

  // Execute deployment for a single release item
  async function executeItemDeploy(
    store: FluxaStore,
    releaseId: string,
    serviceId: string,
    envKey: string,
    version: string,
    operatorEmail: string,
    isRollback = false,
  ) {
    const service = store.state.services.find((s) => s.id === serviceId);
    if (!service) throw new Error(`Service not found: ${serviceId}`);

    const resolvedVars = await resolveServiceEnv(store, serviceId, envKey);
    const envRecord: Record<string, string> = {};
    for (const v of resolvedVars) {
      envRecord[v.key] = v.value;
    }

    const deploymentId = crypto.randomUUID();
    const snapshotKey = `snapshots/${service.slug}/${envKey}/${deploymentId}.json`;
    const logKey = `logs/${service.slug}/${envKey}/${deploymentId}.log`;

    // Store immutable redacted snapshot in R2 / artifacts store
    await store.putArtifact(
      snapshotKey,
      JSON.stringify(
        {
          deploymentId,
          releaseId,
          serviceSlug: service.slug,
          envKey,
          version,
          isRollback,
          capturedAt: new Date().toISOString(),
          envVars: redactEnvVars(resolvedVars),
        },
        null,
        2,
      ),
    );

    const deployConfig = safeJsonParse<{ deployUrl?: string; rollbackUrl?: string; healthUrl?: string; authHeader?: string }>(
      service.deployConfigJson,
      {},
    );
    const provider =
      service.deployProvider === 'webhook' && deployConfig.deployUrl
        ? new WebhookDeployProvider({
            deployUrl: deployConfig.deployUrl,
            rollbackUrl: deployConfig.rollbackUrl,
            healthUrl: deployConfig.healthUrl,
            authHeader: deployConfig.authHeader,
          })
        : simDeploy;

    const startedAt = Date.now();
    const result = isRollback
      ? await provider.rollback({
          deploymentId,
          serviceSlug: service.slug,
          envKey,
          version,
          targetVersion: version,
          envVars: envRecord,
        })
      : await provider.deploy({
          deploymentId,
          serviceSlug: service.slug,
          envKey,
          version,
          envVars: envRecord,
        });
    const finishedAt = Date.now();

    await store.putArtifact(logKey, result.logs.join('\n'));

    const run = {
      id: deploymentId,
      releaseId,
      serviceId,
      envKey,
      version,
      status: (isRollback ? (result.status === 'succeeded' ? 'rolled_back' : 'failed') : result.status) as
        | 'succeeded'
        | 'failed'
        | 'rolled_back',
      snapshotR2Key: snapshotKey,
      logR2Key: logKey,
      workflowInstanceId: `wf-inst-${deploymentId.slice(0, 8)}`,
      operatorEmail,
      startedAt,
      finishedAt,
    };
    store.state.deploymentRuns.unshift(run);

    // Update active version on success
    if (result.status === 'succeeded') {
      const existing = store.state.serviceEnvStates.find((st) => st.serviceId === serviceId && st.envKey === envKey);
      if (existing) {
        existing.activeVersion = version;
        existing.lastDeployedAt = finishedAt;
        existing.healthStatus = 'healthy';
      } else {
        store.state.serviceEnvStates.push({
          id: crypto.randomUUID(),
          serviceId,
          envKey,
          activeVersion: version,
          lastDeployedAt: finishedAt,
          healthStatus: 'healthy',
        });
      }
    }

    store.recordAudit({
      entityType: 'deployment',
      entityId: deploymentId,
      action: isRollback ? 'deploy:rollback' : `deploy:${result.status}`,
      actorEmail: operatorEmail,
      beforeJson: null,
      afterJson: JSON.stringify({ releaseId, serviceSlug: service.slug, envKey, version, status: run.status }),
    });

    return { run, logs: result.logs };
  }

  async function dispatchNotification(
    store: FluxaStore,
    title: string,
    body: string,
    recipients: string[] = [],
    channel = 'in-app',
    opts?: { notifyGroupId?: string; systemId?: string },
  ): Promise<{ channelLabel: string; notifyGroup?: { id: string; name: string; type: string } }> {
    const groups = store.state.notifyGroups ?? [];
    const resolveGroup = () => {
      const requested = opts?.notifyGroupId?.trim();
      const systemGroupId = opts?.systemId
        ? store.state.systems.find((s) => s.id === opts.systemId)?.notifyGroupId?.trim()
        : undefined;
      const lookupKey =
        !requested || requested === '$system.notifyGroupId' || requested === '$system'
          ? systemGroupId
          : requested;
      if (!lookupKey) return undefined;
      return groups.find(
        (g) => g.enabled && (g.id === lookupKey || g.name.toLowerCase() === lookupKey.toLowerCase()),
      );
    };

    const targetGroup = resolveGroup();
    const channelLabel = targetGroup ? `${targetGroup.type}:${targetGroup.name}` : channel;
    const effectiveRecipients =
      targetGroup && recipients.length === 0 ? [targetGroup.target] : targetGroup ? [...recipients, `${targetGroup.type}:${targetGroup.name}`] : recipients;

    store.state.notifications.unshift({
      id: crypto.randomUUID(),
      title,
      body,
      recipients: effectiveRecipients,
      channel: channelLabel,
      createdAt: Date.now(),
    });
    if (store.state.notifications.length > 100) {
      store.state.notifications.length = 100;
    }
    await consoleNotifier.send({ title, body, recipients: effectiveRecipients });

    // Deliver directly to the resolved Notify Group when its target is an HTTP(S) webhook URL
    if (targetGroup && /^https?:\/\//i.test(targetGroup.target.trim())) {
      try {
        const wh = new WebhookNotifierProvider(targetGroup.target.trim());
        await wh.send({ title, body, recipients: effectiveRecipients });
      } catch {
        // Non-fatal notify group webhook error
      }
    }

    // Deliver to any enabled webhook notifier integration
    for (const intg of store.state.integrations) {
      if (intg.kind !== 'notifier' || !intg.enabled || intg.provider === 'simulated') continue;
      try {
        const cfg = safeJsonParse<{ webhookUrl?: string; authHeader?: string }>(
          await store.decryptValue(intg.configEncryptedJson),
          {},
        );
        if (cfg.webhookUrl) {
          const wh = new WebhookNotifierProvider(cfg.webhookUrl, cfg.authHeader);
          await wh.send({ title, body, recipients: effectiveRecipients });
        }
      } catch {
        // Non-fatal notifier error
      }
    }

    return {
      channelLabel,
      ...(targetGroup ? { notifyGroup: { id: targetGroup.id, name: targetGroup.name, type: targetGroup.type } } : {}),
    };
  }

  function requireActor(c: { get: (k: 'actor') => Actor | null }) {
    const actor = c.get('actor');
    if (!actor) return null;
    return actor;
  }

  // -------------------------------------------------------------------------
  // Health & Dashboard
  // -------------------------------------------------------------------------

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      service: 'fluxa-api',
      environment: c.env?.ENVIRONMENT ?? 'development',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/dashboard/summary', (c) => {
    const { state } = c.get('store');
    const range = c.req.query('range') === '30d' ? '30d' : '7d';
    const days = range === '30d' ? 30 : 7;
    const now = new Date();
    const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const dayMs = 86_400_000;

    const releaseStats: Array<{ date: string; label: string; total: number; released: number; failed: number }> = [];
    for (let i = days - 1; i >= 0; i--) {
      const bucketStart = startOfToday - i * dayMs;
      const bucketEnd = bucketStart + dayMs;
      const d = new Date(bucketStart);
      const dateStr = d.toISOString().slice(0, 10);
      const label = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
      const inBucket = state.releases.filter((r) => r.createdAt >= bucketStart && r.createdAt < bucketEnd);
      releaseStats.push({
        date: dateStr,
        label,
        total: inBucket.length,
        released: inBucket.filter((r) => r.statusKey === 'released').length,
        failed: inBucket.filter((r) => r.statusKey === 'rolled_back' || r.statusKey === 'rejected').length,
      });
    }

    return c.json({
      range,
      systems: state.systems.length,
      services: state.services.length,
      environments: state.environments.length,
      releases: state.releases.length,
      pendingQaReviews: state.releases.filter((r) => r.statusKey === 'qa_review').length,
      pendingApprovals: state.releases.filter((r) => r.statusKey === 'pending_approval').length,
      deployments: state.deploymentRuns.length,
      succeededDeployments: state.deploymentRuns.filter((d) => d.status === 'succeeded' || d.status === 'rolled_back').length,
      auditLogs: state.auditLogs.length,
      releaseStats,
      recentReleases: state.releases.slice(0, 5),
      recentAuditLogs: state.auditLogs.slice(0, 8),
    });
  });

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------

  app.get('/api/auth/demo-users', (c) => {
    const store = c.get('store');
    const users = store.state.users
      .filter((u) => u.authSource === 'demo')
      .map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        access: store.getUserPermissions(u.email),
      }));
    return c.json({ users });
  });

  // -------------------------------------------------------------------------
  // Setup Wizard & Users Management (DEMO=0)
  // -------------------------------------------------------------------------

  app.get('/api/setup/status', (c) => {
    const store = c.get('store');
    const demoMode = isDemoMode(c.env);
    const setupCompleted = demoMode ? true : store.state.setupCompleted === true;
    const needsAdmin = !demoMode && store.state.users.length === 0;
    return c.json({
      demoMode,
      setupCompleted,
      needsAdmin,
      counts: {
        users: store.state.users.length,
        systems: store.state.systems.length,
        services: store.state.services.length,
        environments: store.state.environments.length,
        notifyGroups: (store.state.notifyGroups ?? []).length,
        releases: store.state.releases.length,
      },
    });
  });

  app.post('/api/setup/admin', async (c) => {
    const store = c.get('store');
    if (isDemoMode(c.env)) {
      return c.json({ error: 'Setup wizard is disabled in demo mode (DEMO=1)' }, 400);
    }
    if (store.state.users.length > 0) {
      return c.json({ error: 'Initial administrator already exists' }, 409);
    }
    const parsed = registerSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const email = parsed.data.email.toLowerCase();
    const adminRole = store.state.roles.find((r) => r.id === 'role-admin' || r.name === 'admin');
    const user = {
      id: crypto.randomUUID(),
      email,
      displayName: parsed.data.displayName.trim(),
      passwordHash: await hashPassword(parsed.data.password),
      authSource: 'local' as const,
      globalRoleIds: adminRole ? [adminRole.id] : [],
      createdAt: Date.now(),
    };
    store.state.users.push(user);
    store.recordAudit({
      entityType: 'user',
      entityId: user.id,
      action: 'setup:create_admin',
      actorEmail: user.email,
      beforeJson: null,
      afterJson: JSON.stringify({ email: user.email, displayName: user.displayName, roles: user.globalRoleIds }),
    });
    await store.persist();
    const token = await signJwt({ sub: user.id, email: user.email, displayName: user.displayName }, c.get('jwtSecret'));
    return c.json(
      {
        token,
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          authSource: user.authSource,
          access: store.getUserPermissions(user.email),
        },
      },
      201,
    );
  });

  app.post('/api/setup/complete', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    if (!store.getUserPermissions(actor.email).isSysAdmin) {
      return c.json({ error: 'Forbidden: admin required' }, 403);
    }
    store.state.setupCompleted = true;
    store.recordAudit({
      entityType: 'system',
      entityId: 'setup',
      action: 'setup:completed',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({
        users: store.state.users.length,
        environments: store.state.environments.length,
        notifyGroups: (store.state.notifyGroups ?? []).length,
        systems: store.state.systems.length,
        services: store.state.services.length,
      }),
    });
    await store.persist();
    return c.json({ ok: true, setupCompleted: true });
  });

  app.get('/api/users', (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const roleById = new Map(store.state.roles.map((r) => [r.id, r]));
    return c.json({
      users: store.state.users.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        authSource: u.authSource,
        globalRoleIds: u.globalRoleIds ?? [],
        globalRoleNames: (u.globalRoleIds ?? []).map((rid) => roleById.get(rid)?.name ?? rid),
        createdAt: u.createdAt,
      })),
    });
  });

  app.post('/api/users', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    if (!store.getUserPermissions(actor.email).isSysAdmin) {
      return c.json({ error: 'Forbidden: admin required' }, 403);
    }
    const body = (await c.req.json()) as {
      email?: string;
      displayName?: string;
      password?: string;
      globalRoleIds?: string[];
    };
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const email = parsed.data.email.toLowerCase();
    if (store.state.users.some((u) => u.email.toLowerCase() === email)) {
      return c.json({ error: 'Email already exists' }, 409);
    }
    const validRoleIds = Array.isArray(body.globalRoleIds)
      ? body.globalRoleIds.filter((rid) => store.state.roles.some((r) => r.id === rid))
      : [];
    const user = {
      id: crypto.randomUUID(),
      email,
      displayName: parsed.data.displayName.trim(),
      passwordHash: await hashPassword(parsed.data.password),
      authSource: 'local' as const,
      globalRoleIds: validRoleIds,
      createdAt: Date.now(),
    };
    store.state.users.push(user);
    store.recordAudit({
      entityType: 'user',
      entityId: user.id,
      action: 'user:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({ email: user.email, displayName: user.displayName, globalRoleIds: validRoleIds }),
    });
    await store.persist();
    const roleById = new Map(store.state.roles.map((r) => [r.id, r]));
    return c.json(
      {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        authSource: user.authSource,
        globalRoleIds: validRoleIds,
        globalRoleNames: validRoleIds.map((rid) => roleById.get(rid)?.name ?? rid),
        createdAt: user.createdAt,
      },
      201,
    );
  });

  app.delete('/api/users/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    if (!store.getUserPermissions(actor.email).isSysAdmin) {
      return c.json({ error: 'Forbidden: admin required' }, 403);
    }
    const id = c.req.param('id');
    const idx = store.state.users.findIndex((u) => u.id === id);
    if (idx === -1) return c.json({ error: 'User not found' }, 404);
    const target = store.state.users[idx]!;
    if (target.email.toLowerCase() === actor.email.toLowerCase()) {
      return c.json({ error: 'Cannot delete the currently signed-in account' }, 400);
    }
    store.state.users.splice(idx, 1);
    store.state.systemMembers = store.state.systemMembers.filter(
      (m) => m.userEmail.toLowerCase() !== target.email.toLowerCase(),
    );
    store.recordAudit({
      entityType: 'user',
      entityId: target.id,
      action: 'user:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ email: target.email, displayName: target.displayName }),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id: target.id });
  });

  app.post('/api/auth/demo-login', async (c) => {
    if (!isDemoMode(c.env)) {
      return c.json({ error: 'Demo login is disabled when DEMO=0' }, 403);
    }
    const body = (await c.req.json()) as { email?: string };
    const email = (body.email ?? '').toLowerCase();
    const store = c.get('store');
    const user = store.state.users.find((u) => u.email.toLowerCase() === email && u.authSource === 'demo');
    if (!user) {
      return c.json({ error: 'Demo user not found' }, 404);
    }
    const token = await signJwt({ sub: user.id, email: user.email, displayName: user.displayName }, c.get('jwtSecret'));
    return c.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        authSource: user.authSource,
        access: store.getUserPermissions(user.email),
      },
    });
  });

  app.post('/api/auth/register', async (c) => {
    const body = await c.req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const store = c.get('store');
    const email = parsed.data.email.toLowerCase();
    if (store.state.users.some((u) => u.email.toLowerCase() === email)) {
      return c.json({ error: 'Email already registered' }, 409);
    }
    const user = {
      id: crypto.randomUUID(),
      email,
      displayName: parsed.data.displayName,
      passwordHash: await hashPassword(parsed.data.password),
      authSource: 'local' as const,
      createdAt: Date.now(),
    };
    store.state.users.push(user);
    // Grant developer role in existing systems so new accounts can explore self-service
    for (const sys of store.state.systems) {
      store.state.systemMembers.push({
        id: crypto.randomUUID(),
        systemId: sys.id,
        userEmail: user.email,
        roleId: 'role-developer',
      });
    }
    store.recordAudit({
      entityType: 'user',
      entityId: user.id,
      action: 'auth:register',
      actorEmail: user.email,
      beforeJson: null,
      afterJson: JSON.stringify({ email: user.email, displayName: user.displayName }),
    });
    await store.persist();
    const token = await signJwt({ sub: user.id, email: user.email, displayName: user.displayName }, c.get('jwtSecret'));
    return c.json(
      {
        token,
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          authSource: user.authSource,
          access: store.getUserPermissions(user.email),
        },
      },
      201,
    );
  });

  app.post('/api/auth/login', async (c) => {
    const body = await c.req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const store = c.get('store');
    const user = store.state.users.find((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase());
    if (!user) {
      return c.json({ error: 'Invalid email or password' }, 401);
    }
    if (user.authSource === 'demo') {
      if (parsed.data.password !== 'fluxa-demo') {
        return c.json({ error: 'Invalid email or password' }, 401);
      }
    } else if (!user.passwordHash || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
      return c.json({ error: 'Invalid email or password' }, 401);
    }
    const token = await signJwt({ sub: user.id, email: user.email, displayName: user.displayName }, c.get('jwtSecret'));
    return c.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        authSource: user.authSource,
        access: store.getUserPermissions(user.email),
      },
    });
  });

  app.get('/api/auth/me', (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const user = store.state.users.find((u) => u.email.toLowerCase() === actor.email.toLowerCase());
    if (!user) {
      return c.json({ error: 'Unauthorized: user not found' }, 401);
    }
    if (!isDemoMode(c.env) && user.authSource === 'demo') {
      return c.json({ error: 'Unauthorized: demo session disabled' }, 401);
    }
    return c.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        authSource: user.authSource,
        access: store.getUserPermissions(user.email),
      },
    });
  });

  // -------------------------------------------------------------------------
  // Users, Roles & Permissions
  // -------------------------------------------------------------------------

  app.get('/api/users', (c) => {
    const store = c.get('store');
    return c.json({
      users: store.state.users.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        authSource: u.authSource,
        createdAt: u.createdAt,
        access: store.getUserPermissions(u.email),
      })),
    });
  });

  app.get('/api/permissions', (c) => {
    return c.json({ permissions: c.get('store').state.permissions });
  });

  app.get('/api/roles', (c) => {
    const { state } = c.get('store');
    const permById = new Map(state.permissions.map((p) => [p.id, p]));
    return c.json({
      roles: state.roles.map((r) => ({
        ...r,
        permissions: r.permissionIds.map((pid) => permById.get(pid)).filter(Boolean),
      })),
    });
  });

  app.post('/api/roles', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    if (!store.getUserPermissions(actor.email).isSysAdmin) {
      return c.json({ error: 'Forbidden: sys_admin required' }, 403);
    }
    const parsed = createRoleSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);

    const permissionIds: string[] = [];
    for (const permStr of parsed.data.permissions) {
      let existing = store.state.permissions.find((p) => p.permission === permStr);
      if (!existing) {
        existing = { id: crypto.randomUUID(), name: permStr, permission: permStr, description: '' };
        store.state.permissions.push(existing);
      }
      permissionIds.push(existing.id);
    }
    const role = {
      id: crypto.randomUUID(),
      scope: parsed.data.scope,
      name: parsed.data.name,
      description: parsed.data.description,
      isBuiltin: false,
      permissionIds,
    };
    store.state.roles.push(role);
    store.recordAudit({
      entityType: 'role',
      entityId: role.id,
      action: 'role:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify(role),
    });
    await store.persist();
    return c.json(role, 201);
  });

  app.patch('/api/roles/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    if (!store.getUserPermissions(actor.email).isSysAdmin) {
      return c.json({ error: 'Forbidden: sys_admin required' }, 403);
    }
    const roleId = c.req.param('id');
    const role = store.state.roles.find((r) => r.id === roleId);
    if (!role) return c.json({ error: 'Role not found' }, 404);

    const parsed = updateRoleSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);

    const before = JSON.stringify(role);
    if (parsed.data.name !== undefined) role.name = parsed.data.name;
    if (parsed.data.scope !== undefined) role.scope = parsed.data.scope;
    if (parsed.data.description !== undefined) role.description = parsed.data.description;
    if (parsed.data.permissions !== undefined) {
      const permissionIds: string[] = [];
      for (const permStr of parsed.data.permissions) {
        const trimmed = permStr.trim();
        if (!trimmed) continue;
        let existing = store.state.permissions.find((p) => p.permission === trimmed);
        if (!existing) {
          existing = { id: crypto.randomUUID(), name: trimmed, permission: trimmed, description: '' };
          store.state.permissions.push(existing);
        }
        if (!permissionIds.includes(existing.id)) {
          permissionIds.push(existing.id);
        }
      }
      role.permissionIds = permissionIds;
    }

    store.recordAudit({
      entityType: 'role',
      entityId: role.id,
      action: 'role:update',
      actorEmail: actor.email,
      beforeJson: before,
      afterJson: JSON.stringify(role),
    });
    await store.persist();
    return c.json(role);
  });

  app.delete('/api/roles/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    if (!store.getUserPermissions(actor.email).isSysAdmin) {
      return c.json({ error: 'Forbidden: sys_admin required' }, 403);
    }
    const roleId = c.req.param('id');
    const idx = store.state.roles.findIndex((r) => r.id === roleId);
    if (idx === -1) return c.json({ error: 'Role not found' }, 404);
    const role = store.state.roles[idx]!;
    if (role.isBuiltin) {
      return c.json({ error: 'Cannot delete built-in role' }, 400);
    }
    const inUse = store.state.systemMembers.some((m) => m.roleId === roleId);
    if (inUse) {
      return c.json({ error: 'Role is currently assigned to one or more system members' }, 409);
    }
    store.state.roles.splice(idx, 1);
    store.recordAudit({
      entityType: 'role',
      entityId: role.id,
      action: 'role:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(role),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id: role.id });
  });

  // -------------------------------------------------------------------------
  // Environments
  // -------------------------------------------------------------------------

  app.get('/api/environments', (c) => {
    const envs = [...c.get('store').state.environments].sort((a, b) => a.sortOrder - b.sortOrder);
    return c.json({ environments: envs });
  });

  app.post('/api/environments', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const parsed = createEnvironmentSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    if (store.state.environments.some((e) => e.key === parsed.data.key)) {
      return c.json({ error: 'Environment key already exists' }, 409);
    }
    const env = { id: crypto.randomUUID(), ...parsed.data };
    store.state.environments.push(env);
    store.recordAudit({
      entityType: 'environment',
      entityId: env.id,
      action: 'environment:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify(env),
    });
    await store.persist();
    return c.json(env, 201);
  });

  app.patch('/api/environments/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const env = store.state.environments.find((e) => e.id === c.req.param('id') || e.key === c.req.param('id'));
    if (!env) return c.json({ error: 'Environment not found' }, 404);
    const parsed = updateEnvironmentSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const before = { ...env };
    Object.assign(env, parsed.data);
    store.recordAudit({
      entityType: 'environment',
      entityId: env.id,
      action: 'environment:update',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(env),
    });
    await store.persist();
    return c.json(env);
  });

  app.delete('/api/environments/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const idOrKey = c.req.param('id');
    const idx = store.state.environments.findIndex((e) => e.id === idOrKey || e.key === idOrKey);
    if (idx === -1) return c.json({ error: 'Environment not found' }, 404);
    const env = store.state.environments[idx]!;
    if (store.state.systems.some((s) => (s.envKeys ?? []).includes(env.key))) {
      return c.json({ error: `Environment "${env.key}" is referenced by one or more systems` }, 409);
    }
    if (store.state.releases.some((r) => r.envKey === env.key)) {
      return c.json({ error: `Environment "${env.key}" is referenced by existing releases` }, 409);
    }
    store.state.environments.splice(idx, 1);
    store.recordAudit({
      entityType: 'environment',
      entityId: env.id,
      action: 'environment:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(env),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id: env.id });
  });

  // -------------------------------------------------------------------------
  // Notify Groups
  // -------------------------------------------------------------------------

  app.get('/api/notify-groups', (c) => {
    const groups = [...(c.get('store').state.notifyGroups ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    return c.json({ notifyGroups: groups });
  });

  app.post('/api/notify-groups', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const parsed = createNotifyGroupSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const nowTs = Date.now();
    const group = {
      id: `ng-${crypto.randomUUID().slice(0, 8)}`,
      ...parsed.data,
      createdAt: nowTs,
      updatedAt: nowTs,
    };
    store.state.notifyGroups.push(group);
    store.recordAudit({
      entityType: 'notify_group',
      entityId: group.id,
      action: 'notify_group:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify(group),
    });
    await store.persist();
    return c.json(group, 201);
  });

  app.patch('/api/notify-groups/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const group = store.state.notifyGroups.find((g) => g.id === c.req.param('id'));
    if (!group) return c.json({ error: 'Notify group not found' }, 404);
    const parsed = updateNotifyGroupSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const before = { ...group };
    Object.assign(group, parsed.data, { updatedAt: Date.now() });
    store.recordAudit({
      entityType: 'notify_group',
      entityId: group.id,
      action: 'notify_group:update',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(group),
    });
    await store.persist();
    return c.json(group);
  });

  app.delete('/api/notify-groups/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const id = c.req.param('id');
    const idx = store.state.notifyGroups.findIndex((g) => g.id === id);
    if (idx === -1) return c.json({ error: 'Notify group not found' }, 404);
    const group = store.state.notifyGroups[idx]!;
    if (store.state.systems.some((s) => s.notifyGroupId === group.id)) {
      return c.json({ error: `Notify group "${group.name}" is referenced by one or more systems` }, 409);
    }
    store.state.notifyGroups.splice(idx, 1);
    store.recordAudit({
      entityType: 'notify_group',
      entityId: group.id,
      action: 'notify_group:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(group),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id: group.id });
  });

  app.post('/api/notify-groups/test', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const body = (await c.req.json()) as { name?: string; type?: string; target?: string };
    const name = String(body.name ?? 'Test Group').trim() || 'Test Group';
    const type = String(body.type ?? 'webhook').trim().toLowerCase();
    const target = String(body.target ?? '').trim();
    if (!target) {
      return c.json({ ok: false, mode: 'validation', message: 'Target is required.' }, 400);
    }

    const startedAt = Date.now();
    const title = `[Fluxa Test] ${name}`;
    const msg = `Test notification triggered by ${actor.displayName} (${actor.email}) for ${type} group "${name}".`;

    if (/^https?:\/\//i.test(target)) {
      try {
        const res = await fetch(target, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: `${title}\n${msg}`,
            msg_type: 'text',
            content: { text: `${title}\n${msg}` },
            title,
            body: msg,
          }),
          signal: AbortSignal.timeout(5000),
        });
        const latencyMs = Date.now() - startedAt;
        if (res.ok) {
          return c.json({
            ok: true,
            mode: 'live',
            status: res.status,
            latencyMs,
            message: `Test notification delivered to ${type} webhook in ${latencyMs}ms (HTTP ${res.status}).`,
          });
        }
        return c.json({
          ok: false,
          mode: 'live',
          status: res.status,
          latencyMs,
          message: `Webhook responded with HTTP ${res.status} (${latencyMs}ms).`,
        });
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        return c.json({
          ok: false,
          mode: 'live',
          latencyMs,
          message: `Webhook request failed: ${err instanceof Error ? err.message : 'network error'}.`,
        });
      }
    }

    if (type === 'email') {
      const addrs = target.split(',').map((s) => s.trim()).filter(Boolean);
      const valid = addrs.length > 0 && addrs.every((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a));
      if (!valid) {
        return c.json({ ok: false, mode: 'validation', message: 'Please enter valid comma-separated email addresses.' });
      }
      store.state.notifications.unshift({
        id: crypto.randomUUID(),
        title,
        body: msg,
        recipients: addrs,
        channel: `email:${name}`,
        createdAt: Date.now(),
      });
      await store.persist();
      return c.json({
        ok: true,
        mode: 'simulated',
        latencyMs: Date.now() - startedAt,
        message: `Email recipients validated (${addrs.length}). Recorded as in-app test notification.`,
      });
    }

    store.state.notifications.unshift({
      id: crypto.randomUUID(),
      title,
      body: msg,
      recipients: [target],
      channel: `${type}:${name}`,
      createdAt: Date.now(),
    });
    await store.persist();
    return c.json({
      ok: true,
      mode: 'simulated',
      latencyMs: Date.now() - startedAt,
      message: `Target validated and recorded as in-app test notification. Use an HTTP(S) webhook URL for live delivery.`,
    });
  });

  // -------------------------------------------------------------------------
  // Systems & Members
  // -------------------------------------------------------------------------

  app.get('/api/systems', (c) => {
    const { state } = c.get('store');
    const resolveUserName = (email: string) =>
      state.users.find((u) => u.email.toLowerCase() === email.toLowerCase())?.displayName ?? email;
    return c.json({
      systems: state.systems.map((sys) => ({
        ...sys,
        ownerName: resolveUserName(sys.ownerEmail),
        serviceCount: state.services.filter((s) => s.systemId === sys.id).length,
        members: state.systemMembers
          .filter((m) => m.systemId === sys.id)
          .map((m) => ({
            ...m,
            userName: resolveUserName(m.userEmail),
            roleName: state.roles.find((r) => r.id === m.roleId)?.name ?? m.roleId,
          })),
      })),
    });
  });

  app.get('/api/systems/:id', (c) => {
    const id = c.req.param('id');
    const { state } = c.get('store');
    const sys = state.systems.find((s) => s.id === id);
    if (!sys) return c.json({ error: 'System not found' }, 404);
    return c.json({
      ...sys,
      services: state.services.filter((s) => s.systemId === sys.id),
      members: state.systemMembers
        .filter((m) => m.systemId === sys.id)
        .map((m) => ({
          ...m,
          roleName: state.roles.find((r) => r.id === m.roleId)?.name ?? m.roleId,
        })),
    });
  });

  app.post('/api/systems', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const parsed = createSystemSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const store = c.get('store');
    if (store.state.systems.some((s) => s.code === parsed.data.code)) {
      return c.json({ error: 'System code already exists' }, 409);
    }
    const sys = { id: crypto.randomUUID(), ...parsed.data, createdAt: Date.now() };
    store.state.systems.push(sys);
    store.state.systemMembers.push({
      id: crypto.randomUUID(),
      systemId: sys.id,
      userEmail: actor.email,
      roleId: 'role-tech-lead',
    });
    store.recordAudit({
      entityType: 'system',
      entityId: sys.id,
      action: 'system:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify(sys),
    });
    await store.persist();
    return c.json(sys, 201);
  });

  app.patch('/api/systems/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const sys = store.state.systems.find((s) => s.id === c.req.param('id'));
    if (!sys) return c.json({ error: 'System not found' }, 404);
    const parsed = updateSystemSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const before = { ...sys };
    Object.assign(sys, parsed.data);
    store.recordAudit({
      entityType: 'system',
      entityId: sys.id,
      action: 'system:update',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(sys),
    });
    await store.persist();
    return c.json(sys);
  });

  app.delete('/api/systems/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const id = c.req.param('id');
    const idx = store.state.systems.findIndex((s) => s.id === id);
    if (idx === -1) return c.json({ error: 'System not found' }, 404);
    const sys = store.state.systems[idx]!;
    if (store.state.services.some((s) => s.systemId === sys.id)) {
      return c.json({ error: `System "${sys.name}" still contains services. Delete or move them first.` }, 409);
    }
    if (store.state.releases.some((r) => r.systemId === sys.id)) {
      return c.json({ error: `System "${sys.name}" is referenced by existing releases` }, 409);
    }
    store.state.systems.splice(idx, 1);
    store.state.systemMembers = store.state.systemMembers.filter((m) => m.systemId !== sys.id);
    store.recordAudit({
      entityType: 'system',
      entityId: sys.id,
      action: 'system:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(sys),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id: sys.id });
  });

  app.post('/api/systems/:id/members', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const sys = store.state.systems.find((s) => s.id === c.req.param('id'));
    if (!sys) return c.json({ error: 'System not found' }, 404);
    const access = store.getUserPermissions(actor.email, sys.id);
    if (!checkPermission('system:members', access)) {
      return c.json({ error: 'Forbidden: requires system:* permission' }, 403);
    }
    const parsed = addSystemMemberSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const exists = store.state.systemMembers.find(
      (m) => m.systemId === sys.id && m.userEmail.toLowerCase() === parsed.data.userEmail.toLowerCase() && m.roleId === parsed.data.roleId,
    );
    if (exists) return c.json(exists);
    const member = { id: crypto.randomUUID(), systemId: sys.id, ...parsed.data };
    store.state.systemMembers.push(member);
    store.recordAudit({
      entityType: 'system',
      entityId: sys.id,
      action: 'system:member_add',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify(member),
    });
    await store.persist();
    return c.json(member, 201);
  });

  app.delete('/api/systems/:id/members/:memberId', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const sysId = c.req.param('id');
    const memberId = c.req.param('memberId');
    const idx = store.state.systemMembers.findIndex((m) => m.id === memberId && m.systemId === sysId);
    if (idx === -1) return c.json({ error: 'Member not found' }, 404);
    const [removed] = store.state.systemMembers.splice(idx, 1);
    store.recordAudit({
      entityType: 'system',
      entityId: sysId,
      action: 'system:member_remove',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(removed),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Services & Tags
  // -------------------------------------------------------------------------

  app.get('/api/services', (c) => {
    const systemId = c.req.query('systemId');
    const { state } = c.get('store');
    const list = state.services
      .filter((s) => (!systemId ? true : s.systemId === systemId))
      .map((s) => ({
        ...s,
        systemName: state.systems.find((sys) => sys.id === s.systemId)?.name ?? s.systemId,
        envStates: state.serviceEnvStates.filter((st) => st.serviceId === s.id),
      }));
    return c.json({ services: list });
  });

  app.get('/api/services/:id', (c) => {
    const id = c.req.param('id');
    const { state } = c.get('store');
    const service = state.services.find((s) => s.id === id || s.slug === id);
    if (!service) return c.json({ error: 'Service not found' }, 404);
    return c.json({
      ...service,
      system: state.systems.find((sys) => sys.id === service.systemId) ?? null,
      envStates: state.serviceEnvStates.filter((st) => st.serviceId === service.id),
    });
  });

  app.post('/api/services', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const parsed = createServiceSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const store = c.get('store');
    if (!store.state.systems.some((s) => s.id === parsed.data.systemId)) {
      return c.json({ error: 'System not found' }, 404);
    }
    const service = { id: crypto.randomUUID(), ...parsed.data, createdAt: Date.now() };
    store.state.services.push(service);
    store.recordAudit({
      entityType: 'service',
      entityId: service.id,
      action: 'service:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify(service),
    });
    await store.persist();
    return c.json(service, 201);
  });

  app.patch('/api/services/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const service = store.state.services.find((s) => s.id === c.req.param('id'));
    if (!service) return c.json({ error: 'Service not found' }, 404);
    const parsed = updateServiceSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const before = { ...service };
    Object.assign(service, parsed.data);
    store.recordAudit({
      entityType: 'service',
      entityId: service.id,
      action: 'service:update',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(service),
    });
    await store.persist();
    return c.json(service);
  });

  app.delete('/api/services/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const idOrSlug = c.req.param('id');
    const idx = store.state.services.findIndex((s) => s.id === idOrSlug || s.slug === idOrSlug);
    if (idx === -1) return c.json({ error: 'Service not found' }, 404);
    const service = store.state.services[idx]!;
    if (store.state.releaseItems.some((ri) => ri.serviceId === service.id)) {
      return c.json({ error: `Service "${service.slug}" is referenced by existing releases` }, 409);
    }
    store.state.services.splice(idx, 1);
    store.state.serviceEnvStates = store.state.serviceEnvStates.filter((st) => st.serviceId !== service.id);
    store.recordAudit({
      entityType: 'service',
      entityId: service.id,
      action: 'service:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(service),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id: service.id });
  });

  async function hashCiToken(rawToken: string): Promise<string> {
    const bytes = new TextEncoder().encode(rawToken);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function generateCiToken(): { raw: string; prefix: string } {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const raw = `flx_ci_${hex}`;
    return { raw, prefix: raw.slice(0, 15) };
  }

  async function authenticateCiToken(req: Request, store: FluxaStore) {
    const headerToken = req.headers.get('x-fluxa-ci-token')?.trim() ?? '';
    const authHeader = req.headers.get('authorization') ?? '';
    const bearerToken = authHeader.startsWith('Bearer flx_ci_') ? authHeader.slice(7).trim() : '';
    const raw = headerToken || bearerToken;
    if (!raw) return null;
    const hash = await hashCiToken(raw);
    const tokens = store.state.ciTokens ?? [];
    const match = tokens.find((t) => t.tokenHash === hash);
    if (!match) return null;
    match.lastUsedAt = Date.now();
    return match;
  }

  // -------------------------------------------------------------------------
  // CI API Tokens (used by GitLab CI / GitHub Actions / Jenkins to push tags)
  // -------------------------------------------------------------------------

  app.get('/api/ci-tokens', (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const perms = store.getUserPermissions(actor.email);
    if (!perms.isSysAdmin && !perms.permissions.includes('*') && !perms.permissions.includes('role:manage')) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const tokens = (store.state.ciTokens ?? [])
      .map((t) => ({
        id: t.id,
        name: t.name,
        tokenPrefix: t.tokenPrefix,
        createdAt: t.createdAt,
        createdBy: t.createdBy,
        lastUsedAt: t.lastUsedAt ?? null,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
    return c.json({ tokens });
  });

  app.post('/api/ci-tokens', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const perms = store.getUserPermissions(actor.email);
    if (!perms.isSysAdmin && !perms.permissions.includes('*') && !perms.permissions.includes('role:manage')) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const body = (await c.req.json()) as { name?: string };
    const name = body.name?.trim();
    if (!name) return c.json({ error: 'Token name is required' }, 400);

    const { raw, prefix } = generateCiToken();
    const tokenHash = await hashCiToken(raw);
    const entry = {
      id: crypto.randomUUID(),
      name,
      tokenHash,
      tokenPrefix: prefix,
      createdAt: Date.now(),
      createdBy: actor.email,
    };
    store.state.ciTokens = [...(store.state.ciTokens ?? []), entry];
    store.recordAudit({
      entityType: 'ci_token',
      entityId: entry.id,
      action: 'ci_token:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({ id: entry.id, name: entry.name, tokenPrefix: entry.tokenPrefix }),
    });
    await store.persist();
    return c.json(
      {
        id: entry.id,
        name: entry.name,
        tokenPrefix: entry.tokenPrefix,
        createdAt: entry.createdAt,
        createdBy: entry.createdBy,
        token: raw,
      },
      201,
    );
  });

  app.delete('/api/ci-tokens/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const perms = store.getUserPermissions(actor.email);
    if (!perms.isSysAdmin && !perms.permissions.includes('*') && !perms.permissions.includes('role:manage')) {
      return c.json({ error: 'Forbidden' }, 403);
    }
    const id = c.req.param('id');
    const tokens = store.state.ciTokens ?? [];
    const target = tokens.find((t) => t.id === id);
    if (!target) return c.json({ error: 'CI token not found' }, 404);
    store.state.ciTokens = tokens.filter((t) => t.id !== id);
    store.recordAudit({
      entityType: 'ci_token',
      entityId: id,
      action: 'ci_token:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ id: target.id, name: target.name, tokenPrefix: target.tokenPrefix }),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id });
  });

  // -------------------------------------------------------------------------
  // Service Tags (persisted local tags + CI report + optional GitHub fallback)
  // -------------------------------------------------------------------------

  app.get('/api/services/:slug/tags', async (c) => {
    const idOrSlug = c.req.param('slug');
    const { state } = c.get('store');
    const service = state.services.find((s) => s.id === idOrSlug || s.slug === idOrSlug);
    const storedTags = service
      ? (state.serviceTags ?? [])
          .filter((t) => t.serviceId === service.id)
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((t) => ({
            id: t.id,
            name: t.name,
            commitSha: t.commitSha,
            url: t.url ?? '',
            source: t.source,
            createdAt: new Date(t.createdAt).toISOString(),
            createdBy: t.createdBy ?? '',
          }))
      : [];

    if (storedTags.length > 0) {
      return c.json({ slug: service?.slug ?? idOrSlug, provider: 'fluxa', tags: storedTags });
    }

    if (service?.repoProvider === 'github') {
      const repoRef = service.repoRef || `https://github.com/fluxa-demo/${idOrSlug}`;
      const ghTags = await new GitHubRepoProvider().listTags(repoRef);
      return c.json({
        slug: service.slug,
        provider: 'github',
        tags: ghTags.map((t) => ({ ...t, source: 'github' as const })),
      });
    }

    if (isDemoMode(c.env)) {
      const repoRef = service?.repoRef || `https://github.com/fluxa-demo/${idOrSlug}`;
      const tags = await simRepo.listTags(repoRef);
      return c.json({
        slug: service?.slug ?? idOrSlug,
        provider: simRepo.name,
        tags: tags.map((t) => ({ ...t, source: 'github' as const })),
      });
    }

    return c.json({ slug: service?.slug ?? idOrSlug, provider: 'fluxa', tags: [] });
  });

  app.post('/api/services/:slug/tags', async (c) => {
    const store = c.get('store');
    const ciToken = await authenticateCiToken(c.req.raw, store);
    const actor = ciToken ? null : requireActor(c);
    if (!ciToken && !actor) {
      return c.json({ error: 'Unauthorized: provide a valid session token or X-Fluxa-CI-Token header' }, 401);
    }

    const idOrSlug = c.req.param('slug');
    const service = store.state.services.find((s) => s.id === idOrSlug || s.slug === idOrSlug);
    if (!service) return c.json({ error: `Service "${idOrSlug}" not found` }, 404);

    const body = (await c.req.json()) as {
      name?: string;
      tag?: string;
      commitSha?: string;
      sha?: string;
      url?: string;
      source?: 'ci' | 'manual' | 'github';
    };
    const name = (body.name ?? body.tag ?? '').trim();
    if (!name) return c.json({ error: 'Tag name is required (e.g. v1.0.0)' }, 400);
    const commitSha = (body.commitSha ?? body.sha ?? '').trim().slice(0, 12);
    const url = body.url?.trim() || undefined;
    const source: 'ci' | 'manual' | 'github' = ciToken
      ? 'ci'
      : body.source === 'ci' || body.source === 'github'
        ? body.source
        : 'manual';
    const createdBy = ciToken ? `ci:${ciToken.name}` : actor!.email;

    const list = store.state.serviceTags ?? [];
    const existing = list.find((t) => t.serviceId === service.id && t.name === name);
    let saved;
    if (existing) {
      existing.commitSha = commitSha || existing.commitSha;
      existing.url = url ?? existing.url;
      existing.source = source;
      existing.createdAt = Date.now();
      existing.createdBy = createdBy;
      saved = existing;
    } else {
      saved = {
        id: crypto.randomUUID(),
        serviceId: service.id,
        name,
        commitSha,
        url,
        source,
        createdAt: Date.now(),
        createdBy,
      };
      store.state.serviceTags = [saved, ...list];
    }

    store.recordAudit({
      entityType: 'service_tag',
      entityId: saved.id,
      action: existing ? 'service_tag:update' : 'service_tag:create',
      actorEmail: createdBy,
      beforeJson: null,
      afterJson: JSON.stringify({ service: service.slug, name: saved.name, commitSha: saved.commitSha, source: saved.source }),
    });
    await store.persist();

    return c.json(
      {
        id: saved.id,
        slug: service.slug,
        name: saved.name,
        commitSha: saved.commitSha,
        url: saved.url ?? '',
        source: saved.source,
        createdAt: new Date(saved.createdAt).toISOString(),
        createdBy: saved.createdBy ?? '',
      },
      201,
    );
  });

  app.delete('/api/services/:slug/tags/:tagId', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const idOrSlug = c.req.param('slug');
    const tagId = c.req.param('tagId');
    const service = store.state.services.find((s) => s.id === idOrSlug || s.slug === idOrSlug);
    if (!service) return c.json({ error: 'Service not found' }, 404);
    const list = store.state.serviceTags ?? [];
    const target = list.find((t) => t.serviceId === service.id && (t.id === tagId || t.name === tagId));
    if (!target) return c.json({ error: 'Tag not found' }, 404);
    store.state.serviceTags = list.filter((t) => t.id !== target.id);
    store.recordAudit({
      entityType: 'service_tag',
      entityId: target.id,
      action: 'service_tag:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ service: service.slug, name: target.name }),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true, id: target.id });
  });

  // -------------------------------------------------------------------------
  // Layered Config & Secrets Governance
  // -------------------------------------------------------------------------

  app.get('/api/env-vars', async (c) => {
    const store = c.get('store');
    const scope = c.req.query('scope');
    const scopeId = c.req.query('scopeId');
    const envKey = c.req.query('envKey');

    const rows = [];
    for (const ev of store.state.envVars) {
      if (scope && ev.scope !== scope) continue;
      if (scopeId && ev.scopeId !== scopeId) continue;
      if (envKey && ev.envKey !== envKey) continue;
      const value = ev.isSecret ? '********' : await store.decryptValue(ev.valueEncrypted);
      rows.push({
        id: ev.id,
        scope: ev.scope,
        scopeId: ev.scopeId,
        envKey: ev.envKey,
        key: ev.key,
        value,
        isSecret: ev.isSecret,
        updatedBy: ev.updatedBy,
        updatedAt: ev.updatedAt,
      });
    }
    return c.json({ envVars: rows });
  });

  app.get('/api/services/:id/resolved-env', async (c) => {
    const store = c.get('store');
    const serviceId = c.req.param('id');
    const envKey = c.req.query('envKey') ?? 'prod';
    const service = store.state.services.find((s) => s.id === serviceId || s.slug === serviceId);
    if (!service) return c.json({ error: 'Service not found' }, 404);
    const merged = await resolveServiceEnv(store, service.id, envKey);
    return c.json({
      serviceId: service.id,
      serviceSlug: service.slug,
      envKey,
      vars: redactEnvVars(merged),
    });
  });

  app.post('/api/env-vars', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const parsed = upsertEnvVarSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);

    const { scope, scopeId, envKey, key, value, isSecret } = parsed.data;
    const systemId =
      scope === 'system' ? scopeId : store.state.services.find((s) => s.id === scopeId)?.systemId;
    const access = store.getUserPermissions(actor.email, systemId);
    if (!checkPermission('config:write', access)) {
      return c.json({ error: 'Forbidden: requires config:write permission' }, 403);
    }

    const encrypted = await store.encryptValue(value);
    const existing = store.state.envVars.find(
      (ev) => ev.scope === scope && ev.scopeId === scopeId && ev.envKey === envKey && ev.key === key,
    );
    const now = Date.now();
    if (existing) {
      const before = { id: existing.id, key: existing.key, isSecret: existing.isSecret };
      existing.valueEncrypted = encrypted;
      existing.isSecret = isSecret;
      existing.updatedBy = actor.email;
      existing.updatedAt = now;
      store.recordAudit({
        entityType: 'env_var',
        entityId: existing.id,
        action: 'config:update',
        actorEmail: actor.email,
        beforeJson: JSON.stringify(before),
        afterJson: JSON.stringify({ scope, scopeId, envKey, key, isSecret, value: isSecret ? '********' : value }),
      });
      await store.persist();
      return c.json({
        id: existing.id,
        scope,
        scopeId,
        envKey,
        key,
        value: isSecret ? '********' : value,
        isSecret,
        updatedBy: actor.email,
        updatedAt: now,
      });
    }

    const item = {
      id: crypto.randomUUID(),
      scope,
      scopeId,
      envKey,
      key,
      valueEncrypted: encrypted,
      isSecret,
      updatedBy: actor.email,
      updatedAt: now,
    };
    store.state.envVars.push(item);
    store.recordAudit({
      entityType: 'env_var',
      entityId: item.id,
      action: 'config:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({ scope, scopeId, envKey, key, isSecret, value: isSecret ? '********' : value }),
    });
    await store.persist();
    return c.json(
      {
        id: item.id,
        scope,
        scopeId,
        envKey,
        key,
        value: isSecret ? '********' : value,
        isSecret,
        updatedBy: actor.email,
        updatedAt: now,
      },
      201,
    );
  });

  app.delete('/api/env-vars/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const idx = store.state.envVars.findIndex((ev) => ev.id === c.req.param('id'));
    if (idx === -1) return c.json({ error: 'Env var not found' }, 404);
    const target = store.state.envVars[idx]!;
    const systemId =
      target.scope === 'system' ? target.scopeId : store.state.services.find((s) => s.id === target.scopeId)?.systemId;
    if (!checkPermission('config:write', store.getUserPermissions(actor.email, systemId))) {
      return c.json({ error: 'Forbidden: requires config:write permission' }, 403);
    }
    store.state.envVars.splice(idx, 1);
    store.recordAudit({
      entityType: 'env_var',
      entityId: target.id,
      action: 'config:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ scope: target.scope, scopeId: target.scopeId, envKey: target.envKey, key: target.key }),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Workflows & Declarative Rule DSL
  // -------------------------------------------------------------------------

  app.get('/api/workflows', (c) => {
    const { state } = c.get('store');
    return c.json({
      workflows: state.workflows.map((wf) => ({
        ...wf,
        conflictRules: normalizeConflictConfig(safeJsonParse<Partial<ConflictCheckConfig>>(wf.conflictRulesJson, {})),
        statuses: state.workflowStatuses
          .filter((s) => s.workflowId === wf.id)
          .map((s) => ({ ...s, onEnterActions: safeJsonParse<RuleAction[]>(s.onEnterActionsJson, []) })),
        transitions: state.workflowTransitions
          .filter((t) => t.workflowId === wf.id)
          .sort((a, b) => a.displayOrder - b.displayOrder)
          .map((t) => ({
            ...t,
            guardRule: safeJsonParse<RuleCondition | null>(t.guardRuleJson, null),
            actions: safeJsonParse<RuleAction[]>(t.actionsJson, []),
          })),
      })),
    });
  });

  app.get('/api/workflows/:id', (c) => {
    const { state } = c.get('store');
    const wf = state.workflows.find((w) => w.id === c.req.param('id'));
    if (!wf) return c.json({ error: 'Workflow not found' }, 404);
    return c.json({
      ...wf,
      conflictRules: normalizeConflictConfig(safeJsonParse<Partial<ConflictCheckConfig>>(wf.conflictRulesJson, {})),
      statuses: state.workflowStatuses
        .filter((s) => s.workflowId === wf.id)
        .map((s) => ({ ...s, onEnterActions: safeJsonParse<RuleAction[]>(s.onEnterActionsJson, []) })),
      transitions: state.workflowTransitions
        .filter((t) => t.workflowId === wf.id)
        .sort((a, b) => a.displayOrder - b.displayOrder)
        .map((t) => ({
          ...t,
          guardRule: safeJsonParse<RuleCondition | null>(t.guardRuleJson, null),
          actions: safeJsonParse<RuleAction[]>(t.actionsJson, []),
        })),
    });
  });

  app.post('/api/workflows', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const parsed = createWorkflowSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const wf = {
      id: crypto.randomUUID(),
      ...parsed.data,
      conflictRulesJson: JSON.stringify(normalizeConflictConfig({})),
      createdAt: Date.now(),
    };
    store.state.workflows.push(wf);
    store.state.workflowStatuses.push(
      {
        id: crypto.randomUUID(),
        workflowId: wf.id,
        statusKey: wf.startStatusKey,
        name: wf.startStatusKey,
        category: 'draft',
        onEnterActionsJson: '[]',
        posX: 60,
        posY: 0,
      },
      {
        id: crypto.randomUUID(),
        workflowId: wf.id,
        statusKey: 'terminated',
        name: 'Terminated',
        category: 'failed',
        onEnterActionsJson: '[]',
        posX: 330,
        posY: 0,
      },
    );
    store.state.workflowTransitions.push({
      id: crypto.randomUUID(),
      workflowId: wf.id,
      transitionKey: 'terminate',
      name: 'Terminate',
      fromStatusKey: '*',
      toStatusKey: 'terminated',
      requiredPermission: 'release:create',
      guardRuleJson: JSON.stringify({ isReporter: true }),
      actionsJson: '[]',
      displayOrder: 99,
    });
    store.recordAudit({
      entityType: 'workflow',
      entityId: wf.id,
      action: 'workflow:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify(wf),
    });
    await store.persist();
    return c.json(wf, 201);
  });

  app.patch('/api/workflows/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const access = store.getUserPermissions(actor.email);
    if (!checkPermission('workflow:write', access) && !access.isSysAdmin) {
      return c.json({ error: 'Forbidden: requires workflow:write permission' }, 403);
    }
    const wf = store.state.workflows.find((w) => w.id === c.req.param('id'));
    if (!wf) return c.json({ error: 'Workflow not found' }, 404);
    const body = (await c.req.json()) as {
      name?: string;
      description?: string;
      conflictRules?: Partial<ConflictCheckConfig>;
    };
    const before = { ...wf };
    if (typeof body.name === 'string' && body.name.trim()) wf.name = body.name.trim();
    if (typeof body.description === 'string') wf.description = body.description;
    if (body.conflictRules && typeof body.conflictRules === 'object') {
      const merged = normalizeConflictConfig({
        ...safeJsonParse<Partial<ConflictCheckConfig>>(wf.conflictRulesJson, {}),
        ...body.conflictRules,
      });
      wf.conflictRulesJson = JSON.stringify(merged);
    }
    store.recordAudit({
      entityType: 'workflow',
      entityId: wf.id,
      action: 'workflow:update',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(wf),
    });
    await store.persist();
    return c.json({
      ...wf,
      conflictRules: normalizeConflictConfig(safeJsonParse<Partial<ConflictCheckConfig>>(wf.conflictRulesJson, {})),
    });
  });

  app.post('/api/workflows/:id/statuses', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const wfId = c.req.param('id');
    if (!store.state.workflows.some((w) => w.id === wfId)) return c.json({ error: 'Workflow not found' }, 404);
    const parsed = createWorkflowStatusSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const status = {
      id: crypto.randomUUID(),
      workflowId: wfId,
      statusKey: parsed.data.statusKey,
      name: parsed.data.name,
      category: parsed.data.category,
      onEnterActionsJson: JSON.stringify(parsed.data.onEnterActions),
      posX: parsed.data.posX,
      posY: parsed.data.posY,
    };
    store.state.workflowStatuses.push(status);
    await store.persist();
    return c.json(status, 201);
  });

  app.post('/api/workflows/:id/transitions', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const wfId = c.req.param('id');
    if (!store.state.workflows.some((w) => w.id === wfId)) return c.json({ error: 'Workflow not found' }, 404);
    const parsed = createWorkflowTransitionSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const tr = {
      id: crypto.randomUUID(),
      workflowId: wfId,
      transitionKey: parsed.data.transitionKey,
      name: parsed.data.name,
      fromStatusKey: parsed.data.fromStatusKey,
      toStatusKey: parsed.data.toStatusKey,
      requiredPermission: parsed.data.requiredPermission,
      guardRuleJson: parsed.data.guardRule ? JSON.stringify(parsed.data.guardRule) : null,
      actionsJson: JSON.stringify(parsed.data.actions),
      displayOrder: parsed.data.displayOrder,
    };
    store.state.workflowTransitions.push(tr);
    await store.persist();
    return c.json(tr, 201);
  });

  app.patch('/api/workflows/:id/statuses/:statusId', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const wfId = c.req.param('id');
    const statusId = c.req.param('statusId');
    const status = store.state.workflowStatuses.find((s) => s.workflowId === wfId && s.id === statusId);
    if (!status) return c.json({ error: 'Status not found' }, 404);
    const body = (await c.req.json()) as {
      name?: string;
      category?: 'draft' | 'approval' | 'deploying' | 'done' | 'failed' | 'in_progress';
      posX?: number;
      posY?: number;
      onEnterActions?: RuleAction[];
    };
    if (body.name !== undefined) status.name = String(body.name).trim() || status.name;
    if (body.category !== undefined) status.category = body.category;
    if (typeof body.posX === 'number' && Number.isFinite(body.posX)) status.posX = Math.round(body.posX);
    if (typeof body.posY === 'number' && Number.isFinite(body.posY)) status.posY = Math.round(body.posY);
    if (Array.isArray(body.onEnterActions)) status.onEnterActionsJson = JSON.stringify(body.onEnterActions);
    store.recordAudit({
      entityType: 'workflow',
      entityId: wfId,
      action: 'workflow:status_update',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({ statusId, statusKey: status.statusKey, name: status.name, posX: status.posX, posY: status.posY }),
    });
    await store.persist();
    return c.json(status);
  });

  app.delete('/api/workflows/:id/statuses/:statusId', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const wfId = c.req.param('id');
    const statusId = c.req.param('statusId');
    const idx = store.state.workflowStatuses.findIndex((s) => s.workflowId === wfId && s.id === statusId);
    if (idx === -1) return c.json({ error: 'Status not found' }, 404);
    const [removed] = store.state.workflowStatuses.splice(idx, 1);
    store.recordAudit({
      entityType: 'workflow',
      entityId: wfId,
      action: 'workflow:status_delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ statusKey: removed!.statusKey, name: removed!.name }),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true });
  });

  app.patch('/api/workflows/:id/transitions/:transitionId', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const wfId = c.req.param('id');
    const transitionId = c.req.param('transitionId');
    const tr = store.state.workflowTransitions.find((t) => t.workflowId === wfId && t.id === transitionId);
    if (!tr) return c.json({ error: 'Transition not found' }, 404);
    const body = (await c.req.json()) as {
      name?: string;
      fromStatusKey?: string;
      toStatusKey?: string;
      requiredPermission?: string;
      guardRule?: RuleCondition | null;
      actions?: RuleAction[];
      displayOrder?: number;
    };
    if (body.name !== undefined) tr.name = String(body.name).trim() || tr.name;
    if (body.fromStatusKey !== undefined) tr.fromStatusKey = body.fromStatusKey;
    if (body.toStatusKey !== undefined) tr.toStatusKey = body.toStatusKey;
    if (body.requiredPermission !== undefined) tr.requiredPermission = body.requiredPermission;
    if (body.guardRule !== undefined) tr.guardRuleJson = body.guardRule ? JSON.stringify(body.guardRule) : null;
    if (Array.isArray(body.actions)) tr.actionsJson = JSON.stringify(body.actions);
    if (typeof body.displayOrder === 'number') tr.displayOrder = body.displayOrder;
    store.recordAudit({
      entityType: 'workflow',
      entityId: wfId,
      action: 'workflow:transition_update',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({ transitionId, transitionKey: tr.transitionKey, name: tr.name, from: tr.fromStatusKey, to: tr.toStatusKey }),
    });
    await store.persist();
    return c.json(tr);
  });

  app.delete('/api/workflows/:id/transitions/:transitionId', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const wfId = c.req.param('id');
    const transitionId = c.req.param('transitionId');
    const idx = store.state.workflowTransitions.findIndex((t) => t.workflowId === wfId && t.id === transitionId);
    if (idx === -1) return c.json({ error: 'Transition not found' }, 404);
    const [removed] = store.state.workflowTransitions.splice(idx, 1);
    store.recordAudit({
      entityType: 'workflow',
      entityId: wfId,
      action: 'workflow:transition_delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ transitionKey: removed!.transitionKey, name: removed!.name }),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true });
  });

  app.post('/api/rules/evaluate', async (c) => {
    const body = (await c.req.json()) as {
      condition: RuleCondition | null;
      context: RuleContext;
      requiredPermission?: string;
    };
    const allowedByRule = evaluateCondition(body.condition, body.context);
    const allowedByRbac = body.requiredPermission
      ? checkPermission(body.requiredPermission, {
          isSysAdmin: body.context.isSysAdmin,
          permissions: ['*'],
          isSystemMember: true,
        })
      : true;
    return c.json({ allowed: allowedByRule && allowedByRbac, allowedByRule, allowedByRbac });
  });

  // -------------------------------------------------------------------------
  // Releases & Transitions
  // -------------------------------------------------------------------------

  function runReleaseConflictCheck(store: FluxaStore, release: (typeof store.state.releases)[number]) {
    const { state } = store;
    const wf = state.workflows.find((w) => w.id === release.workflowId);
    const config = normalizeConflictConfig(safeJsonParse<Partial<ConflictCheckConfig>>(wf?.conflictRulesJson, {}));
    const items = state.releaseItems
      .filter((ri) => ri.releaseId === release.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((ri) => {
        const service = state.services.find((s) => s.id === ri.serviceId);
        const prodState = state.serviceEnvStates.find(
          (st) => st.serviceId === ri.serviceId && st.envKey === 'prod',
        );
        return {
          serviceId: ri.serviceId,
          serviceSlug: service?.slug ?? ri.serviceId,
          targetVersion: ri.targetVersion,
          activeProdVersion: prodState?.activeVersion ?? '',
        };
      });
    const otherReleases = state.releases
      .filter((r) => r.id !== release.id)
      .map((r) => ({
        id: r.id,
        releaseKey: r.releaseKey,
        statusKey: r.statusKey,
        createdAt: r.createdAt,
        serviceIds: state.releaseItems.filter((ri) => ri.releaseId === r.id).map((ri) => ri.serviceId),
      }));
    return evaluateConflictChecks({
      releaseId: release.id,
      releaseCreatedAt: release.createdAt,
      items,
      otherReleases,
      config,
    });
  }

  function buildReleaseHistory(store: FluxaStore, releaseId: string) {
    const { state } = store;
    const userMap = new Map(state.users.map((u) => [u.email.toLowerCase(), u.displayName]));
    return state.auditLogs
      .filter((log) => log.entityId === releaseId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((log) => ({
        id: log.id,
        action: log.action,
        actorEmail: log.actorEmail,
        actorName: userMap.get(log.actorEmail.toLowerCase()) ?? log.actorEmail,
        before: safeJsonParse<Record<string, unknown> | null>(log.beforeJson, null),
        after: safeJsonParse<Record<string, unknown> | null>(log.afterJson, null),
        createdAt: log.createdAt,
      }));
  }

  function enrichRelease(store: FluxaStore, release: (typeof store.state.releases)[number], actorEmail?: string) {
    const { state } = store;
    const system = state.systems.find((s) => s.id === release.systemId);
    const wf = state.workflows.find((w) => w.id === release.workflowId);
    const items = state.releaseItems
      .filter((ri) => ri.releaseId === release.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((ri) => {
        const service = state.services.find((s) => s.id === ri.serviceId);
        const stagingState = state.serviceEnvStates.find(
          (st) => st.serviceId === ri.serviceId && st.envKey === 'staging',
        );
        const prodState = state.serviceEnvStates.find(
          (st) => st.serviceId === ri.serviceId && st.envKey === 'prod',
        );
        return {
          ...ri,
          serviceSlug: service?.slug ?? ri.serviceId,
          serviceName: service?.name ?? ri.serviceId,
          stagingPrevVersion: stagingState?.activeVersion ?? '',
          prodPrevVersion: prodState?.activeVersion ?? ri.previousVersion ?? '',
        };
      });
    const deployments = state.deploymentRuns.filter((d) => d.releaseId === release.id);
    const conflictCheck =
      release.statusKey === 'conflict_check' || release.statusKey === 'conflict'
        ? runReleaseConflictCheck(store, release)
        : null;
    const windowCheck =
      release.statusKey === 'window_check' || release.statusKey === 'window_blocked'
        ? evaluateReleaseWindow(Date.now(), state.releaseCalendar)
        : null;
    const history = buildReleaseHistory(store, release.id);

    const transitions = state.workflowTransitions
      .filter((t) => t.workflowId === release.workflowId)
      .filter((t) => {
        if (t.fromStatusKey === '*') return t.toStatusKey !== release.statusKey;
        return t.fromStatusKey
          .split(',')
          .map((s) => s.trim())
          .includes(release.statusKey);
      })
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((t) => {
        const guard = safeJsonParse<RuleCondition | null>(t.guardRuleJson, null);
        let allowed = true;
        let reason: string | null = null;
        if (actorEmail) {
          const access = store.getUserPermissions(actorEmail, release.systemId);
          const rbacOk = checkPermission(t.requiredPermission, access);
          const ruleOk = evaluateCondition(guard, {
            operator: actorEmail,
            reporter: release.reporterEmail,
            owner: system?.ownerEmail ?? '',
            isSysAdmin: access.isSysAdmin,
            globalRoles: access.globalRoles,
            systemRoles: access.systemRoles,
            vars: { env: release.envKey },
          });
          allowed = rbacOk && ruleOk;
          if (!rbacOk) reason = `Missing permission: ${t.requiredPermission}`;
          else if (!ruleOk) reason = 'Blocked by workflow guard rule';
        }
        return {
          transitionKey: t.transitionKey,
          name: t.name,
          toStatusKey: t.toStatusKey,
          requiredPermission: t.requiredPermission,
          guardRule: guard,
          allowed,
          reason,
        };
      });

    const reporterUser = state.users.find((u) => u.email.toLowerCase() === release.reporterEmail.toLowerCase());
    const assigneeUser = release.assigneeEmail
      ? state.users.find((u) => u.email.toLowerCase() === release.assigneeEmail!.toLowerCase())
      : null;

    return {
      ...release,
      ccTo: release.ccTo ?? '',
      envChanges: safeJsonParse<EnvChangeInput[]>(release.envChangesJson, []),
      reporterName: reporterUser?.displayName ?? release.reporterEmail,
      assigneeName: assigneeUser?.displayName ?? release.assigneeEmail ?? null,
      systemName: system?.name ?? release.systemId,
      systemCode: system?.code ?? '',
      workflowName: wf?.name ?? release.workflowId,
      items,
      deployments,
      conflictCheck,
      windowCheck,
      history,
      availableTransitions: transitions,
    };
  }

  function getCalendarResponse(store: FluxaStore, actorEmail?: string | null) {
    const config: ReleaseCalendarConfig = normalizeReleaseCalendarConfig(store.state.releaseCalendar);
    const status = evaluateReleaseWindow(Date.now(), config);
    const access = actorEmail ? store.getUserPermissions(actorEmail) : null;
    const canEdit = access ? checkPermission('workflow:write', access) : false;
    return { config, status, canEdit };
  }

  app.get('/api/calendar', (c) => {
    const store = c.get('store');
    const actor = c.get('actor');
    return c.json(getCalendarResponse(store, actor?.email));
  });

  app.put('/api/calendar', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const access = store.getUserPermissions(actor.email);
    if (!checkPermission('workflow:write', access)) {
      return c.json({ error: 'Forbidden: missing permission workflow:write' }, 403);
    }
    const parsed = updateReleaseCalendarSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    if (!isValidTimeZone(parsed.data.timezone)) {
      return c.json({ error: `Invalid IANA timezone: ${parsed.data.timezone}` }, 400);
    }
    const prev = normalizeReleaseCalendarConfig(store.state.releaseCalendar);
    const next = normalizeReleaseCalendarConfig({
      ...prev,
      timezone: parsed.data.timezone,
      allowedWeekdays: parsed.data.allowedWeekdays,
      startTime: parsed.data.startTime,
      endTime: parsed.data.endTime,
    });
    store.state.releaseCalendar = next;
    store.recordAudit({
      entityType: 'release_calendar',
      entityId: 'global',
      action: 'calendar:update',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(prev),
      afterJson: JSON.stringify(next),
    });
    await store.persist();
    return c.json(getCalendarResponse(store, actor.email));
  });

  app.put('/api/calendar/overrides/:date', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const access = store.getUserPermissions(actor.email);
    if (!checkPermission('workflow:write', access)) {
      return c.json({ error: 'Forbidden: missing permission workflow:write' }, 403);
    }
    const dateKey = c.req.param('date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      return c.json({ error: 'Date must be formatted as YYYY-MM-DD' }, 400);
    }
    const parsed = setReleaseCalendarOverrideSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const prev = normalizeReleaseCalendarConfig(store.state.releaseCalendar);
    const overrides = { ...prev.overrides };
    if (parsed.data.status === 'default') {
      delete overrides[dateKey];
    } else {
      overrides[dateKey] = parsed.data.status;
    }
    const next = normalizeReleaseCalendarConfig({ ...prev, overrides });
    store.state.releaseCalendar = next;
    store.recordAudit({
      entityType: 'release_calendar',
      entityId: dateKey,
      action: 'calendar:override',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ status: prev.overrides[dateKey] ?? 'default' }),
      afterJson: JSON.stringify({ status: parsed.data.status }),
    });
    await store.persist();
    return c.json(getCalendarResponse(store, actor.email));
  });

  app.get('/api/releases', (c) => {
    const store = c.get('store');
    const actor = c.get('actor');
    const systemId = c.req.query('systemId');
    const envKey = c.req.query('envKey');
    const list = store.state.releases
      .filter((r) => (!systemId ? true : r.systemId === systemId))
      .filter((r) => (!envKey ? true : r.envKey === envKey))
      .map((r) => enrichRelease(store, r, actor?.email));
    return c.json({ releases: list });
  });

  app.get('/api/releases/:id', (c) => {
    const store = c.get('store');
    const actor = c.get('actor');
    const rel = store.state.releases.find((r) => r.id === c.req.param('id') || r.releaseKey === c.req.param('id'));
    if (!rel) return c.json({ error: 'Release not found' }, 404);
    return c.json(enrichRelease(store, rel, actor?.email));
  });

  app.get('/api/releases/:id/history', (c) => {
    const store = c.get('store');
    const rel = store.state.releases.find((r) => r.id === c.req.param('id') || r.releaseKey === c.req.param('id'));
    if (!rel) return c.json({ error: 'Release not found' }, 404);
    return c.json({ history: buildReleaseHistory(store, rel.id) });
  });

  app.post('/api/releases/:id/conflict-check', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const rel = store.state.releases.find((r) => r.id === c.req.param('id') || r.releaseKey === c.req.param('id'));
    if (!rel) return c.json({ error: 'Release not found' }, 404);
    const result = runReleaseConflictCheck(store, rel);
    store.recordAudit({
      entityType: 'release',
      entityId: rel.id,
      action: 'release:conflict_check',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({ passed: result.passed, issueCount: result.issues.length, issues: result.issues.map((i) => i.message) }),
    });
    await store.persist();
    return c.json(result);
  });

  app.patch('/api/releases/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const rel = store.state.releases.find((r) => r.id === c.req.param('id') || r.releaseKey === c.req.param('id'));
    if (!rel) return c.json({ error: 'Release not found' }, 404);
    const parsed = updateReleaseSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const before = {
      title: rel.title,
      description: rel.description,
      ccTo: rel.ccTo ?? '',
      envChangesCount: safeJsonParse<EnvChangeInput[]>(rel.envChangesJson, []).length,
    };
    if (parsed.data.title !== undefined) rel.title = parsed.data.title;
    if (parsed.data.description !== undefined) rel.description = parsed.data.description;
    if (parsed.data.ccTo !== undefined) rel.ccTo = parsed.data.ccTo;
    if (parsed.data.envChanges !== undefined) rel.envChangesJson = JSON.stringify(parsed.data.envChanges);
    rel.updatedAt = Date.now();
    const after = {
      title: rel.title,
      description: rel.description,
      ccTo: rel.ccTo ?? '',
      envChangesCount: safeJsonParse<EnvChangeInput[]>(rel.envChangesJson, []).length,
    };
    store.recordAudit({
      entityType: 'release',
      entityId: rel.id,
      action: 'release:update',
      actorEmail: actor.email,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(after),
    });
    await store.persist();
    return c.json(enrichRelease(store, rel, actor.email));
  });

  app.post('/api/releases', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const parsed = createReleaseSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    }
    const wf = store.state.workflows.find((w) => w.id === parsed.data.workflowId);
    if (!wf) return c.json({ error: 'Workflow not found' }, 404);
    const sys = store.state.systems.find((s) => s.id === parsed.data.systemId);
    if (!sys) return c.json({ error: 'System not found' }, 404);

    const access = store.getUserPermissions(actor.email, sys.id);
    if (!checkPermission('release:create', access)) {
      return c.json({ error: 'Forbidden: requires release:create permission' }, 403);
    }

    if (wf.id === 'wf-env-vars' && parsed.data.services.length !== 1) {
      return c.json({ error: 'Environment Variables Release must select exactly one service.' }, 400);
    }
    if (wf.id === 'wf-env-vars' && (parsed.data.envChanges?.length ?? 0) === 0) {
      return c.json(
        { error: 'Environment Variables Release must include at least one variable change (create, update, or delete).' },
        400,
      );
    }

    const wfConfig = normalizeConflictConfig(safeJsonParse<Partial<ConflictCheckConfig>>(wf.conflictRulesJson, {}));
    if (wfConfig.noDuplicateServices) {
      const seen = new Set<string>();
      for (const item of parsed.data.services) {
        if (seen.has(item.serviceId)) {
          const svc = store.state.services.find((s) => s.id === item.serviceId);
          return c.json(
            {
              error: `Duplicate service "${svc?.slug ?? item.serviceId}" is not allowed in the same release.`,
            },
            409,
          );
        }
        seen.add(item.serviceId);
      }
    }

    store.state.releaseCounter += 1;
    const now = Date.now();
    const release = {
      id: crypto.randomUUID(),
      releaseKey: `REL-${store.state.releaseCounter}`,
      systemId: parsed.data.systemId,
      workflowId: parsed.data.workflowId,
      envKey: parsed.data.envKey,
      title: parsed.data.title,
      description: parsed.data.description,
      ccTo: parsed.data.ccTo ?? '',
      envChangesJson: JSON.stringify(parsed.data.envChanges ?? []),
      statusKey: wf.startStatusKey,
      reporterEmail: actor.email,
      assigneeEmail: sys.ownerEmail,
      createdAt: now,
      updatedAt: now,
    };
    store.state.releases.unshift(release);

    parsed.data.services.forEach((item, idx) => {
      const currentState = store.state.serviceEnvStates.find(
        (st) => st.serviceId === item.serviceId && st.envKey === parsed.data.envKey,
      );
      store.state.releaseItems.push({
        id: crypto.randomUUID(),
        releaseId: release.id,
        serviceId: item.serviceId,
        targetVersion: item.targetVersion,
        previousVersion: currentState?.activeVersion ?? '',
        sortOrder: idx,
      });
    });

    store.recordAudit({
      entityType: 'release',
      entityId: release.id,
      action: 'release:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({
        releaseKey: release.releaseKey,
        title: release.title,
        systemCode: sys.code,
        ccTo: release.ccTo,
        services: parsed.data.services.map((s) => {
          const svc = store.state.services.find((x) => x.id === s.serviceId);
          return `${svc?.slug ?? s.serviceId}@${s.targetVersion}`;
        }),
      }),
    });
    await store.persist();
    return c.json(enrichRelease(store, release, actor.email), 201);
  });

  app.post('/api/releases/:id/transition', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const rel = store.state.releases.find((r) => r.id === c.req.param('id') || r.releaseKey === c.req.param('id'));
    if (!rel) return c.json({ error: 'Release not found' }, 404);

    const parsed = transitionReleaseSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);

    const transition = store.state.workflowTransitions.find(
      (t) => t.workflowId === rel.workflowId && t.transitionKey === parsed.data.transitionKey,
    );
    if (!transition) return c.json({ error: 'Transition not found' }, 404);

    const allowedFrom =
      transition.fromStatusKey === '*' ||
      transition.fromStatusKey
        .split(',')
        .map((s) => s.trim())
        .includes(rel.statusKey);
    if (!allowedFrom) {
      return c.json({ error: `Cannot run '${transition.transitionKey}' from status '${rel.statusKey}'` }, 409);
    }

    const system = store.state.systems.find((s) => s.id === rel.systemId);
    const access = store.getUserPermissions(actor.email, rel.systemId);
    if (!checkPermission(transition.requiredPermission, access)) {
      return c.json({ error: `Forbidden: missing permission '${transition.requiredPermission}'` }, 403);
    }

    const guard = safeJsonParse<RuleCondition | null>(transition.guardRuleJson, null);
    const ruleOk = evaluateCondition(guard, {
      operator: actor.email,
      reporter: rel.reporterEmail,
      owner: system?.ownerEmail ?? '',
      isSysAdmin: access.isSysAdmin,
      globalRoles: access.globalRoles,
      systemRoles: access.systemRoles,
      vars: { env: rel.envKey },
    });
    if (!ruleOk) {
      return c.json({ error: 'Forbidden: blocked by workflow guard rule' }, 403);
    }

    if (
      transition.toStatusKey === 'staging_deploying' ||
      transition.transitionKey === 'deploy_staging' ||
      transition.transitionKey === 'deploy'
    ) {
      const check = runReleaseConflictCheck(store, rel);
      if (!check.passed) {
        return c.json({ error: 'Conflict check failed', issues: check.issues }, 409);
      }
    }

    const prevStatus = rel.statusKey;
    rel.statusKey = transition.toStatusKey;
    rel.updatedAt = Date.now();

    const executedActions: string[] = [];

    let effectiveTransition = transition;

    if (transition.toStatusKey === 'conflict_check') {
      const check = runReleaseConflictCheck(store, rel);
      executedActions.push(check.passed ? 'conflict_check:passed' : `conflict_check:failed(${check.issues.length})`);
      store.recordAudit({
        entityType: 'release',
        entityId: rel.id,
        action: 'release:conflict_check',
        actorEmail: actor.email,
        beforeJson: JSON.stringify({ statusKey: prevStatus }),
        afterJson: JSON.stringify({
          passed: check.passed,
          issueCount: check.issues.length,
          issues: check.issues.map((i) => i.message),
        }),
      });
      if (!check.passed) {
        const hasConflictStatus = store.state.workflowStatuses.some(
          (s) => s.workflowId === rel.workflowId && s.statusKey === 'conflict',
        );
        if (hasConflictStatus) {
          rel.statusKey = 'conflict';
        }
        store.recordAudit({
          entityType: 'release',
          entityId: rel.id,
          action: 'release:transition',
          actorEmail: actor.email,
          beforeJson: JSON.stringify({ statusKey: prevStatus }),
          afterJson: JSON.stringify({
            transitionKey: transition.transitionKey,
            statusKey: rel.statusKey,
            executedActions,
            reason: 'Conflict detection failed',
          }),
        });
        await store.persist();
        return c.json({
          release: enrichRelease(store, rel, actor.email),
          executedActions,
          conflictCheck: check,
        });
      }

      // Auto-advance past conflict_check to the next forward status (e.g. staging_deploying)
      const nextForward = store.state.workflowTransitions
        .filter((t) => t.workflowId === rel.workflowId)
        .filter((t) =>
          t.fromStatusKey
            .split(',')
            .map((s) => s.trim())
            .includes('conflict_check'),
        )
        .filter((t) => t.toStatusKey !== 'conflict' && t.toStatusKey !== 'terminated' && t.transitionKey !== 'terminate')
        .sort((a, b) => a.displayOrder - b.displayOrder)[0];

      if (nextForward) {
        rel.statusKey = nextForward.toStatusKey;
        rel.updatedAt = Date.now();
        effectiveTransition = nextForward;
        executedActions.push(`auto_transition:${nextForward.transitionKey}`);
      }
    }

    if (transition.toStatusKey === 'window_check') {
      const windowStatus = evaluateReleaseWindow(Date.now(), store.state.releaseCalendar);
      executedActions.push(windowStatus.allowed ? 'window_check:passed' : 'window_check:blocked');
      store.recordAudit({
        entityType: 'release',
        entityId: rel.id,
        action: 'release:window_check',
        actorEmail: actor.email,
        beforeJson: JSON.stringify({ statusKey: prevStatus }),
        afterJson: JSON.stringify({
          allowed: windowStatus.allowed,
          reason: windowStatus.reason,
          timezone: windowStatus.timezone,
          localDateTime: windowStatus.localDateTime,
          nextAllowedStartLocal: windowStatus.nextAllowedStartLocal,
        }),
      });
      if (!windowStatus.allowed) {
        const hasBlockedStatus = store.state.workflowStatuses.some(
          (s) => s.workflowId === rel.workflowId && s.statusKey === 'window_blocked',
        );
        if (hasBlockedStatus) {
          rel.statusKey = 'window_blocked';
        }
        store.recordAudit({
          entityType: 'release',
          entityId: rel.id,
          action: 'release:transition',
          actorEmail: actor.email,
          beforeJson: JSON.stringify({ statusKey: prevStatus }),
          afterJson: JSON.stringify({
            transitionKey: transition.transitionKey,
            statusKey: rel.statusKey,
            executedActions,
            reason: windowStatus.reason,
            nextAllowedStartLocal: windowStatus.nextAllowedStartLocal,
          }),
        });
        await store.persist();
        return c.json({
          release: enrichRelease(store, rel, actor.email),
          executedActions,
          windowCheck: windowStatus,
        });
      }

      // Auto-advance past window_check to the next forward status (e.g. deploying)
      const nextForward = store.state.workflowTransitions
        .filter((t) => t.workflowId === rel.workflowId)
        .filter((t) =>
          t.fromStatusKey
            .split(',')
            .map((s) => s.trim())
            .includes('window_check'),
        )
        .filter((t) => t.toStatusKey !== 'window_blocked' && t.toStatusKey !== 'terminated' && t.transitionKey !== 'terminate')
        .sort((a, b) => a.displayOrder - b.displayOrder)[0];

      if (nextForward) {
        rel.statusKey = nextForward.toStatusKey;
        rel.updatedAt = Date.now();
        effectiveTransition = nextForward;
        executedActions.push(`auto_transition:${nextForward.transitionKey}`);
      }
    }

    const actions = safeJsonParse<RuleAction[]>(effectiveTransition.actionsJson, []);
    const targetStatus = store.state.workflowStatuses.find(
      (s) => s.workflowId === rel.workflowId && s.statusKey === rel.statusKey,
    );
    const onEnterActions = safeJsonParse<RuleAction[]>(targetStatus?.onEnterActionsJson, []);
    const allActions = [...actions, ...onEnterActions];

    // Deduplicate deploy/rollback actions in a single transition
    let didDeploy = false;
    let didRollback = false;
    const releaseItems = store.state.releaseItems.filter((ri) => ri.releaseId === rel.id);

    for (const action of allActions) {
      if (action.type === 'assign') {
        rel.assigneeEmail = action.target;
        executedActions.push(`assign:${action.target}`);
      } else if (action.type === 'notify') {
        const result = await dispatchNotification(
          store,
          `[${rel.releaseKey}] ${transition.name}`,
          `${rel.title} moved from ${prevStatus} → ${rel.statusKey} by ${actor.email}. ${action.template}`,
          action.recipients ?? [],
          action.channel ?? 'in-app',
          { notifyGroupId: action.notifyGroupId, systemId: rel.systemId },
        );
        executedActions.push(`notify:${result.channelLabel}`);
      } else if (action.type === 'deploy' && !didDeploy) {
        didDeploy = true;
        const targetEnv = action.env ?? rel.envKey;
        if (rel.workflowId === 'wf-env-vars') {
          const allChanges = safeJsonParse<EnvChangeInput[]>(rel.envChangesJson, []);
          const envScopedChanges = allChanges.filter((ch) => ch.envKey === targetEnv);
          const singleServiceId = releaseItems[0]?.serviceId ?? '';
          for (const ch of envScopedChanges) {
            if (!singleServiceId) continue;
            const scope = 'service' as const;
            const scopeId = singleServiceId;
            const existingIdx = store.state.envVars.findIndex(
              (ev) => ev.scope === scope && ev.scopeId === scopeId && ev.envKey === ch.envKey && ev.key === ch.key,
            );
            if (ch.op === 'delete') {
              if (existingIdx !== -1) {
                store.state.envVars.splice(existingIdx, 1);
                executedActions.push(`env:delete:${ch.envKey}:${ch.key}`);
              }
            } else {
              const encrypted = await store.encryptValue(ch.value);
              const nowTs = Date.now();
              if (existingIdx !== -1) {
                const ev = store.state.envVars[existingIdx]!;
                ev.valueEncrypted = encrypted;
                ev.isSecret = ch.isSecret;
                ev.updatedBy = actor.email;
                ev.updatedAt = nowTs;
                executedActions.push(`env:update:${ch.envKey}:${ch.key}`);
              } else {
                store.state.envVars.push({
                  id: crypto.randomUUID(),
                  scope,
                  scopeId,
                  envKey: ch.envKey,
                  key: ch.key,
                  valueEncrypted: encrypted,
                  isSecret: ch.isSecret,
                  updatedBy: actor.email,
                  updatedAt: nowTs,
                });
                executedActions.push(`env:create:${ch.envKey}:${ch.key}`);
              }
            }
          }
        }
        let allDeploySucceeded = true;
        for (const item of releaseItems) {
          try {
            const deployResult = await executeItemDeploy(
              store,
              rel.id,
              item.serviceId,
              targetEnv,
              item.targetVersion,
              actor.email,
              false,
            );
            if (deployResult.run.status !== 'succeeded') {
              allDeploySucceeded = false;
            }
          } catch (err) {
            allDeploySucceeded = false;
            executedActions.push(`deploy:error:${err instanceof Error ? err.message : 'unknown'}`);
          }
        }
        executedActions.push(allDeploySucceeded ? 'deploy:succeeded' : 'deploy:failed');

        if (allDeploySucceeded) {
          const skipTargets = new Set(['failed', 'rolled_back', 'rejected', 'terminated', 'conflict']);
          const nextAfterDeploy = store.state.workflowTransitions
            .filter((t) => t.workflowId === rel.workflowId)
            .filter((t) =>
              t.fromStatusKey
                .split(',')
                .map((s) => s.trim())
                .includes(rel.statusKey),
            )
            .filter((t) => !skipTargets.has(t.toStatusKey) && t.transitionKey !== 'terminate' && t.transitionKey !== 'rollback')
            .sort((a, b) => a.displayOrder - b.displayOrder)[0];

          if (nextAfterDeploy) {
            rel.statusKey = nextAfterDeploy.toStatusKey;
            rel.updatedAt = Date.now();
            executedActions.push(`auto_transition:${nextAfterDeploy.transitionKey}`);
            const postStatus = store.state.workflowStatuses.find(
              (s) => s.workflowId === rel.workflowId && s.statusKey === rel.statusKey,
            );
            const postEnterActions = safeJsonParse<RuleAction[]>(postStatus?.onEnterActionsJson, []);
            for (const postAction of postEnterActions) {
              if (postAction.type === 'notify') {
                const result = await dispatchNotification(
                  store,
                  `[${rel.releaseKey}] ${nextAfterDeploy.name}`,
                  `${rel.title} moved to ${rel.statusKey} after ${targetEnv} deploy succeeded. ${postAction.template}`,
                  postAction.recipients ?? [],
                  postAction.channel ?? 'in-app',
                  { notifyGroupId: postAction.notifyGroupId, systemId: rel.systemId },
                );
                executedActions.push(`notify:${result.channelLabel}`);
              }
            }
          }
        } else {
          const hasFailedStatus = store.state.workflowStatuses.some(
            (s) => s.workflowId === rel.workflowId && s.statusKey === 'failed',
          );
          rel.statusKey = hasFailedStatus ? 'failed' : 'rolled_back';
          rel.updatedAt = Date.now();
          executedActions.push(`auto_transition:${rel.statusKey}`);
        }
      } else if (action.type === 'rollback' && !didRollback) {
        didRollback = true;
        for (const item of releaseItems) {
          const rollbackVersion = item.previousVersion || item.targetVersion;
          await executeItemDeploy(store, rel.id, item.serviceId, action.env ?? rel.envKey, rollbackVersion, actor.email, true);
        }
        executedActions.push('rollback');
      }
    }

    store.recordAudit({
      entityType: 'release',
      entityId: rel.id,
      action: `transition:${transition.transitionKey}`,
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ statusKey: prevStatus }),
      afterJson: JSON.stringify({ statusKey: rel.statusKey, comment: parsed.data.comment ?? null, executedActions }),
    });
    await store.persist();

    return c.json({
      release: enrichRelease(store, rel, actor.email),
      executedActions,
    });
  });

  // -------------------------------------------------------------------------
  // Deployments, Logs, Snapshots & Rollbacks
  // -------------------------------------------------------------------------

  app.get('/api/deployments', (c) => {
    const { state } = c.get('store');
    const releaseId = c.req.query('releaseId');
    const list = state.deploymentRuns
      .filter((d) => (!releaseId ? true : d.releaseId === releaseId))
      .map((d) => {
        const service = state.services.find((s) => s.id === d.serviceId);
        const rel = state.releases.find((r) => r.id === d.releaseId);
        return {
          ...d,
          serviceSlug: service?.slug ?? d.serviceId,
          serviceName: service?.name ?? d.serviceId,
          releaseKey: rel?.releaseKey ?? d.releaseId,
        };
      });
    return c.json({ deployments: list });
  });

  app.get('/api/deployments/:id/logs', async (c) => {
    const store = c.get('store');
    const run = store.state.deploymentRuns.find((d) => d.id === c.req.param('id'));
    if (!run) return c.json({ error: 'Deployment not found' }, 404);
    const logs = run.logR2Key ? await store.getArtifact(run.logR2Key) : null;
    return c.json({ id: run.id, logKey: run.logR2Key, logs: logs ?? '' });
  });

  app.get('/api/deployments/:id/snapshot', async (c) => {
    const store = c.get('store');
    const run = store.state.deploymentRuns.find((d) => d.id === c.req.param('id'));
    if (!run) return c.json({ error: 'Deployment not found' }, 404);
    const snapshot = run.snapshotR2Key ? await store.getArtifact(run.snapshotR2Key) : null;
    return c.json({ id: run.id, snapshotKey: run.snapshotR2Key, snapshot: snapshot ? safeJsonParse(snapshot, null) : null });
  });

  app.post('/api/deployments/:id/rollback', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const run = store.state.deploymentRuns.find((d) => d.id === c.req.param('id'));
    if (!run) return c.json({ error: 'Deployment not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { targetVersion?: string };
    const relItem = store.state.releaseItems.find((ri) => ri.releaseId === run.releaseId && ri.serviceId === run.serviceId);
    const targetVersion = body.targetVersion || relItem?.previousVersion || run.version;
    const result = await executeItemDeploy(store, run.releaseId, run.serviceId, run.envKey, targetVersion, actor.email, true);
    await store.persist();
    return c.json(result, 201);
  });

  app.post('/api/deployments/simulate', async (c) => {
    const body = (await c.req.json()) as {
      serviceSlug: string;
      envKey: string;
      version: string;
    };
    const result = await simDeploy.deploy({
      deploymentId: crypto.randomUUID(),
      serviceSlug: body.serviceSlug,
      envKey: body.envKey,
      version: body.version,
      envVars: { LOG_LEVEL: 'info' },
    });
    return c.json(result);
  });

  // -------------------------------------------------------------------------
  // Audit Logs, Notifications & Integrations
  // -------------------------------------------------------------------------

  app.get('/api/audit-logs', (c) => {
    const entityType = c.req.query('entityType');
    const limit = Math.min(Number(c.req.query('limit') ?? 100), 200);
    const logs = c.get('store').state.auditLogs
      .filter((l) => (!entityType ? true : l.entityType === entityType))
      .slice(0, limit);
    return c.json({ auditLogs: logs });
  });

  app.get('/api/notifications', (c) => {
    return c.json({ notifications: c.get('store').state.notifications });
  });

  app.get('/api/integrations', (c) => {
    const { state } = c.get('store');
    return c.json({
      integrations: state.integrations.map((i) => ({
        id: i.id,
        kind: i.kind,
        provider: i.provider,
        name: i.name,
        enabled: i.enabled,
        createdAt: i.createdAt,
      })),
    });
  });

  app.post('/api/integrations', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const parsed = createIntegrationSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    const item = {
      id: crypto.randomUUID(),
      kind: parsed.data.kind,
      provider: parsed.data.provider,
      name: parsed.data.name,
      configEncryptedJson: await store.encryptValue(JSON.stringify(parsed.data.config)),
      enabled: parsed.data.enabled,
      createdAt: Date.now(),
    };
    store.state.integrations.push(item);
    store.recordAudit({
      entityType: 'integration',
      entityId: item.id,
      action: 'integration:create',
      actorEmail: actor.email,
      beforeJson: null,
      afterJson: JSON.stringify({ kind: item.kind, provider: item.provider, name: item.name, enabled: item.enabled }),
    });
    await store.persist();
    return c.json({ id: item.id, kind: item.kind, provider: item.provider, name: item.name, enabled: item.enabled, createdAt: item.createdAt }, 201);
  });

  app.patch('/api/integrations/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const item = store.state.integrations.find((i) => i.id === c.req.param('id'));
    if (!item) return c.json({ error: 'Integration not found' }, 404);
    const parsed = updateIntegrationSchema.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
    if (parsed.data.name !== undefined) item.name = parsed.data.name;
    if (parsed.data.enabled !== undefined) item.enabled = parsed.data.enabled;
    if (parsed.data.config !== undefined) {
      item.configEncryptedJson = await store.encryptValue(JSON.stringify(parsed.data.config));
    }
    await store.persist();
    return c.json({ id: item.id, kind: item.kind, provider: item.provider, name: item.name, enabled: item.enabled, createdAt: item.createdAt });
  });

  app.delete('/api/integrations/:id', async (c) => {
    const actor = requireActor(c);
    if (!actor) return c.json({ error: 'Unauthorized' }, 401);
    const store = c.get('store');
    const idx = store.state.integrations.findIndex((i) => i.id === c.req.param('id'));
    if (idx === -1) return c.json({ error: 'Integration not found' }, 404);
    const [removed] = store.state.integrations.splice(idx, 1);
    store.recordAudit({
      entityType: 'integration',
      entityId: removed!.id,
      action: 'integration:delete',
      actorEmail: actor.email,
      beforeJson: JSON.stringify({ name: removed!.name, provider: removed!.provider }),
      afterJson: null,
    });
    await store.persist();
    return c.json({ ok: true });
  });

  return app;
}

const app = createApp();
export default app;
