import { describe, expect, it } from 'vitest';
import { createApp } from './index';

describe('fluxa-api health & rules endpoints', () => {
  it('returns healthy status from /api/health', async () => {
    const app = createApp();
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; service: string };
    expect(data.ok).toBe(true);
    expect(data.service).toBe('fluxa-api');
  });

  it('evaluates declarative JSON rule via /api/rules/evaluate', async () => {
    const app = createApp();
    const res = await app.request('/api/rules/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        condition: {
          all: [{ inSystemRole: 'tech_lead' }, { neq: ['$operator', '$reporter'] }],
        },
        context: {
          operator: 'bob@fluxa.dev',
          reporter: 'bob@fluxa.dev',
          owner: 'carol@fluxa.dev',
          isSysAdmin: false,
          globalRoles: [],
          systemRoles: ['tech_lead'],
          vars: {},
        },
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { allowed: boolean };
    expect(data.allowed).toBe(false);
  });
});

describe('fluxa-api end-to-end IDP flows', () => {
  async function demoLogin(app: ReturnType<typeof createApp>, email: string) {
    const res = await app.request('/api/auth/demo-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { token: string };
    return data.token;
  }

  it('supports user registration and password login', async () => {
    const app = createApp();
    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'newdev@fluxa.dev',
        displayName: 'New Dev',
        password: 'secure-password-123',
      }),
    });
    expect(reg.status).toBe(201);
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'newdev@fluxa.dev', password: 'secure-password-123' }),
    });
    expect(login.status).toBe(200);
    const { token } = (await login.json()) as { token: string };

    const me = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(me.status).toBe(200);
  });

  it('enforces layered env inheritance and secret redaction', async () => {
    const app = createApp();
    const leadToken = await demoLogin(app, 'lead@fluxa.dev');

    const res = await app.request('/api/services/svc-checkout-api/resolved-env?envKey=prod', {
      headers: { Authorization: `Bearer ${leadToken}` },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      vars: Array<{ key: string; value: string; source: string; isSecret: boolean }>;
    };
    const logLevel = data.vars.find((v) => v.key === 'LOG_LEVEL');
    expect(logLevel?.value).toBe('warn');
    expect(logLevel?.source).toBe('service');

    const stripe = data.vars.find((v) => v.key === 'STRIPE_API_KEY');
    expect(stripe?.isSecret).toBe(true);
    expect(stripe?.value).toBe('********');
    expect(stripe?.source).toBe('system');
  });

  it('executes full release workflow with Staging, QA gate, Tech Leader approval, deploy snapshot, and rollback', async () => {
    const app = createApp();
    const devToken = await demoLogin(app, 'dev@fluxa.dev');
    const qaToken = await demoLogin(app, 'qa@fluxa.dev');
    const leadToken = await demoLogin(app, 'lead@fluxa.dev');

    // QA CANNOT create a release
    const qaCreate = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-golden-path',
        envKey: 'prod',
        title: 'QA should be blocked',
        description: '',
        services: [{ serviceId: 'svc-checkout-api', targetVersion: 'v1.4.0' }],
      }),
    });
    expect(qaCreate.status).toBe(403);

    // Dev creates release with ccTo
    const createRes = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-golden-path',
        envKey: 'prod',
        title: 'Checkout v1.4.0 rollout',
        description: 'End-to-end test release',
        ccTo: 'qa@fluxa.dev, lead@fluxa.dev',
        services: [{ serviceId: 'svc-ledger-worker', targetVersion: 'v2.0.0' }],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      statusKey: string;
      ccTo: string;
      items: Array<{ stagingPrevVersion: string; prodPrevVersion: string }>;
      history: Array<{ action: string }>;
    };
    expect(created.statusKey).toBe('draft');
    expect(created.ccTo).toBe('qa@fluxa.dev, lead@fluxa.dev');
    expect(created.items[0]).toHaveProperty('stagingPrevVersion');
    expect(created.items[0]).toHaveProperty('prodPrevVersion');
    expect(created.history.some((h) => h.action === 'release:create')).toBe(true);

    // Dev clicks Start -> conflict check passes -> staging deploy succeeds -> auto-advances to qa_review
    const startStep = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'start' }),
    });
    expect(startStep.status).toBe(200);
    const startData = (await startStep.json()) as { release: { statusKey: string } };
    expect(startData.release.statusKey).toBe('qa_review');

    // Dev cannot QA approve
    const devQaApprove = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'qa_approve' }),
    });
    expect(devQaApprove.status).toBe(403);

    // QA approves QA gate
    const qaApprove = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
      body: JSON.stringify({ transitionKey: 'qa_approve' }),
    });
    expect(qaApprove.status).toBe(200);

    // Dev cannot self-approve prod
    const selfApprove = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'approve' }),
    });
    expect(selfApprove.status).toBe(403);

    // Tech Leader approves prod
    const approveRes = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
      body: JSON.stringify({ transitionKey: 'approve' }),
    });
    expect(approveRes.status).toBe(200);

    // Deploy prod triggers artifact snapshot & log creation
    const deployRes = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
      body: JSON.stringify({ transitionKey: 'deploy' }),
    });
    expect(deployRes.status).toBe(200);
    const deployData = (await deployRes.json()) as {
      release: { deployments: Array<{ id: string; status: string }> };
    };
    const run = deployData.release.deployments[0];
    expect(run?.status).toBe('succeeded');

    // Snapshot & logs are readable
    const logsRes = await app.request(`/api/deployments/${run!.id}/logs`);
    expect(logsRes.status).toBe(200);
    const snapRes = await app.request(`/api/deployments/${run!.id}/snapshot`);
    expect(snapRes.status).toBe(200);

    // Rollback restores previous version
    const rbRes = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
      body: JSON.stringify({ transitionKey: 'rollback' }),
    });
    expect(rbRes.status).toBe(200);

    // Dashboard summary supports 7d and 30d buckets
    const stats7 = (await (await app.request('/api/dashboard/summary?range=7d')).json()) as { releaseStats: unknown[] };
    const stats30 = (await (await app.request('/api/dashboard/summary?range=30d')).json()) as { releaseStats: unknown[] };
    expect(stats7.releaseStats.length).toBe(7);
    expect(stats30.releaseStats.length).toBe(30);

    // Verify release history endpoint includes creation & transitions
    const histRes = await app.request(`/api/releases/${created.id}/history`);
    expect(histRes.status).toBe(200);
    const histData = (await histRes.json()) as { history: Array<{ action: string; actorName: string }> };
    expect(histData.history.length).toBeGreaterThanOrEqual(4);
    expect(histData.history.some((h) => h.action === 'release:create')).toBe(true);

    // Verify audit trail recorded
    const auditRes = await app.request('/api/audit-logs');
    const auditData = (await auditRes.json()) as { auditLogs: Array<{ action: string }> };
    expect(auditData.auditLogs.some((l) => l.action === 'deploy:rollback')).toBe(true);
  });

  it('enforces conflict detection rules (duplicate service, version downgrade, earlier pending release) and editable ccTo', async () => {
    const app = createApp();
    const devToken = await demoLogin(app, 'dev@fluxa.dev');

    // 1. Duplicate service rejected on create
    const dupRes = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-golden-path',
        envKey: 'prod',
        title: 'Duplicate service test',
        description: '',
        services: [
          { serviceId: 'svc-ledger-worker', targetVersion: 'v3.0.0' },
          { serviceId: 'svc-ledger-worker', targetVersion: 'v3.0.1' },
        ],
      }),
    });
    expect(dupRes.status).toBe(409);

    // 2. Version downgrade flagged and blocks staging deploy
    const lowVer = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-golden-path',
        envKey: 'prod',
        title: 'Downgrade test',
        description: '',
        ccTo: 'ops@fluxa.dev',
        services: [{ serviceId: 'svc-ledger-worker', targetVersion: 'v0.0.1' }],
      }),
    });
    expect(lowVer.status).toBe(201);
    const lowRel = (await lowVer.json()) as { id: string; conflictCheck: { passed: boolean; issues: Array<{ rule: string }> } | null };
    expect(lowRel.conflictCheck).toBeNull();

    // Start -> conflict check runs and auto-transitions to 'conflict' status on failure
    const toCheck = await app.request(`/api/releases/${lowRel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'start' }),
    });
    expect(toCheck.status).toBe(200);
    const toCheckData = (await toCheck.json()) as {
      release: { statusKey: string; conflictCheck: { passed: boolean; issues: Array<{ rule: string }> } };
    };
    expect(toCheckData.release.statusKey).toBe('conflict');
    expect(toCheckData.release.conflictCheck.passed).toBe(false);
    expect(toCheckData.release.conflictCheck.issues.some((i) => i.rule === 'version_downgrade')).toBe(true);

    // Re-check conflicts while still downgraded -> remains in 'conflict'
    const recheck = await app.request(`/api/releases/${lowRel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'recheck_conflict' }),
    });
    expect(recheck.status).toBe(200);
    const recheckData = (await recheck.json()) as { release: { statusKey: string } };
    expect(recheckData.release.statusKey).toBe('conflict');

    // Staging deploy cannot be executed from 'conflict' status (409)
    const blocked = await app.request(`/api/releases/${lowRel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'deploy_staging' }),
    });
    expect(blocked.status).toBe(409);

    // Update ccTo via PATCH and confirm recorded in history
    const patchRes = await app.request(`/api/releases/${lowRel.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ ccTo: 'ops@fluxa.dev, qa@fluxa.dev' }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { ccTo: string; history: Array<{ action: string }> };
    expect(patched.ccTo).toBe('ops@fluxa.dev, qa@fluxa.dev');
    expect(patched.history.some((h) => h.action === 'release:update')).toBe(true);

    // 3. Earlier pending release conflict on same service (detected when clicking Start)
    const second = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-golden-path',
        envKey: 'prod',
        title: 'Later release same service',
        description: '',
        services: [{ serviceId: 'svc-ledger-worker', targetVersion: 'v9.9.9' }],
      }),
    });
    expect(second.status).toBe(201);
    const secondDraft = (await second.json()) as { id: string; conflictCheck: unknown };
    expect(secondDraft.conflictCheck).toBeNull();

    const secondStart = await app.request(`/api/releases/${secondDraft.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'start' }),
    });
    expect(secondStart.status).toBe(200);
    const secondStartData = (await secondStart.json()) as {
      release: { statusKey: string; conflictCheck: { passed: boolean; issues: Array<{ rule: string }> } };
    };
    expect(secondStartData.release.statusKey).toBe('conflict');
    expect(secondStartData.release.conflictCheck.passed).toBe(false);
    expect(secondStartData.release.conflictCheck.issues.some((i) => i.rule === 'earlier_pending_release')).toBe(true);
  });

  it('supports single-service wf-env-vars workflow applying env var CRUD across staging and prod', async () => {
    const app = createApp();
    const devToken = await demoLogin(app, 'dev@fluxa.dev');
    const qaToken = await demoLogin(app, 'qa@fluxa.dev');
    const leadToken = await demoLogin(app, 'lead@fluxa.dev');

    // Rejects multiple services on wf-env-vars
    const multiSvc = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-env-vars',
        envKey: 'prod',
        title: 'Should fail multi service',
        description: '',
        services: [
          { serviceId: 'svc-checkout-api', targetVersion: 'v1.4.0' },
          { serviceId: 'svc-ledger-worker', targetVersion: 'v1.4.0' },
        ],
        envChanges: [],
      }),
    });
    expect(multiSvc.status).toBe(400);

    // Rejects empty envChanges on wf-env-vars
    const emptyChanges = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-env-vars',
        envKey: 'prod',
        title: 'Should fail empty env changes',
        description: '',
        services: [{ serviceId: 'svc-ledger-worker', targetVersion: 'v1.4.0' }],
        envChanges: [],
      }),
    });
    expect(emptyChanges.status).toBe(400);

    // Cross-workflow conflict: svc-checkout-api has earlier pending wf-golden-path release (REL-101)
    const conflictRes = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-env-vars',
        envKey: 'prod',
        title: 'Env vars blocked by REL-101',
        description: '',
        services: [{ serviceId: 'svc-checkout-api', targetVersion: 'v1.4.0' }],
        envChanges: [
          { envKey: 'staging', scope: 'service', op: 'create', key: 'FLAG_BLOCKED', value: '1', isSecret: false },
        ],
      }),
    });
    expect(conflictRes.status).toBe(201);
    const conflictRel = (await conflictRes.json()) as { id: string };
    const conflictStart = await app.request(`/api/releases/${conflictRel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'start' }),
    });
    expect(conflictStart.status).toBe(200);
    const conflictStartData = (await conflictStart.json()) as {
      release: { statusKey: string; conflictCheck: { passed: boolean; issues: Array<{ rule: string }> } };
    };
    expect(conflictStartData.release.statusKey).toBe('conflict');
    expect(conflictStartData.release.conflictCheck.issues.some((i) => i.rule === 'earlier_pending_release')).toBe(true);

    // Create single-service env vars release on svc-ledger-worker (no earlier pending release)
    const createdRes = await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-env-vars',
        envKey: 'prod',
        title: 'Env vars update for ledger-worker',
        description: 'Add staging flag and update prod LOG_LEVEL',
        services: [{ serviceId: 'svc-ledger-worker', targetVersion: 'v1.4.0' }],
        envChanges: [
          { envKey: 'staging', scope: 'service', op: 'create', key: 'FEATURE_FLAG_X', value: 'true', isSecret: false },
          { envKey: 'prod', scope: 'service', op: 'update', key: 'LOG_LEVEL', value: 'error', isSecret: false },
        ],
      }),
    });
    expect(createdRes.status).toBe(201);
    const rel = (await createdRes.json()) as { id: string; envChanges: unknown[] };
    expect(rel.envChanges.length).toBe(2);

    // Start -> conflict check passes -> staging deploy succeeds -> applies staging FEATURE_FLAG_X -> auto-advances to qa_review
    const startRes = await app.request(`/api/releases/${rel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'start' }),
    });
    expect(startRes.status).toBe(200);
    const startData = (await startRes.json()) as { release: { statusKey: string } };
    expect(startData.release.statusKey).toBe('qa_review');

    const stgEnvRes = await app.request('/api/services/svc-ledger-worker/resolved-env?envKey=staging');
    const stgEnv = (await stgEnvRes.json()) as { vars: Array<{ key: string; value: string }> };
    expect(stgEnv.vars.find((v) => v.key === 'FEATURE_FLAG_X')?.value).toBe('true');

    // QA Approve -> Lead Approve -> Deploy Prod (auto-advances to released)
    expect((await app.request(`/api/releases/${rel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
      body: JSON.stringify({ transitionKey: 'qa_approve' }),
    })).status).toBe(200);

    expect((await app.request(`/api/releases/${rel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
      body: JSON.stringify({ transitionKey: 'approve' }),
    })).status).toBe(200);

    const deployProdRes = await app.request(`/api/releases/${rel.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
      body: JSON.stringify({ transitionKey: 'deploy' }),
    });
    expect(deployProdRes.status).toBe(200);
    const releasedData = (await deployProdRes.json()) as {
      release: {
        statusKey: string;
        deployments: Array<{ id: string; envKey: string; version: string; status: string }>;
      };
    };
    expect(releasedData.release.statusKey).toBe('released');

    const prodEnvRes = await app.request('/api/services/svc-ledger-worker/resolved-env?envKey=prod');
    const prodEnv = (await prodEnvRes.json()) as { vars: Array<{ key: string; value: string }> };
    expect(prodEnv.vars.find((v) => v.key === 'LOG_LEVEL')?.value).toBe('error');

    const stgRun = releasedData.release.deployments.find((d) => d.envKey === 'staging');
    const prodRun = releasedData.release.deployments.find((d) => d.envKey === 'prod');
    expect(stgRun?.status).toBe('succeeded');
    expect(stgRun?.version).toBe('v1.4.0');
    expect(prodRun?.status).toBe('succeeded');
    expect(prodRun?.version).toBe('v1.4.0');
    const prodSnap = (await (await app.request(`/api/deployments/${prodRun!.id}/snapshot`)).json()) as {
      snapshot: { envVars: Array<{ key: string; value: string }> };
    };
    expect(prodSnap.snapshot.envVars.find((v) => v.key === 'LOG_LEVEL')?.value).toBe('error');
  });

  it('allows only reporter to manually terminate a release from any status across all workflows', async () => {
    const app = createApp();
    const devToken = await demoLogin(app, 'dev@fluxa.dev');
    const leadToken = await demoLogin(app, 'lead@fluxa.dev');

    // Every workflow includes terminated status and wildcard terminate transition
    const wfsRes = (await (await app.request('/api/workflows')).json()) as {
      workflows: Array<{
        id: string;
        statuses: Array<{ statusKey: string }>;
        transitions: Array<{ transitionKey: string; fromStatusKey: string; toStatusKey: string }>;
      }>;
    };
    for (const wf of wfsRes.workflows) {
      expect(wf.statuses.some((s) => s.statusKey === 'terminated')).toBe(true);
      expect(wf.transitions.some((t) => t.transitionKey === 'terminate' && t.fromStatusKey === '*' && t.toStatusKey === 'terminated')).toBe(true);
    }

    // Create a release as dev (reporter)
    const created = (await (await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-golden-path',
        envKey: 'prod',
        title: 'Release to terminate',
        description: '',
        services: [{ serviceId: 'svc-ledger-worker', targetVersion: 'v2.5.0' }],
      }),
    })).json()) as { id: string };

    // Move to conflict_check first
    expect((await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'start' }),
    })).status).toBe(200);

    // Non-reporter (lead) cannot terminate
    const leadTerminate = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
      body: JSON.stringify({ transitionKey: 'terminate' }),
    });
    expect(leadTerminate.status).toBe(403);

    // Reporter (dev) can terminate from conflict_check
    const termRes = await app.request(`/api/releases/${created.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'terminate' }),
    });
    expect(termRes.status).toBe(200);
    const termData = (await termRes.json()) as {
      release: { statusKey: string; availableTransitions: Array<{ transitionKey: string }> };
    };
    expect(termData.release.statusKey).toBe('terminated');
    expect(termData.release.availableTransitions.some((t) => t.transitionKey === 'terminate')).toBe(false);

    // Terminated release must NOT block a later release on the same service
    const later = (await (await app.request('/api/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        systemId: 'sys-payments',
        workflowId: 'wf-golden-path',
        envKey: 'prod',
        title: 'Release after termination',
        description: '',
        services: [{ serviceId: 'svc-ledger-worker', targetVersion: 'v2.6.0' }],
      }),
    })).json()) as { id: string };
    const laterStart = await app.request(`/api/releases/${later.id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'start' }),
    });
    expect(laterStart.status).toBe(200);
    const laterData = (await laterStart.json()) as { release: { statusKey: string } };
    expect(laterData.release.statusKey).toBe('qa_review');
  });

  it('enforces release calendar window checks with retry and admin-only emergency force_deploy', async () => {
    const app = createApp();
    const adminToken = await demoLogin(app, 'admin@fluxa.dev');
    const leadToken = await demoLogin(app, 'lead@fluxa.dev');
    const qaToken = await demoLogin(app, 'qa@fluxa.dev');
    const devToken = await demoLogin(app, 'dev@fluxa.dev');

    // Defaults
    const getCal = await app.request('/api/calendar', {
      headers: { Authorization: `Bearer ${devToken}` },
    });
    expect(getCal.status).toBe(200);
    const calData = (await getCal.json()) as {
      config: { timezone: string; allowedWeekdays: number[]; startTime: string; endTime: string };
      status: { dateKey: string };
      canEdit: boolean;
    };
    expect(calData.config.timezone).toBe('UTC');
    expect(calData.config.allowedWeekdays).toEqual([1, 2, 3, 4, 5]);
    expect(calData.config.startTime).toBe('09:00');
    expect(calData.config.endTime).toBe('18:00');
    expect(calData.canEdit).toBe(false);

    // Non-admin cannot edit calendar
    const forbiddenPut = await app.request('/api/calendar', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({
        timezone: 'UTC',
        allowedWeekdays: [1, 2, 3, 4, 5],
        startTime: '10:00',
        endTime: '17:00',
      }),
    });
    expect(forbiddenPut.status).toBe(403);

    // Invalid timezone & startTime >= endTime rejected
    const badTz = await app.request('/api/calendar', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ timezone: 'Invalid/Zone', allowedWeekdays: [1], startTime: '09:00', endTime: '18:00' }),
    });
    expect(badTz.status).toBe(400);

    const badTime = await app.request('/api/calendar', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ timezone: 'UTC', allowedWeekdays: [1], startTime: '18:00', endTime: '09:00' }),
    });
    expect(badTime.status).toBe(400);

    const todayKey = calData.status.dateKey;

    // Block today via override
    const blockToday = await app.request(`/api/calendar/overrides/${todayKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'block' }),
    });
    expect(blockToday.status).toBe(200);
    const blockedCal = (await blockToday.json()) as { status: { allowed: boolean; nextAllowedDateKey: string | null } };
    expect(blockedCal.status.allowed).toBe(false);
    expect(blockedCal.status.nextAllowedDateKey).not.toBe(todayKey);

    async function createApprovedRelease(version: string) {
      const created = (await (
        await app.request('/api/releases', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
          body: JSON.stringify({
            systemId: 'sys-payments',
            workflowId: 'wf-golden-path',
            envKey: 'prod',
            title: `Window check ${version}`,
            description: '',
            services: [{ serviceId: 'svc-ledger-worker', targetVersion: version }],
          }),
        })
      ).json()) as { id: string };
      await app.request(`/api/releases/${created.id}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
        body: JSON.stringify({ transitionKey: 'start' }),
      });
      await app.request(`/api/releases/${created.id}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${qaToken}` },
        body: JSON.stringify({ transitionKey: 'qa_approve' }),
      });
      await app.request(`/api/releases/${created.id}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
        body: JSON.stringify({ transitionKey: 'approve' }),
      });
      return created.id;
    }

    // Release 1: blocked -> dev cannot force_deploy -> admin CAN force_deploy
    const rel1 = await createApprovedRelease('v3.0.0');
    const deployBlocked = await app.request(`/api/releases/${rel1}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'deploy' }),
    });
    expect(deployBlocked.status).toBe(200);
    const blockedData = (await deployBlocked.json()) as {
      release: { statusKey: string; windowCheck: { allowed: boolean } };
    };
    expect(blockedData.release.statusKey).toBe('window_blocked');
    expect(blockedData.release.windowCheck.allowed).toBe(false);

    const leadForce = await app.request(`/api/releases/${rel1}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${leadToken}` },
      body: JSON.stringify({ transitionKey: 'force_deploy' }),
    });
    expect(leadForce.status).toBe(403);

    const adminForce = await app.request(`/api/releases/${rel1}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ transitionKey: 'force_deploy' }),
    });
    expect(adminForce.status).toBe(200);
    const adminForceData = (await adminForce.json()) as { release: { statusKey: string } };
    expect(adminForceData.release.statusKey).toBe('released');

    // Release 2: blocked -> allow all day window -> retry_window_check succeeds
    const rel2 = await createApprovedRelease('v3.1.0');
    const deployBlocked2 = await app.request(`/api/releases/${rel2}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'deploy' }),
    });
    expect(((await deployBlocked2.json()) as { release: { statusKey: string } }).release.statusKey).toBe('window_blocked');

    // Restore today to allowed and widen hours to 00:00-23:59 so test is clock-independent
    await app.request(`/api/calendar/overrides/${todayKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'allow' }),
    });
    await app.request('/api/calendar', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        timezone: 'UTC',
        allowedWeekdays: [1, 2, 3, 4, 5],
        startTime: '00:00',
        endTime: '23:59',
      }),
    });

    const retryRes = await app.request(`/api/releases/${rel2}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
      body: JSON.stringify({ transitionKey: 'retry_window_check' }),
    });
    expect(retryRes.status).toBe(200);
    const retryData = (await retryRes.json()) as { release: { statusKey: string } };
    expect(retryData.release.statusKey).toBe('released');
  });
});
