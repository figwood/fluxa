import { useCallback, useEffect, useState } from 'react';
import { apiRequest, getStoredToken, setStoredToken } from './api';
import { WorkflowEditor, type WorkflowData } from './WorkflowEditor';

type TabKey = 'overview' | 'catalog' | 'releases' | 'config' | 'workflows' | 'governance';

interface DemoUser {
  id: string;
  email: string;
  displayName: string;
  access: { isSysAdmin: boolean; permissions: string[]; globalRoles: string[]; systemRoles: string[] };
}

interface SystemItem {
  id: string;
  code: string;
  name: string;
  description: string;
  ownerEmail: string;
  envKeys?: string[];
  notifyGroupId?: string;
  serviceCount: number;
  members: Array<{ id: string; userEmail: string; roleId: string; roleName: string }>;
}

interface EnvItem {
  id: string;
  key: string;
  name: string;
  sortOrder: number;
  requiresApproval: boolean;
  runtimeType?: 'k8s' | 'vm';
  runtimeConfigJson?: string;
}

interface ServiceItem {
  id: string;
  systemId: string;
  systemName: string;
  slug: string;
  name: string;
  repoProvider: string;
  repoRef: string;
  deployProvider: string;
  envStates: Array<{ envKey: string; activeVersion: string; healthStatus: string; lastDeployedAt: number | null }>;
}

interface EnvVarRow {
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

interface ResolvedEnvVar {
  key: string;
  value: string;
  isSecret: boolean;
  source: 'system' | 'service';
}

type WorkflowItem = WorkflowData;

interface ReleaseItem {
  id: string;
  releaseKey: string;
  systemId: string;
  systemName: string;
  workflowId: string;
  workflowName: string;
  envKey: string;
  title: string;
  description: string;
  statusKey: string;
  reporterEmail: string;
  assigneeEmail: string | null;
  items: Array<{ id: string; serviceId: string; serviceSlug: string; targetVersion: string; previousVersion: string }>;
  deployments: Array<{ id: string; serviceId: string; envKey: string; version: string; status: string; snapshotR2Key: string | null; logR2Key: string | null }>;
  availableTransitions: Array<{
    transitionKey: string;
    name: string;
    toStatusKey: string;
    requiredPermission: string;
    allowed: boolean;
    reason: string | null;
  }>;
}

interface AuditLogItem {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  actorEmail: string;
  afterJson: string | null;
  createdAt: number;
}

interface IntegrationItem {
  id: string;
  kind: 'repo' | 'deploy' | 'notifier';
  provider: string;
  name: string;
  enabled: boolean;
}

interface RoleItem {
  id: string;
  scope: string;
  name: string;
  description: string;
  permissions: Array<{ id: string; permission: string; name: string }>;
}

interface ReleaseStatBucket {
  date: string;
  label: string;
  total: number;
  released: number;
  failed: number;
}

interface DashboardSummary {
  range?: '7d' | '30d';
  systems: number;
  services: number;
  environments: number;
  releases: number;
  pendingQaReviews?: number;
  pendingApprovals: number;
  deployments: number;
  succeededDeployments: number;
  auditLogs: number;
  releaseStats?: ReleaseStatBucket[];
  recentReleases: ReleaseItem[];
  recentAuditLogs: AuditLogItem[];
}

function statusBadgeClass(status: string) {
  if (['released', 'succeeded', 'healthy', 'approved'].includes(status)) return 'badge badge-success';
  if (['pending_approval', 'deploying', 'running'].includes(status)) return 'badge badge-warning';
  if (['failed', 'rejected', 'rolled_back', 'degraded'].includes(status)) return 'badge badge-danger';
  return 'badge badge-primary';
}

function formatTime(ts?: number | null) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

export function App() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const [demoUsers, setDemoUsers] = useState<DemoUser[]>([]);
  const [currentUser, setCurrentUser] = useState<DemoUser | null>(null);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [systems, setSystems] = useState<SystemItem[]>([]);
  const [environments, setEnvironments] = useState<EnvItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [envVars, setEnvVars] = useState<EnvVarRow[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; body: string; createdAt: number }>>([]);

  // Forms & interactive states
  const [statsRange, setStatsRange] = useState<'7d' | '30d'>('7d');
  const [newSys, setNewSys] = useState({ code: '', name: '', description: '', ownerEmail: 'lead@fluxa.dev', envKeys: ['staging', 'prod'] as string[], notifyGroupId: '' });
  const [newEnv, setNewEnv] = useState({ key: '', name: '', runtimeType: 'k8s' as 'k8s' | 'vm', requiresApproval: false, runtimeConfigJson: '{}' });
  const [newSvc, setNewSvc] = useState({ systemId: 'sys-payments', slug: '', name: '', repoProvider: 'github', repoRef: '' });
  const [tagsView, setTagsView] = useState<{ slug: string; tags: Array<{ name: string; commitSha: string }> } | null>(null);

  const [newRel, setNewRel] = useState({ systemId: 'sys-payments', envKey: 'prod', serviceId: 'svc-checkout-api', targetVersion: 'v1.4.0', title: '', description: '' });
  const [releaseView, setReleaseView] = useState<'list' | 'create' | 'detail'>('list');
  const [selectedReleaseId, setSelectedReleaseId] = useState<string | null>(null);
  const [releaseStatusFilter, setReleaseStatusFilter] = useState<string>('all');
  const [artifactView, setArtifactView] = useState<{ title: string; body: string } | null>(null);

  const [cfgScope, setCfgScope] = useState<'system' | 'service'>('service');
  const [cfgScopeId, setCfgScopeId] = useState('svc-checkout-api');
  const [cfgEnvKey, setCfgEnvKey] = useState('prod');
  const [cfgKey, setCfgKey] = useState('');
  const [cfgValue, setCfgValue] = useState('');
  const [cfgSecret, setCfgSecret] = useState(false);
  const [resolvedEnv, setResolvedEnv] = useState<ResolvedEnvVar[]>([]);

  const [newIntg, setNewIntg] = useState({ kind: 'notifier', provider: 'webhook', name: '', webhookUrl: '' });
  const [ruleInput, setRuleInput] = useState(
    JSON.stringify({ all: [{ inSystemRole: 'tech_leader' }, { neq: ['$operator', '$reporter'] }] }, null, 2),
  );
  const [ruleResult, setRuleResult] = useState<string>('');

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshAll = useCallback(async (overrideRange?: '7d' | '30d') => {
    const activeRange = overrideRange ?? statsRange;
    const [sum, sys, env, svc, ev, wf, rel, aud, intg, rl, nt] = await Promise.all([
      apiRequest<DashboardSummary>(`/api/dashboard/summary?range=${activeRange}`),
      apiRequest<{ systems: SystemItem[] }>('/api/systems'),
      apiRequest<{ environments: EnvItem[] }>('/api/environments'),
      apiRequest<{ services: ServiceItem[] }>('/api/services'),
      apiRequest<{ envVars: EnvVarRow[] }>('/api/env-vars'),
      apiRequest<{ workflows: WorkflowItem[] }>('/api/workflows'),
      apiRequest<{ releases: ReleaseItem[] }>('/api/releases'),
      apiRequest<{ auditLogs: AuditLogItem[] }>('/api/audit-logs?limit=50'),
      apiRequest<{ integrations: IntegrationItem[] }>('/api/integrations'),
      apiRequest<{ roles: RoleItem[] }>('/api/roles'),
      apiRequest<{ notifications: Array<{ id: string; title: string; body: string; createdAt: number }> }>('/api/notifications'),
    ]);
    setSummary(sum);
    setSystems(sys.systems);
    setEnvironments(env.environments);
    setServices(svc.services);
    setEnvVars(ev.envVars);
    setWorkflows(wf.workflows);
    setReleases(rel.releases);
    setAuditLogs(aud.auditLogs);
    setIntegrations(intg.integrations);
    setRoles(rl.roles);
    setNotifications(nt.notifications);
  }, [statsRange]);

  const loadResolvedEnv = useCallback(async (serviceId: string, envKey: string) => {
    if (!serviceId) return;
    const data = await apiRequest<{ vars: ResolvedEnvVar[] }>(`/api/services/${serviceId}/resolved-env?envKey=${envKey}`);
    setResolvedEnv(data.vars);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const demos = await apiRequest<{ users: DemoUser[] }>('/api/auth/demo-users');
        setDemoUsers(demos.users);
        if (getStoredToken()) {
          try {
            const me = await apiRequest<{ user: DemoUser }>('/api/auth/me');
            setCurrentUser(me.user);
          } catch {
            setStoredToken(null);
          }
        }
        if (!getStoredToken() && demos.users.length > 0) {
          const login = await apiRequest<{ token: string; user: DemoUser }>('/api/auth/demo-login', {
            method: 'POST',
            body: JSON.stringify({ email: 'lead@fluxa.dev' }),
          });
          setStoredToken(login.token);
          setCurrentUser(login.user);
        }
        await refreshAll();
        await loadResolvedEnv('svc-checkout-api', 'prod');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to load data', true);
      }
    })();
  }, [refreshAll, loadResolvedEnv, notify]);

  async function switchDemoUser(email: string) {
    try {
      const login = await apiRequest<{ token: string; user: DemoUser }>('/api/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setStoredToken(login.token);
      setCurrentUser(login.user);
      await refreshAll();
      notify(`Switched persona to ${login.user.displayName}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Login failed', true);
    }
  }

  async function handleCreateSystem(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/systems', { method: 'POST', body: JSON.stringify(newSys) });
      setNewSys({ code: '', name: '', description: '', ownerEmail: 'lead@fluxa.dev', envKeys: ['staging', 'prod'], notifyGroupId: '' });
      await refreshAll();
      notify('System created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creating system', true);
    }
  }

  async function handleCreateEnvironment(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/environments', { method: 'POST', body: JSON.stringify(newEnv) });
      setNewEnv({ key: '', name: '', runtimeType: 'k8s', requiresApproval: false, runtimeConfigJson: '{}' });
      await refreshAll();
      notify('Environment created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creating environment', true);
    }
  }

  async function handleCreateService(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/services', { method: 'POST', body: JSON.stringify(newSvc) });
      setNewSvc({ ...newSvc, slug: '', name: '', repoRef: '' });
      await refreshAll();
      notify('Service created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creating service', true);
    }
  }

  async function handleLoadTags(slug: string) {
    try {
      const data = await apiRequest<{ slug: string; tags: Array<{ name: string; commitSha: string }> }>(`/api/services/${slug}/tags`);
      setTagsView({ slug: data.slug, tags: data.tags });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load tags', true);
    }
  }

  async function handleCreateRelease(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await apiRequest<ReleaseItem>('/api/releases', {
        method: 'POST',
        body: JSON.stringify({
          systemId: newRel.systemId,
          workflowId: workflows[0]?.id ?? 'wf-golden-path',
          envKey: newRel.envKey,
          title: newRel.title || `${newRel.targetVersion} release`,
          description: newRel.description,
          services: [{ serviceId: newRel.serviceId, targetVersion: newRel.targetVersion }],
        }),
      });
      setNewRel({ ...newRel, title: '', description: '' });
      await refreshAll();
      setSelectedReleaseId(created.id);
      setReleaseView('detail');
      notify('Release created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create release', true);
    }
  }

  async function handleTransition(releaseId: string, transitionKey: string) {
    try {
      await apiRequest(`/api/releases/${releaseId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ transitionKey }),
      });
      await refreshAll();
      notify(`Executed transition: ${transitionKey}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Transition denied', true);
    }
  }

  async function handleViewDeploymentArtifact(id: string, type: 'logs' | 'snapshot') {
    try {
      if (type === 'logs') {
        const res = await apiRequest<{ logs: string }>(`/api/deployments/${id}/logs`);
        setArtifactView({ title: `Deployment Logs (${id.slice(0, 8)})`, body: res.logs || '(no logs)' });
      } else {
        const res = await apiRequest<{ snapshot: unknown }>(`/api/deployments/${id}/snapshot`);
        setArtifactView({ title: `Config Snapshot (${id.slice(0, 8)})`, body: JSON.stringify(res.snapshot, null, 2) });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load artifact', true);
    }
  }

  async function handleUpsertEnvVar(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/env-vars', {
        method: 'POST',
        body: JSON.stringify({
          scope: cfgScope,
          scopeId: cfgScopeId,
          envKey: cfgEnvKey,
          key: cfgKey.toUpperCase(),
          value: cfgValue,
          isSecret: cfgSecret,
        }),
      });
      setCfgKey('');
      setCfgValue('');
      setCfgSecret(false);
      await refreshAll();
      const targetSvc = cfgScope === 'service' ? cfgScopeId : services.find((s) => s.systemId === cfgScopeId)?.id;
      if (targetSvc) await loadResolvedEnv(targetSvc, cfgEnvKey);
      notify('Environment variable saved');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save env var', true);
    }
  }

  async function handleDeleteEnvVar(id: string) {
    try {
      await apiRequest(`/api/env-vars/${id}`, { method: 'DELETE' });
      await refreshAll();
      notify('Variable deleted');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete env var', true);
    }
  }

  async function handleEvalRule() {
    try {
      const condition = JSON.parse(ruleInput);
      const res = await apiRequest<{ allowed: boolean; allowedByRule: boolean; allowedByRbac: boolean }>('/api/rules/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          condition,
          context: {
            operator: currentUser?.email ?? 'dev@fluxa.dev',
            reporter: 'dev@fluxa.dev',
            owner: 'lead@fluxa.dev',
            isSysAdmin: currentUser?.access.isSysAdmin ?? false,
            globalRoles: currentUser?.access.globalRoles ?? [],
            systemRoles: currentUser?.access.systemRoles ?? [],
            vars: { env: 'prod' },
          },
        }),
      });
      setRuleResult(JSON.stringify(res, null, 2));
    } catch (err) {
      setRuleResult(err instanceof Error ? err.message : 'Invalid JSON rule');
    }
  }

  async function handleCreateIntegration(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/integrations', {
        method: 'POST',
        body: JSON.stringify({
          kind: newIntg.kind,
          provider: newIntg.provider,
          name: newIntg.name,
          config: newIntg.webhookUrl ? { webhookUrl: newIntg.webhookUrl } : {},
          enabled: true,
        }),
      });
      setNewIntg({ kind: 'notifier', provider: 'webhook', name: '', webhookUrl: '' });
      await refreshAll();
      notify('Integration added');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add integration', true);
    }
  }

  const navItems: Array<{ key: TabKey; label: string; count?: number }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'catalog', label: 'Service Catalog', count: services.length },
    { key: 'releases', label: 'Releases', count: releases.length },
    { key: 'config', label: 'Config & Secrets', count: envVars.length },
    { key: 'workflows', label: 'Workflows', count: workflows.length },
    { key: 'governance', label: 'Audit & RBAC', count: auditLogs.length },
  ];

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <img src="/fluxa-icon.jpg" alt="Fluxa" className="brand-icon" />
          <div className="brand-name">Fluxa</div>
        </div>

        <nav className="nav">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`nav-btn ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <span>{item.label}</span>
              {item.count !== undefined && <span className="muted" style={{ color: 'inherit', opacity: 0.75 }}>{item.count}</span>}
            </button>
          ))}
        </nav>
      </aside>

      <div className="main">
        <header className="topbar">
          <h1 className="topbar-title">{navItems.find((n) => n.key === tab)?.label}</h1>
          <div className="topbar-right">
            <span className="muted">Persona:</span>
            <select
              className="select"
              style={{ width: 'auto', minWidth: 190 }}
              value={currentUser?.email ?? ''}
              onChange={(e) => switchDemoUser(e.target.value)}
            >
              {demoUsers.map((u) => (
                <option key={u.email} value={u.email}>
                  {u.displayName}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={() => refreshAll()}>
              Refresh
            </button>
          </div>
        </header>

        <main className="content">
          {tab === 'overview' && (
            <>
              <section className="grid-stats">
                <div className="card">
                  <div className="stat-label">Systems</div>
                  <div className="stat-value">{summary?.systems ?? 0}</div>
                </div>
                <div className="card">
                  <div className="stat-label">Services</div>
                  <div className="stat-value">{summary?.services ?? 0}</div>
                </div>
                <div className="card">
                  <div className="stat-label">Pending QA</div>
                  <div className="stat-value" style={{ color: 'var(--primary)' }}>
                    {summary?.pendingQaReviews ?? 0}
                  </div>
                </div>
                <div className="card">
                  <div className="stat-label">Prod Approvals</div>
                  <div className="stat-value" style={{ color: 'var(--warning)' }}>
                    {summary?.pendingApprovals ?? 0}
                  </div>
                </div>
                <div className="card">
                  <div className="stat-label">Deployments</div>
                  <div className="stat-value">{summary?.deployments ?? 0}</div>
                </div>
                <div className="card">
                  <div className="stat-label">Audit Events</div>
                  <div className="stat-value">{summary?.auditLogs ?? 0}</div>
                </div>
              </section>

              <div className="card">
                <div className="card-header">
                  <div className="row">
                    <h2 className="card-title">Release Statistics</h2>
                    <div className="chart-legend">
                      <span><span className="chart-dot" style={{ background: '#4f46e5' }} />Total</span>
                      <span><span className="chart-dot" style={{ background: '#059669' }} />Released</span>
                      <span><span className="chart-dot" style={{ background: '#dc2626' }} />Failed / Rolled Back</span>
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className={`btn btn-sm ${statsRange === '7d' ? 'btn-primary' : ''}`}
                      onClick={() => { setStatsRange('7d'); refreshAll('7d'); }}
                    >
                      Last 7 Days
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${statsRange === '30d' ? 'btn-primary' : ''}`}
                      onClick={() => { setStatsRange('30d'); refreshAll('30d'); }}
                    >
                      Last 30 Days
                    </button>
                  </div>
                </div>
                {(() => {
                  const buckets = summary?.releaseStats ?? [];
                  const maxVal = Math.max(1, ...buckets.map((b) => b.total));
                  const width = Math.max(680, buckets.length * (statsRange === '7d' ? 92 : 28));
                  const height = 190;
                  const padL = 32;
                  const padB = 28;
                  const padT = 14;
                  const plotW = width - padL - 16;
                  const plotH = height - padB - padT;
                  const step = buckets.length > 0 ? plotW / buckets.length : plotW;
                  const barW = Math.max(5, Math.min(20, (step - 8) / 2));

                  return (
                    <div className="chart-wrap">
                      <svg width={width} height={height} style={{ display: 'block', minWidth: '100%' }}>
                        {[0, 0.5, 1].map((frac) => {
                          const y = padT + plotH * (1 - frac);
                          const val = Math.round(maxVal * frac);
                          return (
                            <g key={frac}>
                              <line x1={padL} y1={y} x2={width - 12} y2={y} stroke="#e2e8f0" strokeDasharray={frac === 0 ? undefined : '4 4'} />
                              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#64748b">{val}</text>
                            </g>
                          );
                        })}
                        {buckets.map((b, i) => {
                          const cx = padL + i * step + step / 2;
                          const hTotal = (b.total / maxVal) * plotH;
                          const hRel = (b.released / maxVal) * plotH;
                          const hFail = (b.failed / maxVal) * plotH;
                          const showTick = statsRange === '7d' || i % 3 === 0 || i === buckets.length - 1;
                          return (
                            <g key={b.date}>
                              <title>{`${b.date}: ${b.total} total, ${b.released} released, ${b.failed} failed/rolled back`}</title>
                              {b.total > 0 && (
                                <rect x={cx - barW - 1} y={padT + plotH - hTotal} width={barW} height={Math.max(2, hTotal)} rx={2} fill="#4f46e5" />
                              )}
                              {b.released > 0 && (
                                <rect x={cx + 1} y={padT + plotH - hRel} width={barW} height={Math.max(2, hRel)} rx={2} fill="#059669" />
                              )}
                              {b.failed > 0 && (
                                <rect x={cx + 1} y={padT + plotH - hRel - hFail} width={barW} height={Math.max(2, hFail)} rx={2} fill="#dc2626" />
                              )}
                              {showTick && (
                                <text x={cx} y={height - 8} textAnchor="middle" fontSize="10" fill="#64748b">{b.label}</text>
                              )}
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  );
                })()}
              </div>

              <div className="grid-2">
                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">Recent Releases</h2>
                    <button type="button" className="btn btn-sm" onClick={() => setTab('releases')}>
                      Open Releases
                    </button>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Key</th>
                          <th>Title</th>
                          <th>Env</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {releases.slice(0, 6).map((r) => (
                          <tr key={r.id}>
                            <td className="mono">{r.releaseKey}</td>
                            <td>{r.title}</td>
                            <td><span className="badge">{r.envKey}</span></td>
                            <td><span className={statusBadgeClass(r.statusKey)}>{r.statusKey}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">Recent Audit Activity</h2>
                    <button type="button" className="btn btn-sm" onClick={() => setTab('governance')}>
                      View All
                    </button>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Action</th>
                          <th>Actor</th>
                          <th>Entity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.slice(0, 6).map((a) => (
                          <tr key={a.id}>
                            <td className="mono">{a.action}</td>
                            <td>{a.actorEmail}</td>
                            <td className="muted">{a.entityType}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'catalog' && (
            <>
              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Systems (Projects)</h2>
                </div>
                <form className="form-grid" onSubmit={handleCreateSystem} style={{ marginBottom: 14 }}>
                  <div className="field">
                    <label>Code</label>
                    <input className="input mono" placeholder="pay" value={newSys.code} onChange={(e) => setNewSys({ ...newSys, code: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Name</label>
                    <input className="input" placeholder="Payments Platform" value={newSys.name} onChange={(e) => setNewSys({ ...newSys, name: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Owner Email</label>
                    <input className="input" type="email" value={newSys.ownerEmail} onChange={(e) => setNewSys({ ...newSys, ownerEmail: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Slack / Notify Group ID</label>
                    <input className="input mono" placeholder="S07PAYMENTS" value={newSys.notifyGroupId} onChange={(e) => setNewSys({ ...newSys, notifyGroupId: e.target.value })} />
                  </div>
                  <button type="submit" className="btn btn-primary">Add System</button>
                </form>
                <div className="row" style={{ marginBottom: 14 }}>
                  <span className="muted">Environments for new system:</span>
                  {environments.map((env) => {
                    const checked = newSys.envKeys.includes(env.key);
                    return (
                      <label key={env.key} className="row" style={{ cursor: 'pointer', fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewSys((prev) => ({
                              ...prev,
                              envKeys: checked ? prev.envKeys.filter((k) => k !== env.key) : [...prev.envKeys, env.key],
                            }))
                          }
                        />
                        <span>{env.key} ({env.runtimeType ?? 'k8s'})</span>
                      </label>
                    );
                  })}
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Code</th>
                        <th>Name</th>
                        <th>Owner</th>
                        <th>Environments</th>
                        <th>Notify Group</th>
                        <th>Services</th>
                        <th>Members</th>
                      </tr>
                    </thead>
                    <tbody>
                      {systems.map((sys) => (
                        <tr key={sys.id}>
                          <td className="mono" style={{ fontWeight: 700 }}>{sys.code}</td>
                          <td>
                            <strong>{sys.name}</strong>
                            <div className="muted">{sys.description}</div>
                          </td>
                          <td>{sys.ownerEmail}</td>
                          <td>
                            <div className="row">
                              {(sys.envKeys ?? []).length === 0 && <span className="muted">—</span>}
                              {(sys.envKeys ?? []).map((ek) => <span key={ek} className="badge">{ek}</span>)}
                            </div>
                          </td>
                          <td className="mono muted">{sys.notifyGroupId || '—'}</td>
                          <td>{sys.serviceCount}</td>
                          <td>
                            <div className="row">
                              {sys.members.map((m) => (
                                <span key={m.id} className="badge">{m.userEmail}: {m.roleName}</span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Environments (Kubernetes / VM)</h2>
                </div>
                <form className="form-grid" onSubmit={handleCreateEnvironment} style={{ marginBottom: 14 }}>
                  <div className="field">
                    <label>Key</label>
                    <input className="input mono" placeholder="prod-vm" value={newEnv.key} onChange={(e) => setNewEnv({ ...newEnv, key: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Name</label>
                    <input className="input" placeholder="Production VM" value={newEnv.name} onChange={(e) => setNewEnv({ ...newEnv, name: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Runtime</label>
                    <select className="select" value={newEnv.runtimeType} onChange={(e) => setNewEnv({ ...newEnv, runtimeType: e.target.value as 'k8s' | 'vm' })}>
                      <option value="k8s">Kubernetes (k8s)</option>
                      <option value="vm">Virtual Machine (vm)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Config JSON</label>
                    <input className="input mono" placeholder='{"cluster":"prod-k8s","namespace":"default"}' value={newEnv.runtimeConfigJson} onChange={(e) => setNewEnv({ ...newEnv, runtimeConfigJson: e.target.value })} />
                  </div>
                  <div className="field">
                    <label className="row" style={{ cursor: 'pointer', paddingBottom: 8 }}>
                      <input type="checkbox" checked={newEnv.requiresApproval} onChange={(e) => setNewEnv({ ...newEnv, requiresApproval: e.target.checked })} />
                      <span>Requires Approval</span>
                    </label>
                  </div>
                  <button type="submit" className="btn btn-primary">Add Environment</button>
                </form>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Key</th>
                        <th>Name</th>
                        <th>Runtime</th>
                        <th>Approval</th>
                        <th>Target Config</th>
                      </tr>
                    </thead>
                    <tbody>
                      {environments.map((env) => (
                        <tr key={env.id}>
                          <td className="mono">{env.key}</td>
                          <td>{env.name}</td>
                          <td><span className={`badge ${env.runtimeType === 'vm' ? 'badge-warning' : 'badge-primary'}`}>{env.runtimeType === 'vm' ? 'VM' : 'K8s'}</span></td>
                          <td>{env.requiresApproval ? 'Required' : 'No'}</td>
                          <td className="mono muted">{env.runtimeConfigJson ?? '{}'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Services &amp; Git Repositories</h2>
                </div>
                <form className="form-grid" onSubmit={handleCreateService} style={{ marginBottom: 14 }}>
                  <div className="field">
                    <label>System</label>
                    <select className="select" value={newSvc.systemId} onChange={(e) => setNewSvc({ ...newSvc, systemId: e.target.value })}>
                      {systems.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Slug</label>
                    <input className="input mono" placeholder="invoice-api" value={newSvc.slug} onChange={(e) => setNewSvc({ ...newSvc, slug: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Name</label>
                    <input className="input" placeholder="Invoice API" value={newSvc.name} onChange={(e) => setNewSvc({ ...newSvc, name: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Git Provider</label>
                    <select className="select" value={newSvc.repoProvider} onChange={(e) => setNewSvc({ ...newSvc, repoProvider: e.target.value })}>
                      <option value="github">github</option>
                      <option value="gitlab">gitlab</option>
                      <option value="simulated">simulated</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Git Repository URL</label>
                    <input className="input mono" placeholder="https://github.com/org/repo" value={newSvc.repoRef} onChange={(e) => setNewSvc({ ...newSvc, repoRef: e.target.value })} />
                  </div>
                  <button type="submit" className="btn btn-primary">Add Service</button>
                </form>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th>System</th>
                        <th>Git Repository</th>
                        <th>Active Versions</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {services.map((svc) => (
                        <tr key={svc.id}>
                          <td>
                            <strong>{svc.name}</strong>
                            <div className="mono muted">{svc.slug}</div>
                          </td>
                          <td>{svc.systemName}</td>
                          <td>
                            <span className="badge" style={{ marginRight: 6 }}>{svc.repoProvider}</span>
                            <span className="mono muted">{svc.repoRef || '—'}</span>
                          </td>
                          <td>
                            <div className="row">
                              {svc.envStates.length === 0 && <span className="muted">No deploys yet</span>}
                              {svc.envStates.map((st) => (
                                <span key={st.envKey} className={statusBadgeClass(st.healthStatus)}>
                                  {st.envKey}: {st.activeVersion}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td>
                            <button type="button" className="btn btn-sm" onClick={() => handleLoadTags(svc.slug)}>
                              List Tags
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {tagsView && (
                  <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <strong>Tags for {tagsView.slug}</strong>
                      <button type="button" className="btn btn-sm" onClick={() => setTagsView(null)}>Close</button>
                    </div>
                    <div className="row" style={{ marginTop: 8 }}>
                      {tagsView.tags.map((t) => (
                        <span key={t.name} className="badge badge-primary mono">{t.name} ({t.commitSha})</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'releases' && (() => {
            const filteredReleases = releaseStatusFilter === 'all'
              ? releases
              : releases.filter((r) => r.statusKey === releaseStatusFilter);
            const selectedRelease = releases.find((r) => r.id === selectedReleaseId) ?? null;
            const isQaOnly = Boolean(
              currentUser &&
                !currentUser.access.isSysAdmin &&
                !currentUser.access.permissions.includes('*') &&
                !currentUser.access.permissions.includes('release:create'),
            );

            if (releaseView === 'create') {
              return (
                <div className="card">
                  <div className="card-header">
                    <div className="row">
                      <button type="button" className="btn btn-sm" onClick={() => setReleaseView('list')}>
                        ← Back to Releases
                      </button>
                      <h2 className="card-title">Create Release</h2>
                    </div>
                  </div>
                  <form onSubmit={handleCreateRelease} style={{ maxWidth: 760 }}>
                    <div className="form-grid">
                      <div className="field">
                        <label>System (Project)</label>
                        <select className="select" value={newRel.systemId} onChange={(e) => setNewRel({ ...newRel, systemId: e.target.value })}>
                          {systems.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
                        </select>
                      </div>
                      <div className="field">
                        <label>Service</label>
                        <select className="select" value={newRel.serviceId} onChange={(e) => setNewRel({ ...newRel, serviceId: e.target.value })}>
                          {services.map((s) => <option key={s.id} value={s.id}>{s.slug}</option>)}
                        </select>
                      </div>
                      <div className="field">
                        <label>Target Environment</label>
                        <select className="select" value={newRel.envKey} onChange={(e) => setNewRel({ ...newRel, envKey: e.target.value })}>
                          {environments.map((ev) => <option key={ev.key} value={ev.key}>{ev.key} ({ev.runtimeType ?? 'k8s'})</option>)}
                        </select>
                      </div>
                      <div className="field">
                        <label>Target Version</label>
                        <input className="input mono" value={newRel.targetVersion} onChange={(e) => setNewRel({ ...newRel, targetVersion: e.target.value })} required />
                      </div>
                    </div>
                    <div className="field" style={{ marginTop: 14 }}>
                      <label>Title</label>
                      <input className="input" placeholder="Release summary" value={newRel.title} onChange={(e) => setNewRel({ ...newRel, title: e.target.value })} required />
                    </div>
                    <div className="field" style={{ marginTop: 14 }}>
                      <label>Description</label>
                      <textarea className="textarea" style={{ fontFamily: 'inherit', minHeight: 120 }} placeholder="Changes, migration notes, and rollout plan" value={newRel.description} onChange={(e) => setNewRel({ ...newRel, description: e.target.value })} />
                    </div>
                    <div className="row" style={{ marginTop: 18 }}>
                      <button type="submit" className="btn btn-primary" disabled={isQaOnly}>Create Release</button>
                      <button type="button" className="btn" onClick={() => setReleaseView('list')}>Cancel</button>
                      {isQaOnly && <span className="muted">Your current role (QA) cannot create releases.</span>}
                    </div>
                  </form>
                </div>
              );
            }

            if (releaseView === 'detail' && selectedRelease) {
              return (
                <>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <button type="button" className="btn btn-sm" onClick={() => setReleaseView('list')}>
                      ← Back to Releases
                    </button>
                    <div className="row">
                      <span className="mono" style={{ fontWeight: 700, color: 'var(--primary)' }}>{selectedRelease.releaseKey}</span>
                      <span className={statusBadgeClass(selectedRelease.statusKey)}>{selectedRelease.statusKey}</span>
                    </div>
                  </div>

                  <div className="detail-layout">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div className="card">
                        <h2 style={{ margin: '0 0 8px', fontSize: 22 }}>{selectedRelease.title}</h2>
                        <p className="muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                          {selectedRelease.description || 'No description provided.'}
                        </p>
                      </div>

                      <div className="card">
                        <h3 className="card-title" style={{ marginBottom: 12 }}>Services &amp; Versions</h3>
                        <div className="table-wrap">
                          <table>
                            <thead>
                              <tr>
                                <th>Service</th>
                                <th>Previous Version</th>
                                <th>Target Version</th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedRelease.items.map((item) => (
                                <tr key={item.id}>
                                  <td className="mono"><strong>{item.serviceSlug}</strong></td>
                                  <td className="mono muted">{item.previousVersion || '—'}</td>
                                  <td className="mono"><span className="badge badge-primary">{item.targetVersion}</span></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <div className="card">
                        <h3 className="card-title" style={{ marginBottom: 12 }}>Deployment Runs</h3>
                        {selectedRelease.deployments.length === 0 ? (
                          <div className="muted">No deployments triggered yet.</div>
                        ) : (
                          <div className="table-wrap">
                            <table>
                              <thead>
                                <tr>
                                  <th>Run ID</th>
                                  <th>Env</th>
                                  <th>Version</th>
                                  <th>Status</th>
                                  <th>Artifacts</th>
                                </tr>
                              </thead>
                              <tbody>
                                {selectedRelease.deployments.map((d) => (
                                  <tr key={d.id}>
                                    <td className="mono">{d.id.slice(0, 8)}</td>
                                    <td><span className="badge">{d.envKey}</span></td>
                                    <td className="mono">{d.version}</td>
                                    <td><span className={statusBadgeClass(d.status)}>{d.status}</span></td>
                                    <td>
                                      <div className="row">
                                        <button type="button" className="btn btn-sm" onClick={() => handleViewDeploymentArtifact(d.id, 'logs')}>Logs</button>
                                        <button type="button" className="btn btn-sm" onClick={() => handleViewDeploymentArtifact(d.id, 'snapshot')}>Snapshot</button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div className="card">
                        <h3 className="card-title" style={{ marginBottom: 10 }}>Workflow Actions</h3>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {selectedRelease.availableTransitions.map((tr) => (
                            <button
                              key={tr.transitionKey}
                              type="button"
                              className={`btn ${tr.transitionKey === 'rollback' || tr.transitionKey.includes('reject') ? 'btn-danger' : tr.allowed ? 'btn-primary' : ''}`}
                              disabled={!tr.allowed}
                              title={tr.reason ?? `Move to ${tr.toStatusKey}`}
                              onClick={() => handleTransition(selectedRelease.id, tr.transitionKey)}
                              style={{ justifyContent: 'space-between' }}
                            >
                              <span>{tr.name}</span>
                              <span className="mono" style={{ fontSize: 11, opacity: 0.8 }}>→ {tr.toStatusKey}</span>
                            </button>
                          ))}
                        </div>
                        {selectedRelease.availableTransitions.some((t) => !t.allowed) && (
                          <div className="muted" style={{ marginTop: 10 }}>
                            {selectedRelease.availableTransitions.filter((t) => !t.allowed).map((t) => (
                              <div key={t.transitionKey}>• {t.name}: {t.reason}</div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="card">
                        <h3 className="card-title" style={{ marginBottom: 8 }}>Details</h3>
                        <div className="detail-meta-row">
                          <span className="muted">System</span>
                          <strong>{selectedRelease.systemName}</strong>
                        </div>
                        <div className="detail-meta-row">
                          <span className="muted">Environment</span>
                          <span className="badge">{selectedRelease.envKey}</span>
                        </div>
                        <div className="detail-meta-row">
                          <span className="muted">Workflow</span>
                          <span>{selectedRelease.workflowName}</span>
                        </div>
                        <div className="detail-meta-row">
                          <span className="muted">Reporter</span>
                          <span className="mono">{selectedRelease.reporterEmail}</span>
                        </div>
                        <div className="detail-meta-row">
                          <span className="muted">Assignee</span>
                          <span className="mono">{selectedRelease.assigneeEmail ?? '—'}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {artifactView && (
                    <div className="modal-backdrop" onClick={() => setArtifactView(null)}>
                      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                          <h3 className="modal-title">{artifactView.title}</h3>
                          <button type="button" className="btn btn-sm" onClick={() => setArtifactView(null)}>Close</button>
                        </div>
                        <pre className="code-block">{artifactView.body}</pre>
                      </div>
                    </div>
                  )}
                </>
              );
            }

            return (
              <div className="card">
                <div className="card-header">
                  <div className="row">
                    <h2 className="card-title">Releases</h2>
                    <select
                      className="select"
                      style={{ width: 'auto' }}
                      value={releaseStatusFilter}
                      onChange={(e) => setReleaseStatusFilter(e.target.value)}
                    >
                      <option value="all">All Statuses</option>
                      <option value="draft">draft</option>
                      <option value="staging_deploying">staging_deploying</option>
                      <option value="qa_review">qa_review</option>
                      <option value="pending_approval">pending_approval</option>
                      <option value="approved">approved</option>
                      <option value="deploying">deploying</option>
                      <option value="released">released</option>
                      <option value="rolled_back">rolled_back</option>
                      <option value="rejected">rejected</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isQaOnly}
                    title={isQaOnly ? 'QA role cannot create releases' : 'Create a new release'}
                    onClick={() => setReleaseView('create')}
                  >
                    + Create Release
                  </button>
                </div>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Key</th>
                        <th>Title</th>
                        <th>System</th>
                        <th>Env</th>
                        <th>Services</th>
                        <th>Status</th>
                        <th>Reporter</th>
                        <th>Assignee</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredReleases.length === 0 && (
                        <tr>
                          <td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                            No releases found.
                          </td>
                        </tr>
                      )}
                      {filteredReleases.map((rel) => (
                        <tr
                          key={rel.id}
                          className="ticket-row"
                          onClick={() => {
                            setSelectedReleaseId(rel.id);
                            setReleaseView('detail');
                          }}
                        >
                          <td className="mono" style={{ fontWeight: 700, color: 'var(--primary)' }}>{rel.releaseKey}</td>
                          <td>
                            <strong>{rel.title}</strong>
                          </td>
                          <td>{rel.systemName}</td>
                          <td><span className="badge">{rel.envKey}</span></td>
                          <td>
                            <div className="row">
                              {rel.items.map((item) => (
                                <span key={item.id} className="badge badge-primary mono">
                                  {item.serviceSlug}@{item.targetVersion}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td><span className={statusBadgeClass(rel.statusKey)}>{rel.statusKey}</span></td>
                          <td className="muted">{rel.reporterEmail}</td>
                          <td className="muted">{rel.assigneeEmail ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {tab === 'config' && (
            <>
              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Add / Update Environment Variable</h2>
                </div>
                <form className="form-grid" onSubmit={handleUpsertEnvVar}>
                  <div className="field">
                    <label>Scope</label>
                    <select
                      className="select"
                      value={cfgScope}
                      onChange={(e) => {
                        const s = e.target.value as 'system' | 'service';
                        setCfgScope(s);
                        setCfgScopeId(s === 'system' ? (systems[0]?.id ?? '') : (services[0]?.id ?? ''));
                      }}
                    >
                      <option value="system">system (default)</option>
                      <option value="service">service (override)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Target</label>
                    <select className="select" value={cfgScopeId} onChange={(e) => setCfgScopeId(e.target.value)}>
                      {(cfgScope === 'system' ? systems : services).map((item) => (
                        <option key={item.id} value={item.id}>{item.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Environment</label>
                    <select className="select" value={cfgEnvKey} onChange={(e) => { setCfgEnvKey(e.target.value); if (cfgScope === 'service') loadResolvedEnv(cfgScopeId, e.target.value); }}>
                      {environments.map((ev) => <option key={ev.key} value={ev.key}>{ev.key}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>KEY</label>
                    <input className="input mono" placeholder="LOG_LEVEL" value={cfgKey} onChange={(e) => setCfgKey(e.target.value.toUpperCase())} required />
                  </div>
                  <div className="field">
                    <label>Value</label>
                    <input className="input mono" placeholder="info" value={cfgValue} onChange={(e) => setCfgValue(e.target.value)} required />
                  </div>
                  <div className="field">
                    <label className="row" style={{ cursor: 'pointer', paddingBottom: 8 }}>
                      <input type="checkbox" checked={cfgSecret} onChange={(e) => setCfgSecret(e.target.checked)} />
                      <span>Secret (masked)</span>
                    </label>
                  </div>
                  <button type="submit" className="btn btn-primary">Save Variable</button>
                </form>
              </div>

              <div className="grid-2">
                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">Stored Variables</h2>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Key</th>
                          <th>Value</th>
                          <th>Scope</th>
                          <th>Env</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {envVars.map((ev) => (
                          <tr key={ev.id}>
                            <td className="mono">{ev.key}</td>
                            <td className="mono">{ev.value}</td>
                            <td><span className="badge">{ev.scope}</span></td>
                            <td>{ev.envKey}</td>
                            <td>
                              <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteEnvVar(ev.id)}>Delete</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">Resolved Inheritance Preview</h2>
                    <div className="row">
                      <select className="select" style={{ width: 'auto' }} onChange={(e) => loadResolvedEnv(e.target.value, cfgEnvKey)} defaultValue="svc-checkout-api">
                        {services.map((s) => <option key={s.id} value={s.id}>{s.slug}</option>)}
                      </select>
                      <span className="badge">{cfgEnvKey}</span>
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Key</th>
                          <th>Effective Value</th>
                          <th>Source</th>
                        </tr>
                      </thead>
                      <tbody>
                        {resolvedEnv.map((v) => (
                          <tr key={v.key}>
                            <td className="mono">{v.key}</td>
                            <td className="mono">{v.value}</td>
                            <td>
                              <span className={`badge ${v.source === 'service' ? 'badge-primary' : ''}`}>
                                {v.source === 'service' ? 'service override' : 'system inherited'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'workflows' && (
            <>
              {workflows.map((wf) => (
                <WorkflowEditor
                  key={wf.id}
                  workflow={wf}
                  onRefresh={refreshAll}
                  onNotify={notify}
                />
              ))}

              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Rule Tester</h2>
                  <button type="button" className="btn btn-primary btn-sm" onClick={handleEvalRule}>Evaluate as {currentUser?.email ?? 'guest'}</button>
                </div>
                <textarea className="textarea" value={ruleInput} onChange={(e) => setRuleInput(e.target.value)} />
                {ruleResult && <pre className="code-block" style={{ marginTop: 10 }}>{ruleResult}</pre>}
              </div>
            </>
          )}

          {tab === 'governance' && (
            <>
              <div className="grid-2">
                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">RBAC Roles &amp; Permissions</h2>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Role</th>
                          <th>Scope</th>
                          <th>Permissions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {roles.map((r) => (
                          <tr key={r.id}>
                            <td><strong>{r.name}</strong><div className="muted">{r.description}</div></td>
                            <td><span className="badge">{r.scope}</span></td>
                            <td>
                              <div className="row">
                                {r.permissions.map((p) => <span key={p.id} className="badge badge-primary mono">{p.permission}</span>)}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">Pluggable Integrations</h2>
                  </div>
                  <form className="form-grid" onSubmit={handleCreateIntegration} style={{ marginBottom: 12 }}>
                    <div className="field">
                      <label>Kind</label>
                      <select className="select" value={newIntg.kind} onChange={(e) => setNewIntg({ ...newIntg, kind: e.target.value })}>
                        <option value="repo">repo</option>
                        <option value="deploy">deploy</option>
                        <option value="notifier">notifier</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Name</label>
                      <input className="input" placeholder="Slack #releases" value={newIntg.name} onChange={(e) => setNewIntg({ ...newIntg, name: e.target.value })} required />
                    </div>
                    <div className="field">
                      <label>Webhook URL (optional)</label>
                      <input className="input" placeholder="https://hooks.example.com/..." value={newIntg.webhookUrl} onChange={(e) => setNewIntg({ ...newIntg, webhookUrl: e.target.value })} />
                    </div>
                    <button type="submit" className="btn btn-primary">Add</button>
                  </form>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr><th>Name</th><th>Kind</th><th>Provider</th><th>Status</th></tr>
                      </thead>
                      <tbody>
                        {integrations.map((i) => (
                          <tr key={i.id}>
                            <td>{i.name}</td>
                            <td><span className="badge">{i.kind}</span></td>
                            <td className="mono">{i.provider}</td>
                            <td><span className={i.enabled ? 'badge badge-success' : 'badge'}>{i.enabled ? 'enabled' : 'disabled'}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {notifications.length > 0 && (
                <div className="card">
                  <h2 className="card-title" style={{ marginBottom: 10 }}>Recent In-App Notifications</h2>
                  {notifications.slice(0, 5).map((n) => (
                    <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                      <strong>{n.title}</strong>
                      <div className="muted">{n.body} · {formatTime(n.createdAt)}</div>
                    </div>
                  ))}
                </div>
              )}

              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Audit Trail</h2>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Action</th>
                        <th>Entity</th>
                        <th>Actor</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="muted">{formatTime(log.createdAt)}</td>
                          <td className="mono">{log.action}</td>
                          <td><span className="badge">{log.entityType}</span></td>
                          <td>{log.actorEmail}</td>
                          <td className="mono muted">{log.afterJson ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.msg}</div>}
    </div>
  );
}
