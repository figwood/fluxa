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
  serviceCount: number;
  members: Array<{ id: string; userEmail: string; roleId: string; roleName: string }>;
}

interface EnvItem {
  id: string;
  key: string;
  name: string;
  sortOrder: number;
  requiresApproval: boolean;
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

interface DashboardSummary {
  systems: number;
  services: number;
  environments: number;
  releases: number;
  pendingApprovals: number;
  deployments: number;
  succeededDeployments: number;
  auditLogs: number;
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
  const [newSys, setNewSys] = useState({ code: '', name: '', description: '', ownerEmail: 'lead@fluxa.dev' });
  const [newSvc, setNewSvc] = useState({ systemId: 'sys-payments', slug: '', name: '', repoProvider: 'simulated', repoRef: '' });
  const [tagsView, setTagsView] = useState<{ slug: string; tags: Array<{ name: string; commitSha: string }> } | null>(null);

  const [newRel, setNewRel] = useState({ systemId: 'sys-payments', envKey: 'prod', serviceId: 'svc-checkout-api', targetVersion: 'v1.4.0', title: '', description: '' });
  const [showCreateRelease, setShowCreateRelease] = useState(false);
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
    JSON.stringify({ all: [{ inSystemRole: 'tech_lead' }, { neq: ['$operator', '$reporter'] }] }, null, 2),
  );
  const [ruleResult, setRuleResult] = useState<string>('');

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshAll = useCallback(async () => {
    const [sum, sys, env, svc, ev, wf, rel, aud, intg, rl, nt] = await Promise.all([
      apiRequest<DashboardSummary>('/api/dashboard/summary'),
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
  }, []);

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
      setNewSys({ code: '', name: '', description: '', ownerEmail: 'lead@fluxa.dev' });
      await refreshAll();
      notify('System created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creating system', true);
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
      await apiRequest('/api/releases', {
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
      setShowCreateRelease(false);
      await refreshAll();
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
                  <div className="stat-label">Pending Approvals</div>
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
                  <h2 className="card-title">Systems</h2>
                </div>
                <form className="form-grid" onSubmit={handleCreateSystem} style={{ marginBottom: 14 }}>
                  <div className="field">
                    <label>Code</label>
                    <input className="input" placeholder="billing" value={newSys.code} onChange={(e) => setNewSys({ ...newSys, code: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Name</label>
                    <input className="input" placeholder="Billing Core" value={newSys.name} onChange={(e) => setNewSys({ ...newSys, name: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Owner Email</label>
                    <input className="input" type="email" value={newSys.ownerEmail} onChange={(e) => setNewSys({ ...newSys, ownerEmail: e.target.value })} required />
                  </div>
                  <button type="submit" className="btn btn-primary">Add System</button>
                </form>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Code</th>
                        <th>Name</th>
                        <th>Owner</th>
                        <th>Services</th>
                        <th>Members</th>
                      </tr>
                    </thead>
                    <tbody>
                      {systems.map((sys) => (
                        <tr key={sys.id}>
                          <td className="mono">{sys.code}</td>
                          <td>
                            <strong>{sys.name}</strong>
                            <div className="muted">{sys.description}</div>
                          </td>
                          <td>{sys.ownerEmail}</td>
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
                  <h2 className="card-title">Services &amp; Environment Matrix</h2>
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
                    <input className="input" placeholder="invoice-api" value={newSvc.slug} onChange={(e) => setNewSvc({ ...newSvc, slug: e.target.value })} required />
                  </div>
                  <div className="field">
                    <label>Name</label>
                    <input className="input" placeholder="Invoice API" value={newSvc.name} onChange={(e) => setNewSvc({ ...newSvc, name: e.target.value })} required />
                  </div>
                  <button type="submit" className="btn btn-primary">Add Service</button>
                </form>

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th>System</th>
                        <th>Provider</th>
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
                          <td><span className="badge">{svc.repoProvider} / {svc.deployProvider}</span></td>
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

            return (
              <>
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
                        <option value="pending_approval">pending_approval</option>
                        <option value="approved">approved</option>
                        <option value="deploying">deploying</option>
                        <option value="released">released</option>
                        <option value="rolled_back">rolled_back</option>
                        <option value="rejected">rejected</option>
                      </select>
                    </div>
                    <button type="button" className="btn btn-primary" onClick={() => setShowCreateRelease(true)}>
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
                          <tr key={rel.id} className="ticket-row" onClick={() => setSelectedReleaseId(rel.id)}>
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

                {showCreateRelease && (
                  <div className="modal-backdrop" onClick={() => setShowCreateRelease(false)}>
                    <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateRelease}>
                      <div className="modal-header">
                        <h3 className="modal-title">Create Release</h3>
                        <button type="button" className="btn btn-sm" onClick={() => setShowCreateRelease(false)}>Close</button>
                      </div>
                      <div className="form-grid">
                        <div className="field">
                          <label>System</label>
                          <select className="select" value={newRel.systemId} onChange={(e) => setNewRel({ ...newRel, systemId: e.target.value })}>
                            {systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                          </select>
                        </div>
                        <div className="field">
                          <label>Service</label>
                          <select className="select" value={newRel.serviceId} onChange={(e) => setNewRel({ ...newRel, serviceId: e.target.value })}>
                            {services.map((s) => <option key={s.id} value={s.id}>{s.slug}</option>)}
                          </select>
                        </div>
                        <div className="field">
                          <label>Environment</label>
                          <select className="select" value={newRel.envKey} onChange={(e) => setNewRel({ ...newRel, envKey: e.target.value })}>
                            {environments.map((ev) => <option key={ev.key} value={ev.key}>{ev.key}</option>)}
                          </select>
                        </div>
                        <div className="field">
                          <label>Target Version</label>
                          <input className="input mono" value={newRel.targetVersion} onChange={(e) => setNewRel({ ...newRel, targetVersion: e.target.value })} required />
                        </div>
                      </div>
                      <div className="field" style={{ marginTop: 10 }}>
                        <label>Title</label>
                        <input className="input" placeholder="Release summary" value={newRel.title} onChange={(e) => setNewRel({ ...newRel, title: e.target.value })} required />
                      </div>
                      <div className="field" style={{ marginTop: 10 }}>
                        <label>Description</label>
                        <textarea className="textarea" style={{ fontFamily: 'inherit' }} placeholder="Changes and rollout notes" value={newRel.description} onChange={(e) => setNewRel({ ...newRel, description: e.target.value })} />
                      </div>
                      <div className="modal-footer">
                        <button type="button" className="btn" onClick={() => setShowCreateRelease(false)}>Cancel</button>
                        <button type="submit" className="btn btn-primary">Create Release</button>
                      </div>
                    </form>
                  </div>
                )}

                {selectedRelease && (
                  <div className="modal-backdrop" onClick={() => setSelectedReleaseId(null)}>
                    <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
                      <div className="modal-header">
                        <div>
                          <div className="row">
                            <span className="mono" style={{ fontWeight: 700 }}>{selectedRelease.releaseKey}</span>
                            <span className={statusBadgeClass(selectedRelease.statusKey)}>{selectedRelease.statusKey}</span>
                            <span className="badge">{selectedRelease.envKey}</span>
                            <span className="muted">{selectedRelease.systemName}</span>
                          </div>
                          <h3 className="modal-title" style={{ marginTop: 6 }}>{selectedRelease.title}</h3>
                          {selectedRelease.description && (
                            <p className="muted" style={{ margin: '6px 0 0' }}>{selectedRelease.description}</p>
                          )}
                        </div>
                        <button type="button" className="btn btn-sm" onClick={() => setSelectedReleaseId(null)}>Close</button>
                      </div>

                      <div className="row" style={{ marginBottom: 12 }}>
                        <span className="muted">Reporter: {selectedRelease.reporterEmail}</span>
                        <span className="muted">· Assignee: {selectedRelease.assigneeEmail ?? '—'}</span>
                        <span className="muted">· Workflow: {selectedRelease.workflowName}</span>
                      </div>

                      <div className="row" style={{ marginBottom: 14 }}>
                        {selectedRelease.items.map((item) => (
                          <span key={item.id} className="badge badge-primary mono">
                            {item.serviceSlug}: {item.previousVersion || 'none'} → {item.targetVersion}
                          </span>
                        ))}
                      </div>

                      <div className="row">
                        {selectedRelease.availableTransitions.map((tr) => (
                          <button
                            key={tr.transitionKey}
                            type="button"
                            className={`btn btn-sm ${tr.transitionKey === 'rollback' ? 'btn-danger' : tr.allowed ? 'btn-primary' : ''}`}
                            disabled={!tr.allowed}
                            title={tr.reason ?? `Move to ${tr.toStatusKey}`}
                            onClick={() => handleTransition(selectedRelease.id, tr.transitionKey)}
                          >
                            {tr.name}
                          </button>
                        ))}
                      </div>
                      {selectedRelease.availableTransitions.some((t) => !t.allowed) && (
                        <div className="muted" style={{ marginTop: 8 }}>
                          Unavailable: {selectedRelease.availableTransitions.filter((t) => !t.allowed).map((t) => `${t.name} (${t.reason})`).join(' · ')}
                        </div>
                      )}

                      {selectedRelease.deployments.length > 0 && (
                        <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                          <div className="muted" style={{ marginBottom: 8, fontWeight: 600 }}>Deployment Runs</div>
                          <div className="row">
                            {selectedRelease.deployments.map((d) => (
                              <div key={d.id} className="row" style={{ background: 'var(--bg)', padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)' }}>
                                <span className={statusBadgeClass(d.status)}>{d.status}</span>
                                <span className="mono">{d.version}</span>
                                <button type="button" className="btn btn-sm" onClick={() => handleViewDeploymentArtifact(d.id, 'logs')}>Logs</button>
                                <button type="button" className="btn btn-sm" onClick={() => handleViewDeploymentArtifact(d.id, 'snapshot')}>Snapshot</button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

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
