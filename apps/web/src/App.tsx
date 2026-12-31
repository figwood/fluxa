import { useCallback, useEffect, useState } from 'react';
import { apiRequest, getStoredToken, setStoredToken } from './api';
import { parseRoute, pushRoute, type AppRoute } from './router';
import { WorkflowEditor, type WorkflowData } from './WorkflowEditor';
import { ServiceVersionCascader } from './Cascader';
import { SetupWizard } from './SetupWizard';
import { ReleaseCalendarPage, type ReleaseCalendarResponse } from './ReleaseCalendarPage';

type TabKey = 'statistics' | 'catalog' | 'releases' | 'calendar' | 'workflows' | 'governance';

interface EnvChangeItem {
  envKey: 'staging' | 'prod';
  scope: 'system' | 'service';
  op: 'create' | 'update' | 'delete';
  key: string;
  value: string;
  isSecret: boolean;
}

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
  ownerName?: string;
  envKeys?: string[];
  notifyGroupId?: string;
  serviceCount: number;
  members: Array<{ id: string; userEmail: string; userName?: string; roleId: string; roleName: string }>;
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

type NotifyChannelType =
  | 'slack'
  | 'lark'
  | 'dingtalk'
  | 'wecom'
  | 'teams'
  | 'discord'
  | 'telegram'
  | 'webhook'
  | 'email'
  | 'pagerduty';

const NOTIFY_CHANNEL_OPTIONS: Array<{ value: NotifyChannelType; label: string; placeholder: string }> = [
  { value: 'slack', label: 'Slack', placeholder: 'e.g. #releases or https://hooks.slack.com/services/...' },
  { value: 'lark', label: 'Lark / Feishu', placeholder: 'e.g. https://open.larksuite.com/open-apis/bot/v2/hook/...' },
  { value: 'dingtalk', label: 'DingTalk', placeholder: 'e.g. https://oapi.dingtalk.com/robot/send?access_token=...' },
  { value: 'wecom', label: 'WeCom', placeholder: 'e.g. https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...' },
  { value: 'teams', label: 'Microsoft Teams', placeholder: 'e.g. https://outlook.office.com/webhook/...' },
  { value: 'discord', label: 'Discord', placeholder: 'e.g. https://discord.com/api/webhooks/...' },
  { value: 'telegram', label: 'Telegram', placeholder: 'e.g. chat_id or bot_token:chat_id' },
  { value: 'webhook', label: 'Webhook', placeholder: 'e.g. https://example.com/hooks/fluxa' },
  { value: 'email', label: 'Email', placeholder: 'e.g. release-team@example.com, ops@example.com' },
  { value: 'pagerduty', label: 'PagerDuty', placeholder: 'e.g. PagerDuty Events v2 routing key' },
];

interface NotifyGroupItem {
  id: string;
  name: string;
  type: NotifyChannelType;
  target: string;
  description: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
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
  ccTo?: string;
  envChanges?: EnvChangeItem[];
  statusKey: string;
  reporterEmail: string;
  reporterName?: string;
  assigneeEmail: string | null;
  assigneeName?: string | null;
  items: Array<{
    id: string;
    serviceId: string;
    serviceSlug: string;
    targetVersion: string;
    previousVersion: string;
    stagingPrevVersion?: string;
    prodPrevVersion?: string;
  }>;
  deployments: Array<{
    id: string;
    serviceId: string;
    envKey: string;
    version: string;
    status: string;
    snapshotR2Key: string | null;
    logR2Key: string | null;
    startedAt?: number | null;
    finishedAt?: number | null;
  }>;
  conflictCheck?: {
    passed: boolean;
    issues: Array<{
      rule: string;
      severity: string;
      serviceId: string;
      serviceSlug: string;
      message: string;
      blockingReleaseKey?: string;
    }>;
    checkedAt: number;
  };
  windowCheck?: {
    allowed: boolean;
    reason: string;
    dateKey: string;
    localTime: string;
    localDateTime: string;
    timezone: string;
    startTime: string;
    endTime: string;
    nextAllowedStartLocal: string | null;
    currentWindowEndLocal: string | null;
  } | null;
  history?: Array<{
    id: string;
    action: string;
    actorEmail: string;
    actorName: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    createdAt: number;
  }>;
  availableTransitions: Array<{
    transitionKey: string;
    name: string;
    toStatusKey: string;
    requiredPermission: string;
    allowed: boolean;
    reason: string | null;
  }>;
  createdAt?: number;
  updatedAt?: number;
}

interface ReleaseFilterCriteria {
  keyword: string;
  systemId: string;
  serviceId: string;
  statusKey: string;
  workflowId: string;
  envKey: string;
  timeRange: 'all' | '1h' | '6h' | '24h' | '7d' | '30d' | 'custom';
  fromTime: string;
  toTime: string;
  reporter: string;
  assignee: string;
}

const EMPTY_RELEASE_FILTER: ReleaseFilterCriteria = {
  keyword: '',
  systemId: 'all',
  serviceId: 'all',
  statusKey: 'all',
  workflowId: 'all',
  envKey: 'all',
  timeRange: 'all',
  fromTime: '',
  toTime: '',
  reporter: '',
  assignee: '',
};

interface AuditLogItem {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  actorEmail: string;
  afterJson: string | null;
  createdAt: number;
}

interface RoleItem {
  id: string;
  scope: string;
  name: string;
  description: string;
  isBuiltin?: boolean;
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
  if (['pending_approval', 'deploying', 'running', 'window_check'].includes(status)) return 'badge badge-warning';
  if (['failed', 'rejected', 'rolled_back', 'degraded', 'window_blocked'].includes(status)) return 'badge badge-danger';
  return 'badge badge-primary';
}

function formatTime(ts?: number | null) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

export function App() {
  const initialRoute = typeof window !== 'undefined' ? parseRoute(window.location.pathname) : { page: 'releases' as const };
  const initialTab: TabKey =
    initialRoute.page === 'release-new' || initialRoute.page === 'release-detail' || initialRoute.page === 'releases'
      ? 'releases'
      : initialRoute.page === 'audit'
        ? 'governance'
        : initialRoute.page;

  const [tab, setTab] = useState<TabKey>(initialTab);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const [demoUsers, setDemoUsers] = useState<DemoUser[]>([]);
  const [currentUser, setCurrentUser] = useState<DemoUser | null>(null);
  const [setupStatus, setSetupStatus] = useState<{ demoMode: boolean; setupCompleted: boolean; needsAdmin: boolean } | null>(null);
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [systems, setSystems] = useState<SystemItem[]>([]);
  const [environments, setEnvironments] = useState<EnvItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [envVars, setEnvVars] = useState<EnvVarRow[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [notifyGroups, setNotifyGroups] = useState<NotifyGroupItem[]>([]);
  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; body: string; createdAt: number }>>([]);

  // Forms & interactive states
  const [statsRange, setStatsRange] = useState<'7d' | '30d'>('7d');
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>('');
  const [roleForm, setRoleForm] = useState({
    id: '',
    name: '',
    scope: 'system' as 'global' | 'system',
    description: '',
    permissions: '',
  });
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [catalogSubTab, setCatalogSubTab] = useState<'systems' | 'services' | 'environments' | 'notify_groups'>('systems');
  const [catalogSystemSearch, setCatalogSystemSearch] = useState('');
  const [catalogServiceSearch, setCatalogServiceSearch] = useState('');
  const [catalogServiceSystemFilter, setCatalogServiceSystemFilter] = useState('');
  const [catalogNotifySearch, setCatalogNotifySearch] = useState('');
  const [catalogNotifyTypeFilter, setCatalogNotifyTypeFilter] = useState('');
  const [showAddSystemModal, setShowAddSystemModal] = useState(false);
  const [showAddServiceModal, setShowAddServiceModal] = useState(false);
  const [showAddEnvModal, setShowAddEnvModal] = useState(false);
  const [showNotifyGroupModal, setShowNotifyGroupModal] = useState(false);
  const [editingSystemId, setEditingSystemId] = useState<string | null>(null);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [editingEnvId, setEditingEnvId] = useState<string | null>(null);
  const [editingNotifyGroupId, setEditingNotifyGroupId] = useState<string | null>(null);
  const [ngTestResult, setNgTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingNg, setTestingNg] = useState(false);
  const [newSys, setNewSys] = useState({ code: '', name: '', description: '', ownerEmail: 'lead@fluxa.dev', envKeys: ['staging', 'prod'] as string[], notifyGroupId: '' });
  const [newEnv, setNewEnv] = useState({ key: '', name: '', runtimeType: 'k8s' as 'k8s' | 'vm', requiresApproval: false, runtimeConfigJson: '{}' });
  const [newSvc, setNewSvc] = useState({ systemId: 'sys-payments', slug: '', name: '', repoProvider: 'github', repoRef: '' });
  const [newNotifyGroup, setNewNotifyGroup] = useState<{
    name: string;
    type: NotifyChannelType;
    target: string;
    description: string;
    enabled: boolean;
  }>({ name: '', type: 'slack', target: '', description: '', enabled: true });
  const [tagsView, setTagsView] = useState<{
    slug: string;
    provider?: string;
    tags: Array<{
      id?: string;
      name: string;
      commitSha: string;
      url?: string;
      source?: 'ci' | 'manual' | 'github';
      createdAt?: string;
      createdBy?: string;
    }>;
  } | null>(null);
  const [newTagForm, setNewTagForm] = useState({ name: '', commitSha: '', url: '' });
  const [tagSaving, setTagSaving] = useState(false);
  const [ciTokens, setCiTokens] = useState<Array<{
    id: string;
    name: string;
    tokenPrefix: string;
    createdAt: number;
    createdBy: string;
    lastUsedAt: number | null;
  }>>([]);
  const [ciTokenName, setCiTokenName] = useState('');
  const [newlyCreatedCiToken, setNewlyCreatedCiToken] = useState<{ name: string; token: string } | null>(null);
  const [ciTokenBusy, setCiTokenBusy] = useState(false);

  const [newRel, setNewRel] = useState({ systemId: 'sys-payments', workflowId: 'wf-golden-path', title: '', description: '', ccTo: '' });
  const [stagedEnvChanges, setStagedEnvChanges] = useState<EnvChangeItem[]>([]);
  const [envDraft, setEnvDraft] = useState<{
    envKey: 'staging' | 'prod';
    scope: 'system' | 'service';
    key: string;
    value: string;
    isSecret: boolean;
  }>({ envKey: 'staging', scope: 'service', key: '', value: '', isSecret: false });
  const [editingEnvRow, setEditingEnvRow] = useState<{ envKey: 'staging' | 'prod'; scope: 'system' | 'service'; key: string; value: string; isSecret: boolean } | null>(null);
  const [createReleaseErrors, setCreateReleaseErrors] = useState<string[]>([]);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [activeOperationLabel, setActiveOperationLabel] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [releaseDetailTab, setReleaseDetailTab] = useState<'details' | 'history'>('details');
  const [editingCcTo, setEditingCcTo] = useState(false);
  const [ccToDraft, setCcToDraft] = useState('');
  const [serviceSlots, setServiceSlots] = useState<Array<{ serviceId: string; targetVersion: string }>>([
    { serviceId: '', targetVersion: '' },
    { serviceId: '', targetVersion: '' },
    { serviceId: '', targetVersion: '' },
    { serviceId: '', targetVersion: '' },
    { serviceId: '', targetVersion: '' },
    { serviceId: '', targetVersion: '' },
  ]);
  const [tagsByService, setTagsByService] = useState<Record<string, Array<{ name: string; commitSha: string }>>>({});
  const [loadingTagSvcId, setLoadingTagSvcId] = useState<string | null>(null);
  const [releaseView, setReleaseView] = useState<'list' | 'create' | 'detail'>(
    initialRoute.page === 'release-new' ? 'create' : initialRoute.page === 'release-detail' ? 'detail' : 'list',
  );
  const [selectedReleaseId, setSelectedReleaseId] = useState<string | null>(
    initialRoute.page === 'release-detail' ? initialRoute.key : null,
  );
  const [releaseFilters, setReleaseFilters] = useState<ReleaseFilterCriteria>(EMPTY_RELEASE_FILTER);
  const [releaseFilterDraft, setReleaseFilterDraft] = useState<ReleaseFilterCriteria>(EMPTY_RELEASE_FILTER);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [artifactView, setArtifactView] = useState<{ title: string; body: string } | null>(null);
  const [releaseCalendar, setReleaseCalendar] = useState<ReleaseCalendarResponse | null>(null);

  const [ruleInput, setRuleInput] = useState(
    JSON.stringify({ all: [{ inSystemRole: 'tech_leader' }, { neq: ['$operator', '$reporter'] }] }, null, 2),
  );
  const [ruleResult, setRuleResult] = useState<string>('');

  const notify = useCallback((msg: string, error = false) => {
    setToast({ msg, error });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const applyRoute = useCallback(
    (route: AppRoute) => {
      if (route.page === 'releases') {
        setTab('releases');
        setReleaseView('list');
        setSelectedReleaseId(null);
      } else if (route.page === 'release-new') {
        setTab('releases');
        setReleaseView('create');
        setSelectedReleaseId(null);
      } else if (route.page === 'release-detail') {
        setTab('releases');
        setReleaseView('detail');
        setSelectedReleaseId(route.key);
      } else if (route.page === 'calendar') {
        setTab('calendar');
      } else if (route.page === 'statistics') {
        setTab('statistics');
      } else if (route.page === 'catalog') {
        setTab('catalog');
      } else if (route.page === 'workflows') {
        setTab('workflows');
      } else if (route.page === 'audit') {
        setTab('governance');
      }
    },
    [],
  );

  const navigate = useCallback(
    (route: AppRoute, replace = false) => {
      pushRoute(route, replace);
      applyRoute(route);
    },
    [applyRoute],
  );

  useEffect(() => {
    // Normalize "/" to "/releases"
    if (window.location.pathname === '/') {
      pushRoute({ page: 'releases' }, true);
    }
    const onPopState = () => {
      applyRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyRoute]);

  const refreshAll = useCallback(async (overrideRange?: '7d' | '30d') => {
    const activeRange = overrideRange ?? statsRange;
    const [sum, sys, env, svc, ev, wf, rel, aud, rl, ng, nt, cal] = await Promise.all([
      apiRequest<DashboardSummary>(`/api/dashboard/summary?range=${activeRange}`),
      apiRequest<{ systems: SystemItem[] }>('/api/systems'),
      apiRequest<{ environments: EnvItem[] }>('/api/environments'),
      apiRequest<{ services: ServiceItem[] }>('/api/services'),
      apiRequest<{ envVars: EnvVarRow[] }>('/api/env-vars'),
      apiRequest<{ workflows: WorkflowItem[] }>('/api/workflows'),
      apiRequest<{ releases: ReleaseItem[] }>('/api/releases'),
      apiRequest<{ auditLogs: AuditLogItem[] }>('/api/audit-logs?limit=50'),
      apiRequest<{ roles: RoleItem[] }>('/api/roles'),
      apiRequest<{ notifyGroups: NotifyGroupItem[] }>('/api/notify-groups'),
      apiRequest<{ notifications: Array<{ id: string; title: string; body: string; createdAt: number }> }>('/api/notifications'),
      apiRequest<ReleaseCalendarResponse>('/api/calendar'),
    ]);
    setSummary(sum);
    setSystems(sys.systems);
    setEnvironments(env.environments);
    setServices(svc.services);
    setEnvVars(ev.envVars);
    setWorkflows(wf.workflows);
    setSelectedWorkflowId((prev) => (prev && wf.workflows.some((w) => w.id === prev) ? prev : wf.workflows[0]?.id ?? ''));
    setReleases(rel.releases);
    setAuditLogs(aud.auditLogs);
    setRoles(rl.roles);
    setNotifyGroups(ng.notifyGroups);
    setNotifications(nt.notifications);
    setReleaseCalendar(cal);
  }, [statsRange]);

  useEffect(() => {
    (async () => {
      try {
        const status = await apiRequest<{ demoMode: boolean; setupCompleted: boolean; needsAdmin: boolean }>('/api/setup/status');
        setSetupStatus(status);

        if (!status.demoMode && status.needsAdmin) {
          setStoredToken(null);
          setCurrentUser(null);
        } else if (getStoredToken()) {
          try {
            const me = await apiRequest<{ user: DemoUser }>('/api/auth/me');
            setCurrentUser(me.user);
          } catch {
            setStoredToken(null);
          }
        }

        if (status.demoMode) {
          const demos = await apiRequest<{ users: DemoUser[] }>('/api/auth/demo-users');
          setDemoUsers(demos.users);
          if (!getStoredToken() && demos.users.length > 0) {
            const login = await apiRequest<{ token: string; user: DemoUser }>('/api/auth/demo-login', {
              method: 'POST',
              body: JSON.stringify({ email: 'lead@fluxa.dev' }),
            });
            setStoredToken(login.token);
            setCurrentUser(login.user);
          }
          await refreshAll();
        } else if (status.setupCompleted && getStoredToken()) {
          await refreshAll();
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to load data', true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLocalLogin(e: React.FormEvent) {
    e.preventDefault();
    try {
      const login = await apiRequest<{ token: string; user: DemoUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(loginForm),
      });
      setStoredToken(login.token);
      setCurrentUser(login.user);
      setLoginForm({ email: '', password: '' });
      await refreshAll();
      notify(`Signed in as ${login.user.displayName}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid email or password', true);
    }
  }

  function handleLogout() {
    setStoredToken(null);
    setCurrentUser(null);
    notify('Signed out');
  }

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
      if (editingSystemId) {
        await apiRequest(`/api/systems/${editingSystemId}`, { method: 'PATCH', body: JSON.stringify(newSys) });
        notify('System updated');
      } else {
        await apiRequest('/api/systems', { method: 'POST', body: JSON.stringify(newSys) });
        notify('System created');
      }
      setNewSys({ code: '', name: '', description: '', ownerEmail: 'lead@fluxa.dev', envKeys: ['staging', 'prod'], notifyGroupId: '' });
      setEditingSystemId(null);
      setShowAddSystemModal(false);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error saving system', true);
    }
  }

  function handleEditSystem(sys: SystemItem) {
    setEditingSystemId(sys.id);
    setNewSys({
      code: sys.code,
      name: sys.name,
      description: sys.description ?? '',
      ownerEmail: sys.ownerEmail,
      envKeys: [...(sys.envKeys ?? [])],
      notifyGroupId: sys.notifyGroupId ?? '',
    });
    setShowAddSystemModal(true);
  }

  async function handleDeleteSystem(sys: SystemItem) {
    if (!window.confirm(`Delete system "${sys.name}"?`)) return;
    try {
      await apiRequest(`/api/systems/${sys.id}`, { method: 'DELETE' });
      if (catalogServiceSystemFilter === sys.id) setCatalogServiceSystemFilter('');
      await refreshAll();
      notify(`System "${sys.name}" deleted`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error deleting system', true);
    }
  }

  async function handleCreateEnvironment(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingEnvId) {
        const { key: _key, ...updatePayload } = newEnv;
        await apiRequest(`/api/environments/${editingEnvId}`, { method: 'PATCH', body: JSON.stringify(updatePayload) });
        notify('Environment updated');
      } else {
        await apiRequest('/api/environments', { method: 'POST', body: JSON.stringify(newEnv) });
        notify('Environment created');
      }
      setNewEnv({ key: '', name: '', runtimeType: 'k8s', requiresApproval: false, runtimeConfigJson: '{}' });
      setEditingEnvId(null);
      setShowAddEnvModal(false);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error saving environment', true);
    }
  }

  function handleEditEnvironment(env: EnvItem) {
    setEditingEnvId(env.id);
    setNewEnv({
      key: env.key,
      name: env.name,
      runtimeType: env.runtimeType === 'vm' ? 'vm' : 'k8s',
      requiresApproval: Boolean(env.requiresApproval),
      runtimeConfigJson: env.runtimeConfigJson ?? '{}',
    });
    setShowAddEnvModal(true);
  }

  async function handleDeleteEnvironment(env: EnvItem) {
    if (!window.confirm(`Delete environment "${env.name}" (${env.key})?`)) return;
    try {
      await apiRequest(`/api/environments/${env.id}`, { method: 'DELETE' });
      await refreshAll();
      notify(`Environment "${env.key}" deleted`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error deleting environment', true);
    }
  }

  async function handleCreateService(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingServiceId) {
        const { systemId: _systemId, ...updatePayload } = newSvc;
        await apiRequest(`/api/services/${editingServiceId}`, { method: 'PATCH', body: JSON.stringify(updatePayload) });
        notify('Service updated');
      } else {
        await apiRequest('/api/services', { method: 'POST', body: JSON.stringify(newSvc) });
        notify('Service created');
      }
      setNewSvc({ ...newSvc, slug: '', name: '', repoRef: '' });
      setEditingServiceId(null);
      setShowAddServiceModal(false);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error saving service', true);
    }
  }

  function handleEditService(svc: ServiceItem) {
    setEditingServiceId(svc.id);
    setNewSvc({
      systemId: svc.systemId,
      slug: svc.slug,
      name: svc.name,
      repoProvider: svc.repoProvider,
      repoRef: svc.repoRef ?? '',
    });
    setShowAddServiceModal(true);
  }

  async function handleDeleteService(svc: ServiceItem) {
    if (!window.confirm(`Delete service "${svc.name}" (${svc.slug})?`)) return;
    try {
      await apiRequest(`/api/services/${svc.id}`, { method: 'DELETE' });
      await refreshAll();
      notify(`Service "${svc.slug}" deleted`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error deleting service', true);
    }
  }

  async function handleSaveNotifyGroup(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingNotifyGroupId) {
        await apiRequest(`/api/notify-groups/${editingNotifyGroupId}`, {
          method: 'PATCH',
          body: JSON.stringify(newNotifyGroup),
        });
        notify('Notify group updated');
      } else {
        await apiRequest('/api/notify-groups', {
          method: 'POST',
          body: JSON.stringify(newNotifyGroup),
        });
        notify('Notify group created');
      }
      setNewNotifyGroup({ name: '', type: 'slack', target: '', description: '', enabled: true });
      setEditingNotifyGroupId(null);
      setShowNotifyGroupModal(false);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error saving notify group', true);
    }
  }

  function handleEditNotifyGroup(group: NotifyGroupItem) {
    setEditingNotifyGroupId(group.id);
    setNewNotifyGroup({
      name: group.name,
      type: group.type,
      target: group.target,
      description: group.description ?? '',
      enabled: Boolean(group.enabled),
    });
    setShowNotifyGroupModal(true);
  }

  async function handleDeleteNotifyGroup(group: NotifyGroupItem) {
    if (!window.confirm(`Delete notify group "${group.name}"?`)) return;
    try {
      await apiRequest(`/api/notify-groups/${group.id}`, { method: 'DELETE' });
      await refreshAll();
      notify(`Notify group "${group.name}" deleted`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error deleting notify group', true);
    }
  }

  async function handleTestNotifyGroup(
    target: { name: string; type: NotifyChannelType; target: string },
    inModal = false,
  ) {
    if (inModal) {
      setTestingNg(true);
      setNgTestResult(null);
    }
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/notify-groups/test', {
        method: 'POST',
        body: JSON.stringify(target),
      });
      if (inModal) setNgTestResult({ ok: res.ok, message: res.message });
      notify(res.message, !res.ok);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Notify group test failed';
      if (inModal) setNgTestResult({ ok: false, message: msg });
      notify(msg, true);
    } finally {
      if (inModal) setTestingNg(false);
    }
  }

  const loadCiTokens = useCallback(async () => {
    try {
      const data = await apiRequest<{
        tokens: Array<{
          id: string;
          name: string;
          tokenPrefix: string;
          createdAt: number;
          createdBy: string;
          lastUsedAt: number | null;
        }>;
      }>('/api/ci-tokens');
      setCiTokens(data.tokens ?? []);
    } catch {
      setCiTokens([]);
    }
  }, []);

  useEffect(() => {
    if (tab === 'governance') {
      void loadCiTokens();
    }
  }, [tab, loadCiTokens]);

  async function handleCreateCiToken(e: React.FormEvent) {
    e.preventDefault();
    const name = ciTokenName.trim();
    if (!name) return;
    setCiTokenBusy(true);
    try {
      const res = await apiRequest<{ name: string; token: string }>('/api/ci-tokens', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setNewlyCreatedCiToken({ name: res.name, token: res.token });
      setCiTokenName('');
      await loadCiTokens();
      notify(`CI token "${res.name}" created. Copy it now — it will not be shown again.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create CI token', true);
    } finally {
      setCiTokenBusy(false);
    }
  }

  async function handleRevokeCiToken(id: string, name: string) {
    if (!window.confirm(`Revoke CI token "${name}"? Pipelines using this token will stop working.`)) return;
    try {
      await apiRequest(`/api/ci-tokens/${id}`, { method: 'DELETE' });
      await loadCiTokens();
      notify(`CI token "${name}" revoked`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to revoke CI token', true);
    }
  }

  async function handleLoadTags(slug: string) {
    try {
      const data = await apiRequest<{
        slug: string;
        provider?: string;
        tags: Array<{
          id?: string;
          name: string;
          commitSha: string;
          url?: string;
          source?: 'ci' | 'manual' | 'github';
          createdAt?: string;
          createdBy?: string;
        }>;
      }>(`/api/services/${slug}/tags`);
      setTagsView({ slug: data.slug, provider: data.provider, tags: data.tags });
      const svc = services.find((s) => s.slug === data.slug || s.id === slug);
      if (svc) {
        setTagsByService((prev) => ({ ...prev, [svc.id]: data.tags }));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load tags', true);
    }
  }

  async function handleAddServiceTag(e: React.FormEvent) {
    e.preventDefault();
    if (!tagsView) return;
    const name = newTagForm.name.trim();
    if (!name) return;
    setTagSaving(true);
    try {
      await apiRequest(`/api/services/${tagsView.slug}/tags`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          commitSha: newTagForm.commitSha.trim(),
          url: newTagForm.url.trim() || undefined,
          source: 'manual',
        }),
      });
      setNewTagForm({ name: '', commitSha: '', url: '' });
      await handleLoadTags(tagsView.slug);
      notify(`Tag "${name}" added to ${tagsView.slug}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to add tag', true);
    } finally {
      setTagSaving(false);
    }
  }

  async function handleDeleteServiceTag(tagId: string, tagName: string) {
    if (!tagsView) return;
    if (!window.confirm(`Delete tag "${tagName}" from ${tagsView.slug}?`)) return;
    try {
      await apiRequest(`/api/services/${tagsView.slug}/tags/${tagId}`, { method: 'DELETE' });
      await handleLoadTags(tagsView.slug);
      notify(`Tag "${tagName}" deleted`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete tag', true);
    }
  }

  const ensureServiceTags = useCallback(
    async (serviceId: string) => {
      if (!serviceId) return;
      const svc = services.find((s) => s.id === serviceId);
      if (!svc) return;
      setLoadingTagSvcId(serviceId);
      try {
        const data = await apiRequest<{ tags: Array<{ name: string; commitSha: string }> }>(`/api/services/${svc.slug}/tags`);
        setTagsByService((prev) => ({ ...prev, [serviceId]: data.tags }));
      } catch {
        setTagsByService((prev) => ({ ...prev, [serviceId]: [] }));
      } finally {
        setLoadingTagSvcId((cur) => (cur === serviceId ? null : cur));
      }
    },
    [services],
  );

  // In non-demo (clean DB) instances, "sys-payments" does not exist. Keep default
  // systemId/workflowId synced to the first available record so Services & Versions
  // immediately displays services belonging to the selected system.
  useEffect(() => {
    if (systems.length > 0 && !systems.some((s) => s.id === newRel.systemId)) {
      setNewRel((prev) => ({ ...prev, systemId: systems[0]!.id }));
    }
    if (systems.length > 0 && !systems.some((s) => s.id === newSvc.systemId)) {
      setNewSvc((prev) => ({ ...prev, systemId: systems[0]!.id }));
    }
  }, [systems, newRel.systemId, newSvc.systemId]);

  useEffect(() => {
    if (workflows.length > 0 && !workflows.some((w) => w.id === newRel.workflowId)) {
      setNewRel((prev) => ({ ...prev, workflowId: workflows[0]!.id }));
    }
  }, [workflows, newRel.workflowId]);

  function validateCreateReleaseForm(selectedServices: Array<{ serviceId: string; targetVersion: string }>): string[] {
    const errors: string[] = [];

    // Check duplicate services in the same release ticket
    const seen = new Set<string>();
    const duplicateSlugs: string[] = [];
    for (const slot of selectedServices) {
      if (seen.has(slot.serviceId)) {
        const svc = services.find((s) => s.id === slot.serviceId);
        const slug = svc?.slug ?? slot.serviceId;
        if (!duplicateSlugs.includes(slug)) duplicateSlugs.push(slug);
      } else {
        seen.add(slot.serviceId);
      }
    }
    if (duplicateSlugs.length > 0) {
      errors.push(`Duplicate service(s) in the same release: ${duplicateSlugs.join(', ')}. Each service can only be included once.`);
    }

    // Environment Variables Release must include at least one create/update/delete change
    if (newRel.workflowId === 'wf-env-vars' && stagedEnvChanges.length === 0) {
      errors.push('Environment Variables Release must include at least one variable change (create, update, or delete).');
    }

    // Future required-field / ticket-validity checks can be added below

    return errors;
  }

  async function handleCreateRelease(e: React.FormEvent) {
    e.preventDefault();
    const isEnvVarsWf = newRel.workflowId === 'wf-env-vars';
    const selectedServices = (isEnvVarsWf ? serviceSlots.slice(0, 1) : serviceSlots).filter(
      (slot) => slot.serviceId && slot.targetVersion,
    );
    if (!newRel.title.trim()) {
      const msg = 'Title is required.';
      setCreateReleaseErrors([msg]);
      notify(msg, true);
      return;
    }
    if (selectedServices.length === 0) {
      const msg = 'Please select at least one service and version.';
      setCreateReleaseErrors([msg]);
      notify(msg, true);
      return;
    }
    if (isEnvVarsWf && selectedServices.length !== 1) {
      const msg = 'Environment Variables Release allows exactly one service.';
      setCreateReleaseErrors([msg]);
      notify(msg, true);
      return;
    }
    const validationErrors = validateCreateReleaseForm(selectedServices);
    if (validationErrors.length > 0) {
      setCreateReleaseErrors(validationErrors);
      notify(validationErrors[0] ?? 'Validation failed', true);
      return;
    }
    setCreateReleaseErrors([]);
    try {
      const created = await apiRequest<ReleaseItem>('/api/releases', {
        method: 'POST',
        body: JSON.stringify({
          systemId: newRel.systemId,
          workflowId: newRel.workflowId,
          envKey: 'prod',
          title: newRel.title.trim(),
          description: newRel.description,
          ccTo: newRel.ccTo.trim(),
          services: selectedServices,
          envChanges: isEnvVarsWf ? stagedEnvChanges : [],
        }),
      });
      setReleases((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setNewRel({ ...newRel, title: '', description: '', ccTo: '' });
      setStagedEnvChanges([]);
      setEditingEnvRow(null);
      setServiceSlots(Array.from({ length: 6 }, () => ({ serviceId: '', targetVersion: '' })));
      await refreshAll();
      navigate({ page: 'release-detail', key: created.releaseKey });
      notify('Release created');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create release';
      setCreateReleaseErrors([msg]);
      notify(msg, true);
    }
  }

  function getOperationProgressLabel(transitionKey: string, transitionName?: string): string {
    switch (transitionKey) {
      case 'start':
        return 'Checking conflicts & deploying staging...';
      case 'recheck_conflict':
        return 'Re-checking conflicts...';
      case 'deploy_staging':
      case 'retry_staging':
        return 'Deploying staging...';
      case 'deploy':
        return 'Deploying production...';
      case 'qa_approve':
        return 'Approving QA...';
      case 'qa_reject':
        return 'Rejecting QA...';
      case 'approve':
        return 'Approving production...';
      case 'reject':
        return 'Rejecting release...';
      case 'terminate':
        return 'Terminating release...';
      case 'rollback':
        return 'Rolling back production...';
      default:
        return transitionName ? `${transitionName}...` : 'Executing...';
    }
  }

  async function handleTransition(releaseId: string, transitionKey: string, transitionName?: string) {
    setStatusMenuOpen(false);
    setActiveOperationLabel(getOperationProgressLabel(transitionKey, transitionName));
    try {
      await apiRequest(`/api/releases/${releaseId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ transitionKey }),
      });
      await refreshAll();
      notify(`Executed transition: ${transitionName ?? transitionKey}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Transition denied', true);
    } finally {
      setActiveOperationLabel(null);
    }
  }

  async function handleSaveCcTo(releaseId: string) {
    try {
      await apiRequest(`/api/releases/${releaseId}`, {
        method: 'PATCH',
        body: JSON.stringify({ ccTo: ccToDraft.trim() }),
      });
      setEditingCcTo(false);
      await refreshAll();
      notify('Updated CC To recipients');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update CC To', true);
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

  async function handleSaveRole(e: React.FormEvent) {
    e.preventDefault();
    const name = roleForm.name.trim();
    if (!name) {
      notify('Role name is required', true);
      return;
    }
    const permissions = roleForm.permissions
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    try {
      if (roleForm.id) {
        await apiRequest(`/api/roles/${roleForm.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name,
            scope: roleForm.scope,
            description: roleForm.description.trim(),
            permissions,
          }),
        });
        notify(`Role "${name}" updated`);
      } else {
        await apiRequest('/api/roles', {
          method: 'POST',
          body: JSON.stringify({
            name,
            scope: roleForm.scope,
            description: roleForm.description.trim(),
            permissions,
          }),
        });
        notify(`Role "${name}" created`);
      }
      setRoleForm({ id: '', name: '', scope: 'system', description: '', permissions: '' });
      setShowRoleModal(false);
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save role', true);
    }
  }

  function handleEditRole(role: RoleItem) {
    setRoleForm({
      id: role.id,
      name: role.name,
      scope: role.scope === 'global' ? 'global' : 'system',
      description: role.description ?? '',
      permissions: role.permissions.map((p) => p.permission).join(', '),
    });
    setShowRoleModal(true);
  }

  async function handleDeleteRole(role: RoleItem) {
    if (role.isBuiltin) {
      notify('Cannot delete built-in role', true);
      return;
    }
    if (!window.confirm(`Delete role "${role.name}"?`)) return;
    try {
      await apiRequest(`/api/roles/${role.id}`, { method: 'DELETE' });
      notify(`Role "${role.name}" deleted`);
      if (roleForm.id === role.id) {
        setRoleForm({ id: '', name: '', scope: 'system', description: '', permissions: '' });
      }
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete role', true);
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

  const isAdmin = Boolean(
    currentUser &&
      (currentUser.access.isSysAdmin ||
        currentUser.access.globalRoles.includes('admin') ||
        currentUser.access.permissions.includes('*')),
  );
  const isLead = Boolean(
    isAdmin ||
      currentUser?.access.systemRoles.includes('tech_leader') ||
      currentUser?.access.systemRoles.includes('tech_lead'),
  );

  const navItems: Array<{ key: TabKey; route: AppRoute; label: string; count?: number; visible: boolean }> = [
    { key: 'releases', route: { page: 'releases' }, label: 'Releases', count: releases.length, visible: true },
    { key: 'calendar', route: { page: 'calendar' }, label: 'Release Calendar', visible: true },
    { key: 'statistics', route: { page: 'statistics' }, label: 'Statistics', visible: isLead },
    { key: 'catalog', route: { page: 'catalog' }, label: 'Service Catalog', count: services.length, visible: isLead },
    { key: 'workflows', route: { page: 'workflows' }, label: 'Workflows', count: workflows.length, visible: isAdmin },
    { key: 'governance', route: { page: 'audit' }, label: 'Audit & RBAC', count: auditLogs.length, visible: isAdmin },
  ];

  const visibleNavItems = navItems.filter((item) => item.visible);
  const canToggleSidebar = visibleNavItems.length > 1;
  const showSidebar = canToggleSidebar && !sidebarCollapsed;

  function canAccessTab(t: TabKey): boolean {
    if (t === 'statistics' || t === 'catalog') return isLead;
    if (t === 'workflows' || t === 'governance') return isAdmin;
    return true;
  }

  if (!setupStatus) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)' }}>
        <div className="muted">Loading Fluxa...</div>
      </div>
    );
  }

  if (!setupStatus.demoMode && !setupStatus.setupCompleted) {
    return (
      <>
        <SetupWizard
          needsAdmin={setupStatus.needsAdmin}
          currentUserEmail={currentUser?.email}
          onNotify={notify}
          onAdminCreated={(user) => {
            setCurrentUser({ ...user, authSource: 'local' } as DemoUser);
            setSetupStatus((prev) => (prev ? { ...prev, needsAdmin: false } : prev));
          }}
          onComplete={async (goToCatalog) => {
            setSetupStatus((prev) => (prev ? { ...prev, setupCompleted: true, needsAdmin: false } : prev));
            await refreshAll();
            if (goToCatalog) {
              navigate({ page: 'catalog' });
              notify('Setup completed! Add service tags or configure CI tokens before creating your first release.');
            } else {
              navigate({ page: 'releases' });
              notify('Setup completed!');
            }
          }}
        />
        {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.msg}</div>}
      </>
    );
  }

  if (!setupStatus.demoMode && setupStatus.setupCompleted && !currentUser) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', padding: 16 }}>
        <div className="card" style={{ width: '100%', maxWidth: 420 }}>
          <div className="row" style={{ gap: 10, marginBottom: 16 }}>
            <img src="/fluxa-icon.jpg" alt="Fluxa" style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'cover' }} />
            <div>
              <h1 style={{ margin: 0, fontSize: 20 }}>Sign in to Fluxa</h1>
              <div className="muted" style={{ fontSize: 12 }}>Internal Developer Platform</div>
            </div>
          </div>
          <form onSubmit={handleLocalLogin}>
            <div className="field" style={{ marginBottom: 12 }}>
              <label>Email</label>
              <input
                className="input"
                type="email"
                placeholder="you@company.com"
                value={loginForm.email}
                onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
                required
              />
            </div>
            <div className="field" style={{ marginBottom: 16 }}>
              <label>Password</label>
              <input
                className="input"
                type="password"
                placeholder="Enter your password"
                value={loginForm.password}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
              Sign In
            </button>
          </form>
        </div>
        {toast && <div className={`toast ${toast.error ? 'error' : ''}`}>{toast.msg}</div>}
      </div>
    );
  }

  return (
    <div className={`layout ${showSidebar ? '' : 'sidebar-hidden'}`}>
      {showSidebar && (
        <aside className="sidebar">
          <div
            className="brand"
            style={{ cursor: 'pointer' }}
            onClick={() => navigate({ page: 'releases' })}
          >
            <img src="/fluxa-icon.jpg" alt="Fluxa" className="brand-icon" />
            <div className="brand-name">Fluxa</div>
          </div>

          <nav className="nav">
            {visibleNavItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`nav-btn ${tab === item.key ? 'active' : ''}`}
                onClick={() => navigate(item.route)}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </aside>
      )}

      <div className="main">
        <header className="topbar">
          <div className="row" style={{ gap: 10 }}>
            {canToggleSidebar && (
              <button
                type="button"
                className="btn btn-sm"
                title={showSidebar ? 'Hide sidebar menu' : 'Show sidebar menu'}
                onClick={() => setSidebarCollapsed((v) => !v)}
              >
                {showSidebar ? '☰ Hide Menu' : '☰ Menu'}
              </button>
            )}
            {!showSidebar && (
              <div
                className="row"
                style={{ gap: 8, cursor: 'pointer', marginRight: 6 }}
                onClick={() => navigate({ page: 'releases' })}
              >
                <img src="/fluxa-icon.jpg" alt="Fluxa" className="brand-icon" style={{ width: 24, height: 24 }} />
                <strong style={{ fontSize: 15 }}>Fluxa</strong>
              </div>
            )}
            <h1 className="topbar-title">{navItems.find((n) => n.key === tab)?.label ?? 'Releases'}</h1>
          </div>
          <div className="topbar-right">
            {setupStatus.demoMode ? (
              <>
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
              </>
            ) : (
              <div className="row" style={{ gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>{currentUser?.displayName}</span>
                <button type="button" className="btn btn-sm" onClick={handleLogout}>
                  Sign Out
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="content">
          {!canAccessTab(tab) && (
            <div className="card">
              <h2 className="card-title">Access Denied</h2>
              <p className="muted" style={{ marginTop: 8 }}>
                Your current role does not have permission to view this page.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate({ page: 'releases' })}>
                Go to Releases
              </button>
            </div>
          )}

          {tab === 'statistics' && canAccessTab('statistics') && (
            <>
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
                  const height = 220;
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
            </>
          )}

          {tab === 'catalog' && canAccessTab('catalog') && (() => {
            const sysQuery = catalogSystemSearch.trim().toLowerCase();
            const filteredSystems = systems.filter((sys) => {
              if (!sysQuery) return true;
              return (
                sys.code.toLowerCase().includes(sysQuery) ||
                sys.name.toLowerCase().includes(sysQuery) ||
                (sys.description ?? '').toLowerCase().includes(sysQuery) ||
                sys.ownerEmail.toLowerCase().includes(sysQuery)
              );
            });

            const svcQuery = catalogServiceSearch.trim().toLowerCase();
            const filteredServices = services.filter((svc) => {
              if (catalogServiceSystemFilter && svc.systemId !== catalogServiceSystemFilter) return false;
              if (!svcQuery) return true;
              return (
                svc.name.toLowerCase().includes(svcQuery) ||
                svc.slug.toLowerCase().includes(svcQuery) ||
                svc.systemName.toLowerCase().includes(svcQuery) ||
                (svc.repoRef ?? '').toLowerCase().includes(svcQuery)
              );
            });

            return (
              <>
                <div className="row" style={{ gap: 8, borderBottom: '1px solid var(--border)', marginBottom: 16 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${catalogSubTab === 'systems' ? 'btn-primary' : ''}`}
                    style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
                    onClick={() => setCatalogSubTab('systems')}
                  >
                    Systems
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${catalogSubTab === 'services' ? 'btn-primary' : ''}`}
                    style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
                    onClick={() => setCatalogSubTab('services')}
                  >
                    Services &amp; Git Repositories
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${catalogSubTab === 'environments' ? 'btn-primary' : ''}`}
                    style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
                    onClick={() => setCatalogSubTab('environments')}
                  >
                    Environments
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${catalogSubTab === 'notify_groups' ? 'btn-primary' : ''}`}
                    style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
                    onClick={() => setCatalogSubTab('notify_groups')}
                  >
                    Notify Groups
                  </button>
                </div>

                {catalogSubTab === 'systems' && (
                  <div className="card">
                    <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <h2 className="card-title">Systems (Projects)</h2>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <input
                          className="input"
                          style={{ width: 240 }}
                          placeholder="Search systems..."
                          value={catalogSystemSearch}
                          onChange={(e) => setCatalogSystemSearch(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            setEditingSystemId(null);
                            setNewSys({ code: '', name: '', description: '', ownerEmail: 'lead@fluxa.dev', envKeys: ['staging', 'prod'], notifyGroupId: '' });
                            setShowAddSystemModal(true);
                          }}
                        >
                          + Add System
                        </button>
                      </div>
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
                            <th>Members</th>
                            <th style={{ width: 150 }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredSystems.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                                No systems match your search.
                              </td>
                            </tr>
                          ) : (
                            filteredSystems.map((sys) => (
                              <tr key={sys.id}>
                                <td className="mono" style={{ fontWeight: 700 }}>{sys.code}</td>
                                <td>
                                  <strong>{sys.name}</strong>
                                  {sys.description && <div className="muted">{sys.description}</div>}
                                </td>
                                <td>
                                  {(
                                    sys.ownerName ??
                                    demoUsers.find((u) => u.email.toLowerCase() === sys.ownerEmail.toLowerCase())?.displayName ??
                                    sys.ownerEmail
                                  ).replace(/\s*\([^)]*\)/g, '').trim()}
                                </td>
                                <td>
                                  <div className="row">
                                    {(sys.envKeys ?? []).length === 0 && <span className="muted">—</span>}
                                    {(sys.envKeys ?? []).map((ek) => <span key={ek} className="badge">{ek}</span>)}
                                  </div>
                                </td>
                                <td>
                                  {(() => {
                                    if (!sys.notifyGroupId) return <span className="muted">—</span>;
                                    const ng = notifyGroups.find((g) => g.id === sys.notifyGroupId);
                                    if (!ng) return <span className="mono muted">{sys.notifyGroupId}</span>;
                                    return (
                                      <div className="row" style={{ gap: 6 }}>
                                        <span className="badge badge-primary">{ng.type}</span>
                                        <span>{ng.name}</span>
                                      </div>
                                    );
                                  })()}
                                </td>
                                <td>
                                  <div className="row">
                                    {sys.members.length === 0 && <span className="muted">—</span>}
                                    {sys.members.map((m) => {
                                      const memberName = (
                                        m.userName ??
                                        demoUsers.find((u) => u.email.toLowerCase() === m.userEmail.toLowerCase())?.displayName ??
                                        m.userEmail
                                      ).replace(/\s*\([^)]*\)/g, '').trim();
                                      return (
                                        <span key={m.id} className="badge">{memberName}: {m.roleName}</span>
                                      );
                                    })}
                                  </div>
                                </td>
                                <td>
                                  <div className="row" style={{ gap: 6 }}>
                                    <button type="button" className="btn btn-sm" onClick={() => handleEditSystem(sys)}>
                                      Edit
                                    </button>
                                    <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteSystem(sys)}>
                                      Delete
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {catalogSubTab === 'services' && (
                  <div className="card">
                    <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <h2 className="card-title">Services &amp; Git Repositories</h2>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <select
                          className="select"
                          style={{ width: 190 }}
                          value={catalogServiceSystemFilter}
                          onChange={(e) => setCatalogServiceSystemFilter(e.target.value)}
                        >
                          <option value="">All Systems</option>
                          {systems.map((s) => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </select>
                        <input
                          className="input"
                          style={{ width: 240 }}
                          placeholder="Search services or repos..."
                          value={catalogServiceSearch}
                          onChange={(e) => setCatalogServiceSearch(e.target.value)}
                        />
                        {(catalogServiceSystemFilter || catalogServiceSearch) && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setCatalogServiceSystemFilter('');
                              setCatalogServiceSearch('');
                            }}
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            setEditingServiceId(null);
                            setNewSvc({
                              systemId: catalogServiceSystemFilter || systems[0]?.id || 'sys-payments',
                              slug: '',
                              name: '',
                              repoProvider: 'github',
                              repoRef: '',
                            });
                            setShowAddServiceModal(true);
                          }}
                        >
                          + Add Service
                        </button>
                      </div>
                    </div>

                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Service</th>
                            <th>System</th>
                            <th>Git Repository</th>
                            <th>Active Versions</th>
                            <th style={{ width: 230 }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredServices.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                                No services match your filters.
                              </td>
                            </tr>
                          ) : (
                            filteredServices.map((svc) => (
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
                                  <div className="row" style={{ gap: 6 }}>
                                    <button type="button" className="btn btn-sm" onClick={() => handleLoadTags(svc.slug)}>
                                      Tags
                                    </button>
                                    <button type="button" className="btn btn-sm" onClick={() => handleEditService(svc)}>
                                      Edit
                                    </button>
                                    <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteService(svc)}>
                                      Delete
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {catalogSubTab === 'environments' && (
                  <div className="card">
                    <div className="card-header">
                      <h2 className="card-title">Environments (Kubernetes / VM)</h2>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          setEditingEnvId(null);
                          setNewEnv({ key: '', name: '', runtimeType: 'k8s', requiresApproval: false, runtimeConfigJson: '{}' });
                          setShowAddEnvModal(true);
                        }}
                      >
                        + Add Environment
                      </button>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Key</th>
                            <th>Name</th>
                            <th>Runtime</th>
                            <th style={{ width: 160 }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {environments.map((env) => (
                            <tr key={env.id}>
                              <td className="mono">{env.key}</td>
                              <td>{env.name}</td>
                              <td>
                                <span className={`badge ${env.runtimeType === 'vm' ? 'badge-warning' : 'badge-primary'}`}>
                                  {env.runtimeType === 'vm' ? 'VM' : 'K8s'}
                                </span>
                              </td>
                              <td>
                                <div className="row" style={{ gap: 6 }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => handleEditEnvironment(env)}
                                  >
                                    Edit
                                  </button>
                                  <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteEnvironment(env)}>
                                    Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {showAddSystemModal && (
                  <div className="modal-backdrop" onClick={() => { setShowAddSystemModal(false); setEditingSystemId(null); }}>
                    <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateSystem}>
                      <div className="modal-header">
                        <h3 className="modal-title">{editingSystemId ? 'Edit System' : 'Add System'}</h3>
                        <button type="button" className="btn btn-sm" onClick={() => { setShowAddSystemModal(false); setEditingSystemId(null); }}>Close</button>
                      </div>
                      <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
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
                          <label>Notify Group</label>
                          <select
                            className="select"
                            style={{ width: '100%' }}
                            value={newSys.notifyGroupId}
                            onChange={(e) => setNewSys({ ...newSys, notifyGroupId: e.target.value })}
                          >
                            <option value="">None</option>
                            {notifyGroups.map((ng) => (
                              <option key={ng.id} value={ng.id}>
                                {ng.name} ({ng.type})
                              </option>
                            ))}
                            {newSys.notifyGroupId && !notifyGroups.some((ng) => ng.id === newSys.notifyGroupId) && (
                              <option value={newSys.notifyGroupId}>{newSys.notifyGroupId} (legacy)</option>
                            )}
                          </select>
                        </div>
                        <div className="field" style={{ gridColumn: '1 / -1' }}>
                          <label>Description</label>
                          <input className="input" placeholder="Brief description of this system" value={newSys.description} onChange={(e) => setNewSys({ ...newSys, description: e.target.value })} />
                        </div>
                        <div className="field" style={{ gridColumn: '1 / -1' }}>
                          <label>Environments</label>
                          <div className="row" style={{ gap: 14, flexWrap: 'wrap', paddingTop: 4 }}>
                            {environments.map((env) => {
                              const checked = newSys.envKeys.includes(env.key);
                              return (
                                <label key={env.key} className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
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
                        </div>
                      </div>
                      <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                        <button type="button" className="btn" onClick={() => { setShowAddSystemModal(false); setEditingSystemId(null); }}>Cancel</button>
                        <button type="submit" className="btn btn-primary">{editingSystemId ? 'Save Changes' : 'Add System'}</button>
                      </div>
                    </form>
                  </div>
                )}

                {showAddServiceModal && (
                  <div className="modal-backdrop" onClick={() => { setShowAddServiceModal(false); setEditingServiceId(null); }}>
                    <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateService}>
                      <div className="modal-header">
                        <h3 className="modal-title">{editingServiceId ? 'Edit Service' : 'Add Service'}</h3>
                        <button type="button" className="btn btn-sm" onClick={() => { setShowAddServiceModal(false); setEditingServiceId(null); }}>Close</button>
                      </div>
                      <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                        <div className="field">
                          <label>System</label>
                          <select
                            className="select"
                            style={{ width: '100%' }}
                            disabled={Boolean(editingServiceId)}
                            value={newSvc.systemId}
                            onChange={(e) => setNewSvc({ ...newSvc, systemId: e.target.value })}
                          >
                            {systems.map((s) => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                          </select>
                        </div>
                        <div className="field">
                          <label>Git Provider</label>
                          <select className="select" style={{ width: '100%' }} value={newSvc.repoProvider} onChange={(e) => setNewSvc({ ...newSvc, repoProvider: e.target.value })}>
                            <option value="github">github</option>
                            <option value="gitlab">gitlab</option>
                            <option value="simulated">simulated</option>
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
                        <div className="field" style={{ gridColumn: '1 / -1' }}>
                          <label>Git Repository URL</label>
                          <input className="input mono" placeholder="https://github.com/org/repo" value={newSvc.repoRef} onChange={(e) => setNewSvc({ ...newSvc, repoRef: e.target.value })} />
                        </div>
                      </div>
                      <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                        <button type="button" className="btn" onClick={() => { setShowAddServiceModal(false); setEditingServiceId(null); }}>Cancel</button>
                        <button type="submit" className="btn btn-primary">{editingServiceId ? 'Save Changes' : 'Add Service'}</button>
                      </div>
                    </form>
                  </div>
                )}

                {showAddEnvModal && (
                  <div className="modal-backdrop" onClick={() => { setShowAddEnvModal(false); setEditingEnvId(null); }}>
                    <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateEnvironment}>
                      <div className="modal-header">
                        <h3 className="modal-title">{editingEnvId ? 'Edit Environment' : 'Add Environment'}</h3>
                        <button type="button" className="btn btn-sm" onClick={() => { setShowAddEnvModal(false); setEditingEnvId(null); }}>Close</button>
                      </div>
                      <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                        <div className="field">
                          <label>Key</label>
                          <input
                            className="input mono"
                            placeholder="prod-vm"
                            disabled={Boolean(editingEnvId)}
                            value={newEnv.key}
                            onChange={(e) => setNewEnv({ ...newEnv, key: e.target.value })}
                            required
                          />
                        </div>
                        <div className="field">
                          <label>Name</label>
                          <input className="input" placeholder="Production VM" value={newEnv.name} onChange={(e) => setNewEnv({ ...newEnv, name: e.target.value })} required />
                        </div>
                        <div className="field" style={{ gridColumn: '1 / -1' }}>
                          <label>Runtime</label>
                          <select className="select" style={{ width: '100%' }} value={newEnv.runtimeType} onChange={(e) => setNewEnv({ ...newEnv, runtimeType: e.target.value as 'k8s' | 'vm' })}>
                            <option value="k8s">Kubernetes (k8s)</option>
                            <option value="vm">Virtual Machine (vm)</option>
                          </select>
                          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                            Environment key and name are passed to your external CD platform (e.g. Jenkins or ArgoCD). Approval gates are defined in workflows.
                          </div>
                        </div>
                      </div>
                      <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                        <button type="button" className="btn" onClick={() => { setShowAddEnvModal(false); setEditingEnvId(null); }}>Cancel</button>
                        <button type="submit" className="btn btn-primary">{editingEnvId ? 'Save Changes' : 'Add Environment'}</button>
                      </div>
                    </form>
                  </div>
                )}

                {catalogSubTab === 'notify_groups' && (() => {
                  const ngQuery = catalogNotifySearch.trim().toLowerCase();
                  const filteredNotifyGroups = notifyGroups.filter((ng) => {
                    if (catalogNotifyTypeFilter && ng.type !== catalogNotifyTypeFilter) return false;
                    if (!ngQuery) return true;
                    return (
                      ng.name.toLowerCase().includes(ngQuery) ||
                      ng.type.toLowerCase().includes(ngQuery) ||
                      ng.target.toLowerCase().includes(ngQuery) ||
                      (ng.description ?? '').toLowerCase().includes(ngQuery)
                    );
                  });

                  return (
                    <div className="card">
                      <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                        <h2 className="card-title">Notify Groups</h2>
                        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <select
                            className="select"
                            style={{ width: 170 }}
                            value={catalogNotifyTypeFilter}
                            onChange={(e) => setCatalogNotifyTypeFilter(e.target.value)}
                          >
                            <option value="">All Channels</option>
                            {NOTIFY_CHANNEL_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <input
                            className="input"
                            style={{ width: 240 }}
                            placeholder="Search notify groups..."
                            value={catalogNotifySearch}
                            onChange={(e) => setCatalogNotifySearch(e.target.value)}
                          />
                          {(catalogNotifyTypeFilter || catalogNotifySearch) && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setCatalogNotifyTypeFilter('');
                                setCatalogNotifySearch('');
                              }}
                            >
                              Clear
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => {
                              setEditingNotifyGroupId(null);
                              setNgTestResult(null);
                              setNewNotifyGroup({ name: '', type: 'slack', target: '', description: '', enabled: true });
                              setShowNotifyGroupModal(true);
                            }}
                          >
                            + Add Notify Group
                          </button>
                        </div>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>Name</th>
                              <th>Type</th>
                              <th>Target</th>
                              <th>Status</th>
                              <th style={{ width: 220 }}>Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredNotifyGroups.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                                  No notify groups match your filters.
                                </td>
                              </tr>
                            ) : (
                              filteredNotifyGroups.map((ng) => {
                                const typeMeta = NOTIFY_CHANNEL_OPTIONS.find((o) => o.value === ng.type);
                                return (
                                  <tr key={ng.id}>
                                    <td>
                                      <strong>{ng.name}</strong>
                                      {ng.description && <div className="muted">{ng.description}</div>}
                                    </td>
                                    <td>
                                      <span className="badge badge-primary">{typeMeta?.label ?? ng.type}</span>
                                    </td>
                                    <td className="mono muted">{ng.target}</td>
                                    <td>
                                      <span className={`badge ${ng.enabled ? 'badge-success' : ''}`}>
                                        {ng.enabled ? 'Enabled' : 'Disabled'}
                                      </span>
                                    </td>
                                    <td>
                                      <div className="row" style={{ gap: 6 }}>
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          onClick={() => handleTestNotifyGroup({ name: ng.name, type: ng.type, target: ng.target }, false)}
                                        >
                                          Test
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          onClick={() => {
                                            setNgTestResult(null);
                                            handleEditNotifyGroup(ng);
                                          }}
                                        >
                                          Edit
                                        </button>
                                        <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteNotifyGroup(ng)}>
                                          Delete
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}

                {showNotifyGroupModal && (() => {
                  const selectedMeta = NOTIFY_CHANNEL_OPTIONS.find((o) => o.value === newNotifyGroup.type);
                  return (
                    <div className="modal-backdrop" onClick={() => { setShowNotifyGroupModal(false); setEditingNotifyGroupId(null); setNgTestResult(null); }}>
                      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSaveNotifyGroup}>
                        <div className="modal-header">
                          <h3 className="modal-title">{editingNotifyGroupId ? 'Edit Notify Group' : 'Add Notify Group'}</h3>
                          <button type="button" className="btn btn-sm" onClick={() => { setShowNotifyGroupModal(false); setEditingNotifyGroupId(null); setNgTestResult(null); }}>Close</button>
                        </div>
                        <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                          <div className="field">
                            <label>Name</label>
                            <input
                              className="input"
                              placeholder="e.g. Payments Releases"
                              value={newNotifyGroup.name}
                              onChange={(e) => setNewNotifyGroup({ ...newNotifyGroup, name: e.target.value })}
                              required
                            />
                          </div>
                          <div className="field">
                            <label>Channel Type</label>
                            <select
                              className="select"
                              style={{ width: '100%' }}
                              value={newNotifyGroup.type}
                              onChange={(e) => {
                                setNgTestResult(null);
                                setNewNotifyGroup({ ...newNotifyGroup, type: e.target.value as NotifyChannelType });
                              }}
                            >
                              {NOTIFY_CHANNEL_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="field" style={{ gridColumn: '1 / -1' }}>
                            <label>Target (Webhook URL / Channel ID / Recipients)</label>
                            <input
                              className="input mono"
                              placeholder={selectedMeta?.placeholder ?? 'Target endpoint or recipient list'}
                              value={newNotifyGroup.target}
                              onChange={(e) => {
                                setNgTestResult(null);
                                setNewNotifyGroup({ ...newNotifyGroup, target: e.target.value });
                              }}
                              required
                            />
                          </div>
                          <div className="field" style={{ gridColumn: '1 / -1' }}>
                            <label>Description</label>
                            <input
                              className="input"
                              placeholder="Brief description of when this group is notified"
                              value={newNotifyGroup.description}
                              onChange={(e) => setNewNotifyGroup({ ...newNotifyGroup, description: e.target.value })}
                            />
                          </div>
                          <div className="field" style={{ gridColumn: '1 / -1' }}>
                            <label className="row" style={{ cursor: 'pointer' }}>
                              <input
                                type="checkbox"
                                checked={newNotifyGroup.enabled}
                                onChange={(e) => setNewNotifyGroup({ ...newNotifyGroup, enabled: e.target.checked })}
                              />
                              <span>Enabled</span>
                            </label>
                          </div>
                          {ngTestResult && (
                            <div
                              style={{
                                gridColumn: '1 / -1',
                                padding: '8px 12px',
                                borderRadius: 8,
                                fontSize: 12,
                                background: ngTestResult.ok ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                                color: ngTestResult.ok ? '#065f46' : '#991b1b',
                                border: `1px solid ${ngTestResult.ok ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                              }}
                            >
                              {ngTestResult.message}
                            </div>
                          )}
                        </div>
                        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 16 }}>
                          <button
                            type="button"
                            className="btn"
                            disabled={testingNg || !newNotifyGroup.target.trim()}
                            onClick={() => handleTestNotifyGroup({ name: newNotifyGroup.name, type: newNotifyGroup.type, target: newNotifyGroup.target }, true)}
                          >
                            {testingNg ? 'Testing...' : 'Test Notification'}
                          </button>
                          <div className="row" style={{ gap: 8 }}>
                            <button type="button" className="btn" onClick={() => { setShowNotifyGroupModal(false); setEditingNotifyGroupId(null); setNgTestResult(null); }}>Cancel</button>
                            <button type="submit" className="btn btn-primary">{editingNotifyGroupId ? 'Save Changes' : 'Add Notify Group'}</button>
                          </div>
                        </div>
                      </form>
                    </div>
                  );
                })()}

                {tagsView && (() => {
                  const ciOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://fluxa.example.com';
                  const curlSnippet = `curl -X POST "${ciOrigin}/api/services/${tagsView.slug}/tags" \\
  -H "Content-Type: application/json" \\
  -H "X-Fluxa-CI-Token: <YOUR_CI_TOKEN>" \\
  -d '{"name":"$CI_COMMIT_TAG","commitSha":"$CI_COMMIT_SHORT_SHA"}'`;
                  return (
                    <div className="modal-backdrop" onClick={() => setTagsView(null)}>
                      <div className="modal" style={{ maxWidth: 680, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                          <h3 className="modal-title">Tags for <span className="mono">{tagsView.slug}</span></h3>
                          <button type="button" className="btn btn-sm" onClick={() => setTagsView(null)}>Close</button>
                        </div>

                        <form onSubmit={handleAddServiceTag} style={{ marginBottom: 16 }}>
                          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr) auto', gap: 8, alignItems: 'end' }}>
                            <div className="field">
                              <label>Tag / Version</label>
                              <input
                                className="input mono"
                                placeholder="v1.0.0"
                                value={newTagForm.name}
                                onChange={(e) => setNewTagForm({ ...newTagForm, name: e.target.value })}
                                required
                              />
                            </div>
                            <div className="field">
                              <label>Commit SHA (optional)</label>
                              <input
                                className="input mono"
                                placeholder="abc1234"
                                value={newTagForm.commitSha}
                                onChange={(e) => setNewTagForm({ ...newTagForm, commitSha: e.target.value })}
                              />
                            </div>
                            <button type="submit" className="btn btn-primary" style={{ height: 36 }} disabled={tagSaving}>
                              {tagSaving ? 'Adding...' : '+ Add Tag'}
                            </button>
                          </div>
                        </form>

                        <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto', marginBottom: 16 }}>
                          <table>
                            <thead>
                              <tr>
                                <th>Tag</th>
                                <th>Commit</th>
                                <th>Source</th>
                                <th style={{ width: 84 }}>Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {tagsView.tags.length === 0 ? (
                                <tr>
                                  <td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 14 }}>
                                    No tags yet. Add one manually above or push from CI below.
                                  </td>
                                </tr>
                              ) : (
                                tagsView.tags.map((t) => (
                                  <tr key={t.id ?? t.name}>
                                    <td className="mono"><strong>{t.name}</strong></td>
                                    <td className="mono muted">{t.commitSha || '—'}</td>
                                    <td>
                                      <span className={`badge ${t.source === 'ci' ? 'badge-success' : t.source === 'manual' ? 'badge-primary' : ''}`}>
                                        {t.source ?? tagsView.provider ?? 'git'}
                                      </span>
                                    </td>
                                    <td>
                                      {t.id ? (
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-danger"
                                          onClick={() => handleDeleteServiceTag(t.id!, t.name)}
                                        >
                                          Delete
                                        </button>
                                      ) : (
                                        <span className="muted" style={{ fontSize: 12 }}>remote</span>
                                      )}
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>

                        <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
                          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                            <strong style={{ fontSize: 12 }}>Push Tags from CI (GitLab CI / GitHub Actions / Jenkins)</strong>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                void navigator.clipboard?.writeText(curlSnippet);
                                notify('CI curl snippet copied');
                              }}
                            >
                              Copy
                            </button>
                          </div>
                          <pre className="mono" style={{ margin: 0, fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                            {curlSnippet}
                          </pre>
                          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
                            Manage CI tokens in <strong>Audit &amp; RBAC → CI API Tokens</strong>.
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </>
            );
          })()}

          {tab === 'releases' && (() => {
            const nowMs = Date.now();
            const rangeMsMap: Record<string, number> = {
              '1h': 60 * 60 * 1000,
              '6h': 6 * 60 * 60 * 1000,
              '24h': 24 * 60 * 60 * 1000,
              '7d': 7 * 24 * 60 * 60 * 1000,
              '30d': 30 * 24 * 60 * 60 * 1000,
            };
            const minTimeMs =
              releaseFilters.timeRange === 'custom'
                ? (releaseFilters.fromTime ? new Date(releaseFilters.fromTime).getTime() : null)
                : releaseFilters.timeRange !== 'all'
                  ? nowMs - (rangeMsMap[releaseFilters.timeRange] ?? 0)
                  : null;
            const maxTimeMs =
              releaseFilters.timeRange === 'custom' && releaseFilters.toTime
                ? new Date(releaseFilters.toTime).getTime()
                : null;

            const filteredReleases = releases.filter((r) => {
              if (releaseFilters.keyword.trim()) {
                const kw = releaseFilters.keyword.trim().toLowerCase();
                const hay = `${r.releaseKey} ${r.title} ${r.description}`.toLowerCase();
                if (!hay.includes(kw)) return false;
              }
              if (releaseFilters.systemId !== 'all' && r.systemId !== releaseFilters.systemId) return false;
              if (releaseFilters.workflowId !== 'all' && r.workflowId !== releaseFilters.workflowId) return false;
              if (releaseFilters.statusKey !== 'all' && r.statusKey !== releaseFilters.statusKey) return false;
              if (
                releaseFilters.serviceId !== 'all' &&
                !r.items.some((item) => item.serviceId === releaseFilters.serviceId)
              ) {
                return false;
              }
              if (releaseFilters.envKey !== 'all') {
                const envRuns = r.deployments.filter((d) => d.envKey === releaseFilters.envKey);
                if (envRuns.length === 0) return false;
                if (minTimeMs !== null || maxTimeMs !== null) {
                  const matchesEnvTime = envRuns.some((d) => {
                    const ts = d.startedAt ?? d.finishedAt ?? r.updatedAt ?? r.createdAt ?? 0;
                    if (minTimeMs !== null && ts < minTimeMs) return false;
                    if (maxTimeMs !== null && ts > maxTimeMs) return false;
                    return true;
                  });
                  if (!matchesEnvTime) return false;
                }
              } else if (minTimeMs !== null || maxTimeMs !== null) {
                const candidates: number[] = [];
                if (r.createdAt) candidates.push(r.createdAt);
                if (r.updatedAt) candidates.push(r.updatedAt);
                for (const d of r.deployments) {
                  if (d.startedAt) candidates.push(d.startedAt);
                  if (d.finishedAt) candidates.push(d.finishedAt);
                }
                const matchesAny = candidates.some((ts) => {
                  if (minTimeMs !== null && ts < minTimeMs) return false;
                  if (maxTimeMs !== null && ts > maxTimeMs) return false;
                  return true;
                });
                if (!matchesAny) return false;
              }
              if (releaseFilters.reporter.trim()) {
                const q = releaseFilters.reporter.trim().toLowerCase();
                const rep = `${r.reporterName ?? ''} ${r.reporterEmail}`.toLowerCase();
                if (!rep.includes(q)) return false;
              }
              if (releaseFilters.assignee.trim()) {
                const q = releaseFilters.assignee.trim().toLowerCase();
                const asg = `${r.assigneeName ?? ''} ${r.assigneeEmail ?? ''}`.toLowerCase();
                if (!asg.includes(q)) return false;
              }
              return true;
            });

            const activeFilterChips: Array<{ key: string; label: string; onClear: () => void }> = [];
            if (releaseFilters.keyword.trim()) {
              activeFilterChips.push({
                key: 'keyword',
                label: `Keyword: ${releaseFilters.keyword.trim()}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, keyword: '' })),
              });
            }
            if (releaseFilters.systemId !== 'all') {
              const sysName = systems.find((s) => s.id === releaseFilters.systemId)?.name ?? releaseFilters.systemId;
              activeFilterChips.push({
                key: 'system',
                label: `System: ${sysName}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, systemId: 'all' })),
              });
            }
            if (releaseFilters.serviceId !== 'all') {
              const svcSlug = services.find((s) => s.id === releaseFilters.serviceId)?.slug ?? releaseFilters.serviceId;
              activeFilterChips.push({
                key: 'service',
                label: `Service: ${svcSlug}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, serviceId: 'all' })),
              });
            }
            if (releaseFilters.statusKey !== 'all') {
              activeFilterChips.push({
                key: 'status',
                label: `Status: ${releaseFilters.statusKey}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, statusKey: 'all' })),
              });
            }
            if (releaseFilters.workflowId !== 'all') {
              const wfName = workflows.find((w) => w.id === releaseFilters.workflowId)?.name ?? releaseFilters.workflowId;
              activeFilterChips.push({
                key: 'workflow',
                label: `Workflow: ${wfName}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, workflowId: 'all' })),
              });
            }
            if (releaseFilters.envKey !== 'all') {
              activeFilterChips.push({
                key: 'env',
                label: `Env: ${releaseFilters.envKey}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, envKey: 'all' })),
              });
            }
            if (releaseFilters.timeRange !== 'all') {
              const timeLabel =
                releaseFilters.timeRange === 'custom'
                  ? `${releaseFilters.fromTime || '...'} ~ ${releaseFilters.toTime || '...'}`
                  : `Last ${releaseFilters.timeRange}`;
              activeFilterChips.push({
                key: 'time',
                label: `Time: ${timeLabel}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, timeRange: 'all', fromTime: '', toTime: '' })),
              });
            }
            if (releaseFilters.reporter.trim()) {
              activeFilterChips.push({
                key: 'reporter',
                label: `Reporter: ${releaseFilters.reporter.trim()}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, reporter: '' })),
              });
            }
            if (releaseFilters.assignee.trim()) {
              activeFilterChips.push({
                key: 'assignee',
                label: `Assignee: ${releaseFilters.assignee.trim()}`,
                onClear: () => setReleaseFilters((f) => ({ ...f, assignee: '' })),
              });
            }

            const exportFilteredToCsv = () => {
              const escapeCsv = (val: string) => {
                if (/[",\n\r]/.test(val)) return `"${val.replace(/"/g, '""')}"`;
                return val;
              };
              const header = [
                'Key',
                'Title',
                'System',
                'Workflow',
                'Services',
                'Status',
                'Reporter',
                'Assignee',
                'CC To',
                'Last Staging Deploy',
                'Last Prod Deploy',
                'Created At',
              ];
              const rows = filteredReleases.map((r) => {
                const lastStg = r.deployments.find((d) => d.envKey === 'staging')?.startedAt;
                const lastProd = r.deployments.find((d) => d.envKey === 'prod')?.startedAt;
                return [
                  r.releaseKey,
                  r.title,
                  r.systemName,
                  r.workflowName,
                  r.items.map((i) => `${i.serviceSlug}@${i.targetVersion}`).join('; '),
                  r.statusKey,
                  r.reporterName ?? r.reporterEmail,
                  r.assigneeName ?? r.assigneeEmail ?? '',
                  r.ccTo ?? '',
                  lastStg ? new Date(lastStg).toISOString() : '',
                  lastProd ? new Date(lastProd).toISOString() : '',
                  r.createdAt ? new Date(r.createdAt).toISOString() : '',
                ]
                  .map((v) => escapeCsv(String(v)))
                  .join(',');
              });
              const csvContent = `\uFEFF${[header.join(','), ...rows].join('\r\n')}`;
              const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              const dateTag = new Date().toISOString().slice(0, 10);
              link.href = url;
              link.download = `fluxa-releases-${dateTag}.csv`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
              notify(`Exported ${filteredReleases.length} release(s) to CSV`);
            };
            const selectedRelease = releases.find((r) => r.id === selectedReleaseId || r.releaseKey === selectedReleaseId) ?? null;
            const isQaOnly = Boolean(
              currentUser &&
                !currentUser.access.isSysAdmin &&
                !currentUser.access.permissions.includes('*') &&
                !currentUser.access.permissions.includes('release:create'),
            );

            if (releaseView === 'create') {
              const systemServices = services.filter((s) => s.systemId === newRel.systemId);
              return (
                <div className="card">
                  <div className="card-header">
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setCreateReleaseErrors([]);
                          navigate({ page: 'releases' });
                        }}
                      >
                        ← Back to Releases
                      </button>
                      <h2 className="card-title">Create Release</h2>
                    </div>
                  </div>
                  <form onSubmit={handleCreateRelease} noValidate style={{ width: '100%' }}>
                    {createReleaseErrors.length > 0 && (
                      <div
                        role="alert"
                        style={{
                          marginBottom: 16,
                          padding: '10px 14px',
                          borderRadius: 8,
                          background: '#fef2f2',
                          border: '1px solid #fecaca',
                          color: '#991b1b',
                          fontSize: 13,
                        }}
                      >
                        <strong>Cannot create release:</strong>
                        <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                          {createReleaseErrors.map((err, i) => (
                            <li key={i}>{err}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="field">
                      <label>Title</label>
                      <input
                        className="input"
                        placeholder="Enter release title"
                        value={newRel.title}
                        onChange={(e) => setNewRel({ ...newRel, title: e.target.value })}
                        required
                      />
                    </div>

                    <div className="field" style={{ marginTop: 14 }}>
                      <label>Workflow</label>
                      <select
                        className="select"
                        value={newRel.workflowId}
                        onChange={(e) => {
                          const nextWf = e.target.value;
                          setNewRel({ ...newRel, workflowId: nextWf });
                          setCreateReleaseErrors([]);
                          setStagedEnvChanges([]);
                          setEditingEnvRow(null);
                          if (nextWf === 'wf-env-vars') {
                            setServiceSlots((prev) => [
                              prev[0] ?? { serviceId: '', targetVersion: '' },
                              ...Array.from({ length: 5 }, () => ({ serviceId: '', targetVersion: '' })),
                            ]);
                          }
                        }}
                      >
                        {workflows.map((wf) => (
                          <option key={wf.id} value={wf.id}>
                            {wf.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field" style={{ marginTop: 14 }}>
                      <label>System</label>
                      <select
                        className="select"
                        value={newRel.systemId}
                        onChange={(e) => {
                          const nextSystemId = e.target.value;
                          setNewRel({ ...newRel, systemId: nextSystemId });
                          setStagedEnvChanges([]);
                          setEditingEnvRow(null);
                          setServiceSlots(Array.from({ length: 6 }, () => ({ serviceId: '', targetVersion: '' })));
                        }}
                      >
                        {systems.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    {newRel.workflowId === 'wf-env-vars' ? (() => {
                      const singleSlot = serviceSlots[0] ?? { serviceId: '', targetVersion: '' };
                      const singleSvcId = singleSlot.serviceId;
                      const stageChange = (change: EnvChangeItem) => {
                        setStagedEnvChanges((prev) => {
                          const rest = prev.filter(
                            (c) => !(c.envKey === change.envKey && c.key === change.key),
                          );
                          return [...rest, change];
                        });
                      };
                      const unstageChange = (envKey: 'staging' | 'prod', key: string) => {
                        setStagedEnvChanges((prev) =>
                          prev.filter((c) => !(c.envKey === envKey && c.key === key)),
                        );
                      };
                      const renderEnvEditor = (envKey: 'staging' | 'prod', envLabel: string) => {
                        // Show effective vars for this service (service overrides system)
                        const mergedByKey = new Map<string, EnvVarRow>();
                        for (const ev of envVars) {
                          if (ev.envKey === envKey && ev.scope === 'system' && ev.scopeId === newRel.systemId) {
                            mergedByKey.set(ev.key, ev);
                          }
                        }
                        if (singleSvcId) {
                          for (const ev of envVars) {
                            if (ev.envKey === envKey && ev.scope === 'service' && ev.scopeId === singleSvcId) {
                              mergedByKey.set(ev.key, ev);
                            }
                          }
                        }
                        const existingRows = Array.from(mergedByKey.values()).sort((a, b) => a.key.localeCompare(b.key));
                        const addedRows = stagedEnvChanges.filter(
                          (c) =>
                            c.envKey === envKey &&
                            c.op === 'create' &&
                            !existingRows.some((r) => r.key === c.key),
                        );

                        return (
                          <div
                            key={envKey}
                            style={{
                              marginTop: 14,
                              padding: 14,
                              borderRadius: 8,
                              border: '1px solid var(--border)',
                              background: 'var(--surface-muted)',
                            }}
                          >
                            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
                              <strong style={{ fontSize: 14 }}>{envLabel} Environment Variables</strong>
                              <span className="badge mono">{envKey}</span>
                            </div>

                            <div className="table-wrap" style={{ background: 'var(--surface)', borderRadius: 6 }}>
                              <table>
                                <thead>
                                  <tr>
                                    <th>Key</th>
                                    <th>Value</th>
                                    <th>Status</th>
                                    <th style={{ width: 170 }}>Actions</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {existingRows.length === 0 && addedRows.length === 0 && (
                                    <tr>
                                      <td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 14 }}>
                                        No environment variables found for this environment.
                                      </td>
                                    </tr>
                                  )}
                                  {existingRows.map((ev) => {
                                    const staged = stagedEnvChanges.find(
                                      (c) => c.envKey === envKey && c.key === ev.key,
                                    );
                                    const isEditing =
                                      editingEnvRow?.envKey === envKey &&
                                      editingEnvRow?.key === ev.key;
                                    return (
                                      <tr key={ev.id}>
                                        <td className="mono"><strong>{ev.key}</strong></td>
                                        <td className="mono">
                                          {isEditing ? (
                                            <div className="row" style={{ gap: 6 }}>
                                              <input
                                                className="input mono"
                                                style={{ minWidth: 160 }}
                                                value={editingEnvRow.value}
                                                onChange={(e) => setEditingEnvRow({ ...editingEnvRow, value: e.target.value })}
                                              />
                                              <label className="row" style={{ gap: 4, fontSize: 12, cursor: 'pointer' }}>
                                                <input
                                                  type="checkbox"
                                                  checked={editingEnvRow.isSecret}
                                                  onChange={(e) => setEditingEnvRow({ ...editingEnvRow, isSecret: e.target.checked })}
                                                />
                                                Secret
                                              </label>
                                            </div>
                                          ) : staged?.op === 'delete' ? (
                                            <span className="muted" style={{ textDecoration: 'line-through' }}>{ev.value}</span>
                                          ) : staged?.op === 'update' ? (
                                            <span>
                                              <span className="muted" style={{ textDecoration: 'line-through', marginRight: 6 }}>{ev.value}</span>
                                              <strong>{staged.isSecret ? '********' : staged.value}</strong>
                                            </span>
                                          ) : (
                                            ev.value
                                          )}
                                        </td>
                                        <td>
                                          {staged ? (
                                            <span className={`badge ${staged.op === 'delete' ? 'badge-danger' : 'badge-primary'}`}>
                                              {staged.op.toUpperCase()}
                                            </span>
                                          ) : (
                                            <span className="muted" style={{ fontSize: 12 }}>unchanged</span>
                                          )}
                                        </td>
                                        <td>
                                          <div className="row" style={{ gap: 6 }}>
                                            {isEditing ? (
                                              <>
                                                <button
                                                  type="button"
                                                  className="btn btn-primary btn-sm"
                                                  onClick={() => {
                                                    stageChange({
                                                      envKey,
                                                      scope: 'service',
                                                      op: 'update',
                                                      key: ev.key,
                                                      value: editingEnvRow.value,
                                                      isSecret: editingEnvRow.isSecret,
                                                    });
                                                    setEditingEnvRow(null);
                                                  }}
                                                >
                                                  Save
                                                </button>
                                                <button type="button" className="btn btn-sm" onClick={() => setEditingEnvRow(null)}>
                                                  Cancel
                                                </button>
                                              </>
                                            ) : (
                                              <>
                                                <button
                                                  type="button"
                                                  className="btn btn-sm"
                                                  onClick={() =>
                                                    setEditingEnvRow({
                                                      envKey,
                                                      scope: 'service',
                                                      key: ev.key,
                                                      value: staged?.op === 'update' ? staged.value : (ev.isSecret ? '' : ev.value),
                                                      isSecret: staged?.isSecret ?? ev.isSecret,
                                                    })
                                                  }
                                                >
                                                  Edit
                                                </button>
                                                {staged ? (
                                                  <button
                                                    type="button"
                                                    className="btn btn-sm"
                                                    onClick={() => unstageChange(envKey, ev.key)}
                                                  >
                                                    Undo
                                                  </button>
                                                ) : (
                                                  <button
                                                    type="button"
                                                    className="btn btn-danger btn-sm"
                                                    onClick={() =>
                                                      stageChange({
                                                        envKey,
                                                        scope: 'service',
                                                        op: 'delete',
                                                        key: ev.key,
                                                        value: '',
                                                        isSecret: ev.isSecret,
                                                      })
                                                    }
                                                  >
                                                    Delete
                                                  </button>
                                                )}
                                              </>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                  {addedRows.map((ch) => (
                                    <tr key={`new-${ch.envKey}-${ch.key}`}>
                                      <td className="mono"><strong>{ch.key}</strong></td>
                                      <td className="mono">{ch.isSecret ? '********' : ch.value}</td>
                                      <td><span className="badge badge-success">CREATE</span></td>
                                      <td>
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          onClick={() => unstageChange(ch.envKey, ch.key)}
                                        >
                                          Remove
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>

                            <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                              <input
                                className="input mono"
                                style={{ width: 210 }}
                                placeholder="NEW_VAR_KEY"
                                value={envDraft.envKey === envKey ? envDraft.key : ''}
                                onChange={(e) =>
                                  setEnvDraft({
                                    envKey,
                                    scope: 'service',
                                    key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''),
                                    value: envDraft.envKey === envKey ? envDraft.value : '',
                                    isSecret: envDraft.envKey === envKey ? envDraft.isSecret : false,
                                  })
                                }
                              />
                              <input
                                className="input mono"
                                style={{ flex: 1, minWidth: 180 }}
                                placeholder="value"
                                value={envDraft.envKey === envKey ? envDraft.value : ''}
                                onChange={(e) =>
                                  setEnvDraft({
                                    envKey,
                                    scope: 'service',
                                    key: envDraft.envKey === envKey ? envDraft.key : '',
                                    value: e.target.value,
                                    isSecret: envDraft.envKey === envKey ? envDraft.isSecret : false,
                                  })
                                }
                              />
                              <label className="row" style={{ gap: 4, fontSize: 12, cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={envDraft.envKey === envKey ? envDraft.isSecret : false}
                                  onChange={(e) =>
                                    setEnvDraft({
                                      envKey,
                                      scope: 'service',
                                      key: envDraft.envKey === envKey ? envDraft.key : '',
                                      value: envDraft.envKey === envKey ? envDraft.value : '',
                                      isSecret: e.target.checked,
                                    })
                                  }
                                />
                                Secret
                              </label>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => {
                                  if (envDraft.envKey !== envKey || !envDraft.key.trim()) {
                                    notify('Enter a variable key first', true);
                                    return;
                                  }
                                  if (!singleSvcId) {
                                    notify('Select a service first before adding a variable', true);
                                    return;
                                  }
                                  const key = envDraft.key.trim().toUpperCase();
                                  const exists = existingRows.some((ev) => ev.key === key);
                                  stageChange({
                                    envKey,
                                    scope: 'service',
                                    op: exists ? 'update' : 'create',
                                    key,
                                    value: envDraft.value,
                                    isSecret: envDraft.isSecret,
                                  });
                                  setEnvDraft({ envKey, scope: 'service', key: '', value: '', isSecret: false });
                                }}
                              >
                                + Add Variable
                              </button>
                            </div>
                          </div>
                        );
                      };

                      return (
                        <div className="field" style={{ marginTop: 16 }}>
                          <label>Service &amp; Version (single service only)</label>
                          <div style={{ maxWidth: 520 }}>
                            <ServiceVersionCascader
                              index={0}
                              services={systemServices}
                              serviceId={singleSlot.serviceId}
                              targetVersion={singleSlot.targetVersion}
                              tagsByService={tagsByService}
                              loadingServiceId={loadingTagSvcId}
                              onLoadTags={ensureServiceTags}
                              onChange={(val) => {
                                setServiceSlots([
                                  val,
                                  ...Array.from({ length: 5 }, () => ({ serviceId: '', targetVersion: '' })),
                                ]);
                                setStagedEnvChanges([]);
                                setEditingEnvRow(null);
                              }}
                            />
                          </div>
                          {renderEnvEditor('staging', 'Staging')}
                          {renderEnvEditor('prod', 'Production')}
                        </div>
                      );
                    })() : (
                      <div className="field" style={{ marginTop: 16 }}>
                        <label>Services &amp; Versions (up to 6)</label>
                        <div className="cascader-grid">
                          {serviceSlots.map((slot, idx) => (
                            <ServiceVersionCascader
                              key={idx}
                              index={idx}
                              services={systemServices}
                              serviceId={slot.serviceId}
                              targetVersion={slot.targetVersion}
                              tagsByService={tagsByService}
                              loadingServiceId={loadingTagSvcId}
                              onLoadTags={ensureServiceTags}
                              onChange={(val) =>
                                setServiceSlots((prev) => prev.map((item, i) => (i === idx ? val : item)))
                              }
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="field" style={{ marginTop: 16 }}>
                      <label>CC To (optional)</label>
                      <input
                        className="input"
                        placeholder="Comma-separated emails or usernames for future notifications, e.g. qa@fluxa.dev, lead@fluxa.dev"
                        value={newRel.ccTo}
                        onChange={(e) => setNewRel({ ...newRel, ccTo: e.target.value })}
                      />
                    </div>

                    <div className="field" style={{ marginTop: 16 }}>
                      <label>Change Details</label>
                      <textarea
                        className="textarea"
                        style={{ fontFamily: 'inherit', minHeight: 130 }}
                        placeholder="Describe changes, impact scope, verification steps, and rollback plan"
                        value={newRel.description}
                        onChange={(e) => setNewRel({ ...newRel, description: e.target.value })}
                      />
                    </div>

                    <div className="row" style={{ marginTop: 18 }}>
                      <button type="submit" className="btn btn-primary" disabled={isQaOnly}>Create Release</button>
                      <button type="button" className="btn" onClick={() => navigate({ page: 'releases' })}>Cancel</button>
                      {isQaOnly && <span className="muted">Your current role (QA) cannot create releases.</span>}
                    </div>
                  </form>
                </div>
              );
            }

            if (releaseView === 'detail' && selectedRelease) {
              const permittedTransitions = selectedRelease.availableTransitions.filter((t) => t.allowed);
              const wfForRelease = workflows.find((w) => w.id === selectedRelease.workflowId);
              const currentStatusMeta = wfForRelease?.statuses.find((s) => s.statusKey === selectedRelease.statusKey);
              const statusCategory = currentStatusMeta?.category ?? (
                selectedRelease.statusKey === 'draft' ? 'draft' :
                selectedRelease.statusKey === 'released' ? 'done' :
                selectedRelease.statusKey === 'rejected' || selectedRelease.statusKey === 'rolled_back' || selectedRelease.statusKey === 'conflict' || selectedRelease.statusKey === 'terminated' ? 'failed' :
                selectedRelease.statusKey === 'qa_review' || selectedRelease.statusKey === 'pending_approval' ? 'approval' :
                'in_progress'
              );
              const statusTriggerClass = statusCategory === 'deploying' ? 'status-in_progress' : `status-${statusCategory}`;
              const hasConflict = selectedRelease.statusKey === 'conflict' || (selectedRelease.conflictCheck && !selectedRelease.conflictCheck.passed);

              return (
                <>
                  <div className="detail-layout">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div className="card">
                        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
                          <h2 style={{ margin: 0, fontSize: 22 }}>{selectedRelease.title}</h2>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ flexShrink: 0 }}
                            onClick={() => navigate({ page: 'releases' })}
                          >
                            ← Back to Releases
                          </button>
                        </div>
                        <div className="row" style={{ gap: 8, borderBottom: '1px solid var(--border)', paddingBottom: 0, marginTop: 12 }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${releaseDetailTab === 'details' ? 'btn-primary' : ''}`}
                            style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
                            onClick={() => setReleaseDetailTab('details')}
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${releaseDetailTab === 'history' ? 'btn-primary' : ''}`}
                            style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}
                            onClick={() => setReleaseDetailTab('history')}
                          >
                            Activity Log ({selectedRelease.history?.length ?? 0})
                          </button>
                        </div>
                      </div>

                      {releaseDetailTab === 'details' ? (
                        <>
                          <div className="card">
                            <h3 className="card-title" style={{ marginBottom: 8 }}>Change Details</h3>
                            <p className="muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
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
                                    <th>Staging</th>
                                    <th>Production</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {selectedRelease.items.map((item) => {
                                    const stagingPrev = item.stagingPrevVersion || item.previousVersion || '—';
                                    const prodPrev = item.prodPrevVersion || item.previousVersion || '—';
                                    return (
                                      <tr key={item.id}>
                                        <td className="mono"><strong>{item.serviceSlug}</strong></td>
                                        <td className="mono">
                                          <span className="muted">{stagingPrev}</span>
                                          <span className="muted" style={{ margin: '0 6px' }}>→</span>
                                          <span className="badge badge-primary">{item.targetVersion}</span>
                                        </td>
                                        <td className="mono">
                                          <span className="muted">{prodPrev}</span>
                                          <span className="muted" style={{ margin: '0 6px' }}>→</span>
                                          <span className="badge badge-primary">{item.targetVersion}</span>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>

                          {(selectedRelease.workflowId === 'wf-env-vars' || (selectedRelease.envChanges?.length ?? 0) > 0) && (
                            <div className="card">
                              <h3 className="card-title" style={{ marginBottom: 12 }}>Environment Variable Changes</h3>
                              {(['staging', 'prod'] as const).map((envKey) => {
                                const list = (selectedRelease.envChanges ?? []).filter((c) => c.envKey === envKey);
                                return (
                                  <div key={envKey} style={{ marginBottom: envKey === 'staging' ? 14 : 0 }}>
                                    <div className="row" style={{ marginBottom: 6 }}>
                                      <strong style={{ fontSize: 13 }}>{envKey === 'staging' ? 'Staging' : 'Production'}</strong>
                                      <span className="badge mono">{list.length}</span>
                                    </div>
                                    {list.length === 0 ? (
                                      <div className="muted" style={{ fontSize: 12 }}>No variable changes for {envKey}.</div>
                                    ) : (
                                      <div className="table-wrap">
                                        <table>
                                          <thead>
                                            <tr>
                                              <th>Operation</th>
                                              <th>Key</th>
                                              <th>Value</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {list.map((ch, idx) => (
                                              <tr key={`${envKey}-${ch.key}-${idx}`}>
                                                <td>
                                                  <span className={`badge ${ch.op === 'delete' ? 'badge-danger' : ch.op === 'create' ? 'badge-success' : 'badge-primary'}`}>
                                                    {ch.op.toUpperCase()}
                                                  </span>
                                                </td>
                                                <td className="mono"><strong>{ch.key}</strong></td>
                                                <td className="mono">{ch.op === 'delete' ? '—' : ch.isSecret ? '********' : ch.value}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <div className="card">
                            <h3 className="card-title" style={{ marginBottom: 12 }}>Deployment Runs</h3>
                            {selectedRelease.deployments.length === 0 ? (
                              <div className="muted">No deployments triggered yet.</div>
                            ) : (
                              <div className="table-wrap">
                                <table>
                                  <thead>
                                    <tr>
                                      <th>Executed At</th>
                                      <th>Env</th>
                                      <th>Version</th>
                                      <th>Status</th>
                                      <th>Duration</th>
                                      <th>Artifacts</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {selectedRelease.deployments.map((d) => {
                                      const durationMs =
                                        d.startedAt && d.finishedAt ? Math.max(0, d.finishedAt - d.startedAt) : null;
                                      const durationLabel =
                                        durationMs === null
                                          ? '—'
                                          : durationMs >= 1000
                                            ? `${(durationMs / 1000).toFixed(2)}s`
                                            : `${durationMs}ms`;
                                      return (
                                        <tr key={d.id}>
                                          <td className="mono muted" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                                            {d.startedAt ? new Date(d.startedAt).toLocaleString() : '—'}
                                          </td>
                                          <td><span className="badge">{d.envKey}</span></td>
                                          <td className="mono">{d.version}</td>
                                          <td><span className={statusBadgeClass(d.status)}>{d.status}</span></td>
                                          <td className="mono" style={{ whiteSpace: 'nowrap' }}>{durationLabel}</td>
                                          <td>
                                            <div className="row">
                                              <button type="button" className="btn btn-sm" onClick={() => handleViewDeploymentArtifact(d.id, 'logs')}>Logs</button>
                                              <button type="button" className="btn btn-sm" onClick={() => handleViewDeploymentArtifact(d.id, 'snapshot')}>Snapshot</button>
                                            </div>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="card">
                          <h3 className="card-title" style={{ marginBottom: 12 }}>Activity Log</h3>
                          {!selectedRelease.history || selectedRelease.history.length === 0 ? (
                            <div className="muted">No activity recorded yet.</div>
                          ) : (
                            <div className="table-wrap">
                              <table>
                                <thead>
                                  <tr>
                                    <th>Time</th>
                                    <th>Actor</th>
                                    <th>Action</th>
                                    <th>Details</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {selectedRelease.history.map((entry) => (
                                    <tr key={entry.id}>
                                      <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                                        {new Date(entry.createdAt).toLocaleString()}
                                      </td>
                                      <td><strong>{entry.actorName || entry.actorEmail}</strong></td>
                                      <td><span className="badge mono">{entry.action}</span></td>
                                      <td className="mono muted" style={{ fontSize: 12, maxWidth: 480, wordBreak: 'break-word' }}>
                                        {entry.after ? JSON.stringify(entry.after) : '—'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div className="card">
                        <h3 className="card-title" style={{ marginBottom: 10 }}>Operations</h3>
                        <div
                          className="jira-status-dd"
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setStatusMenuOpen(false);
                          }}
                        >
                          <button
                            type="button"
                            className={`jira-status-trigger ${statusTriggerClass}`}
                            aria-haspopup="menu"
                            aria-expanded={statusMenuOpen}
                            disabled={Boolean(activeOperationLabel)}
                            onClick={() => setStatusMenuOpen((v) => !v)}
                          >
                            <span>{activeOperationLabel ?? (currentStatusMeta?.name ?? selectedRelease.statusKey)}</span>
                            <span style={{ fontSize: 11, opacity: 0.9 }}>▾</span>
                          </button>

                          {statusMenuOpen && (
                            <>
                              <div
                                className="jira-status-backdrop"
                                onClick={() => setStatusMenuOpen(false)}
                              />
                              <div className="jira-status-menu" role="menu">
                                {permittedTransitions.length === 0 ? (
                                  <div className="jira-status-empty">
                                    No actions available for your role
                                  </div>
                                ) : (
                                  permittedTransitions.map((tr) => {
                                    const isDanger = tr.transitionKey === 'rollback' || tr.transitionKey === 'terminate' || tr.transitionKey.includes('reject') || tr.toStatusKey === 'conflict' || tr.toStatusKey === 'terminated';
                                    return (
                                      <button
                                        key={tr.transitionKey}
                                        type="button"
                                        role="menuitem"
                                        className={`jira-status-item ${isDanger ? 'danger' : ''}`}
                                        onClick={() => handleTransition(selectedRelease.id, tr.transitionKey, tr.name)}
                                      >
                                        <span className="jira-status-item-label">{tr.name}</span>
                                        <span className="jira-status-item-target">→ {tr.toStatusKey}</span>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="card">
                        <h3 className="card-title" style={{ marginBottom: 8 }}>Details</h3>
                        <div className="detail-meta-row">
                          <span className="muted">System</span>
                          <strong>{selectedRelease.systemName}</strong>
                        </div>
                        <div className="detail-meta-row">
                          <span className="muted">Workflow</span>
                          <span>{selectedRelease.workflowName}</span>
                        </div>
                        <div className="detail-meta-row">
                          <span className="muted">Reporter</span>
                          <span>{selectedRelease.reporterName ?? selectedRelease.reporterEmail}</span>
                        </div>
                        <div className="detail-meta-row">
                          <span className="muted">Assignee</span>
                          <span>{selectedRelease.assigneeName ?? selectedRelease.assigneeEmail ?? '—'}</span>
                        </div>
                        <div className="detail-meta-row" style={{ alignItems: 'center' }}>
                          <span className="muted">CC To</span>
                          {editingCcTo ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, marginLeft: 10 }}>
                              <input
                                className="input"
                                placeholder="e.g. qa@fluxa.dev, lead@fluxa.dev"
                                value={ccToDraft}
                                onChange={(e) => setCcToDraft(e.target.value)}
                              />
                              <div className="row" style={{ gap: 6 }}>
                                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleSaveCcTo(selectedRelease.id)}>
                                  Save
                                </button>
                                <button type="button" className="btn btn-sm" onClick={() => setEditingCcTo(false)}>
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="row" style={{ gap: 8 }}>
                              <span>{selectedRelease.ccTo || '—'}</span>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setCcToDraft(selectedRelease.ccTo ?? '');
                                  setEditingCcTo(true);
                                }}
                              >
                                Edit
                              </button>
                            </div>
                          )}
                        </div>

                        {selectedRelease.conflictCheck &&
                          (selectedRelease.statusKey === 'conflict' || selectedRelease.statusKey === 'conflict_check') && (
                          <div
                            style={{
                              marginTop: 12,
                              padding: 10,
                              borderRadius: 8,
                              background: hasConflict ? '#fef2f2' : '#f0fdf4',
                              border: `1px solid ${hasConflict ? '#fecaca' : '#bbf7d0'}`,
                              fontSize: 12,
                            }}
                          >
                            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: hasConflict ? 6 : 0 }}>
                              <strong style={{ color: hasConflict ? '#991b1b' : '#166534' }}>
                                {selectedRelease.statusKey === 'conflict'
                                  ? `Conflict (${selectedRelease.conflictCheck.issues.length})`
                                  : hasConflict
                                    ? `Conflict Check Warnings (${selectedRelease.conflictCheck.issues.length})`
                                    : 'Conflict Check: Passed'}
                              </strong>
                            </div>
                            {hasConflict && (
                              <ul style={{ margin: 0, paddingLeft: 16, color: '#7f1d1d', lineHeight: 1.5 }}>
                                {selectedRelease.conflictCheck.issues.map((issue, i) => (
                                  <li key={i}>{issue.message}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {selectedRelease.windowCheck &&
                          (selectedRelease.statusKey === 'window_blocked' || selectedRelease.statusKey === 'window_check') && (
                          <div
                            style={{
                              marginTop: 12,
                              padding: 10,
                              borderRadius: 8,
                              background: selectedRelease.windowCheck.allowed ? '#f0fdf4' : '#fef2f2',
                              border: `1px solid ${selectedRelease.windowCheck.allowed ? '#86efac' : '#fecaca'}`,
                              fontSize: 12,
                            }}
                          >
                            <strong style={{ color: selectedRelease.windowCheck.allowed ? '#166534' : '#991b1b' }}>
                              {selectedRelease.windowCheck.allowed
                                ? 'Release Window: Open'
                                : 'Blocked: Outside Release Window'}
                            </strong>
                            <div style={{ marginTop: 4, color: selectedRelease.windowCheck.allowed ? '#14532d' : '#7f1d1d', lineHeight: 1.5 }}>
                              <div>{selectedRelease.windowCheck.reason}</div>
                              {!selectedRelease.windowCheck.allowed && selectedRelease.windowCheck.nextAllowedStartLocal && (
                                <div style={{ marginTop: 4 }}>
                                  Next allowed window:{' '}
                                  <strong className="mono">
                                    {selectedRelease.windowCheck.nextAllowedStartLocal} {selectedRelease.windowCheck.timezone}
                                  </strong>
                                </div>
                              )}
                              {selectedRelease.statusKey === 'window_blocked' && (
                                <div style={{ marginTop: 4 }}>
                                  Use <strong>Retry Window Check</strong> once inside the window, or an <strong>admin</strong> can trigger <strong>Emergency Deploy Prod</strong> for urgent releases.
                                </div>
                              )}
                            </div>
                          </div>
                        )}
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
              <>
                {releaseCalendar && (
                  <div
                    className={`release-window-banner ${releaseCalendar.status.allowed ? 'is-allowed' : 'is-blocked'}`}
                  >
                    <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span
                        className={`release-window-dot ${releaseCalendar.status.allowed ? 'is-allowed' : 'is-blocked'}`}
                      />
                      <div>
                        <strong>
                          {releaseCalendar.status.allowed
                            ? 'Release Window Open'
                            : 'Release Window Closed'}
                        </strong>
                        <div style={{ fontSize: 12, marginTop: 2, opacity: 0.9 }}>
                          {releaseCalendar.status.allowed ? (
                            <>
                              Current window ends:{' '}
                              <strong className="mono">
                                {releaseCalendar.status.currentWindowEndLocal} {releaseCalendar.status.timezone}
                              </strong>
                            </>
                          ) : (
                            <>
                              Next available release window:{' '}
                              <strong className="mono">
                                {releaseCalendar.status.nextAllowedStartLocal
                                  ? `${releaseCalendar.status.nextAllowedStartLocal} ${releaseCalendar.status.timezone}`
                                  : 'None scheduled'}
                              </strong>
                              {' · '}
                              <span>{releaseCalendar.status.reason}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => navigate({ page: 'calendar' })}
                    >
                      View Release Calendar
                    </button>
                  </div>
                )}
                <div className="card">
                  <div className="card-header">
                    <div className="row" style={{ gap: 8 }}>
                      <h2 className="card-title">Releases</h2>
                      <span className="muted" style={{ fontSize: 12 }}>
                        ({filteredReleases.length}/{releases.length})
                      </span>
                    </div>
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setReleaseFilterDraft(releaseFilters);
                          setShowFilterModal(true);
                        }}
                      >
                        Filter{activeFilterChips.length > 0 ? ` (${activeFilterChips.length})` : ''}
                      </button>
                      {activeFilterChips.length > 0 && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setReleaseFilters(EMPTY_RELEASE_FILTER)}
                          >
                            Clear Filters
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={filteredReleases.length === 0}
                            onClick={exportFilteredToCsv}
                          >
                            Export CSV
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={isQaOnly}
                        title={isQaOnly ? 'QA role cannot create releases' : 'Create a new release'}
                        onClick={() => navigate({ page: 'release-new' })}
                      >
                        + Create Release
                      </button>
                    </div>
                  </div>

                  {activeFilterChips.length > 0 && (
                    <div
                      className="row"
                      style={{
                        gap: 8,
                        flexWrap: 'wrap',
                        padding: '10px 12px',
                        marginBottom: 14,
                        borderRadius: 8,
                        background: 'var(--surface-muted)',
                        border: '1px solid var(--border)',
                        alignItems: 'center',
                      }}
                    >
                      <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Active Filters:</span>
                      {activeFilterChips.map((chip) => (
                        <span
                          key={chip.key}
                          className="badge badge-primary"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 8px' }}
                        >
                          <span>{chip.label}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${chip.label}`}
                            onClick={chip.onClear}
                            style={{
                              background: 'transparent',
                              border: 0,
                              color: 'inherit',
                              cursor: 'pointer',
                              padding: 0,
                              fontSize: 13,
                              lineHeight: 1,
                              opacity: 0.85,
                            }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => setReleaseFilters(EMPTY_RELEASE_FILTER)}
                      >
                        Clear All
                      </button>
                    </div>
                  )}

                  <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Key</th>
                        <th>Title</th>
                        <th>System</th>
                        <th>Services</th>
                        <th>Status</th>
                        <th>Reporter</th>
                        <th>Assignee</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredReleases.length === 0 && (
                        <tr>
                          <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                            No releases found.
                          </td>
                        </tr>
                      )}
                      {filteredReleases.map((rel) => (
                        <tr
                          key={rel.id}
                          className="ticket-row"
                          onClick={() => navigate({ page: 'release-detail', key: rel.releaseKey })}
                        >
                          <td className="mono" style={{ fontWeight: 700, color: 'var(--primary)' }}>{rel.releaseKey}</td>
                          <td>
                            <strong>{rel.title}</strong>
                          </td>
                          <td>{rel.systemName}</td>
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
                          <td className="muted">{rel.reporterName ?? rel.reporterEmail}</td>
                          <td className="muted">{rel.assigneeName ?? rel.assigneeEmail ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {showFilterModal && (
                <div className="modal-backdrop" onClick={() => setShowFilterModal(false)}>
                  <form
                    className="modal modal-lg"
                    onClick={(e) => e.stopPropagation()}
                    onSubmit={(e) => {
                      e.preventDefault();
                      setReleaseFilters(releaseFilterDraft);
                      setShowFilterModal(false);
                    }}
                  >
                    <div className="modal-header">
                      <h3 className="modal-title">Filter Releases</h3>
                      <button type="button" className="btn btn-sm" onClick={() => setShowFilterModal(false)}>
                        Close
                      </button>
                    </div>
                    <div className="form-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                      <div className="field">
                        <label>Keyword (Key / Title / Description)</label>
                        <input
                          className="input"
                          placeholder="e.g. checkout, REL-102"
                          value={releaseFilterDraft.keyword}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, keyword: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Status</label>
                        <select
                          className="select"
                          value={releaseFilterDraft.statusKey}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, statusKey: e.target.value })}
                        >
                          <option value="all">All Statuses</option>
                          <option value="draft">draft</option>
                          <option value="conflict_check">conflict_check</option>
                          <option value="conflict">conflict</option>
                          <option value="staging_deploying">staging_deploying</option>
                          <option value="qa_review">qa_review</option>
                          <option value="pending_approval">pending_approval</option>
                          <option value="approved">approved</option>
                          <option value="window_check">window_check</option>
                          <option value="window_blocked">window_blocked</option>
                          <option value="deploying">deploying</option>
                          <option value="released">released</option>
                          <option value="rolled_back">rolled_back</option>
                          <option value="rejected">rejected</option>
                          <option value="terminated">terminated</option>
                          <option value="failed">failed</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>System</label>
                        <select
                          className="select"
                          value={releaseFilterDraft.systemId}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, systemId: e.target.value })}
                        >
                          <option value="all">All Systems</option>
                          {systems.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.code})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Service</label>
                        <select
                          className="select"
                          value={releaseFilterDraft.serviceId}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, serviceId: e.target.value })}
                        >
                          <option value="all">All Services</option>
                          {services.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.slug}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Workflow</label>
                        <select
                          className="select"
                          value={releaseFilterDraft.workflowId}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, workflowId: e.target.value })}
                        >
                          <option value="all">All Workflows</option>
                          {workflows.map((wf) => (
                            <option key={wf.id} value={wf.id}>
                              {wf.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Deployed Environment</label>
                        <select
                          className="select"
                          value={releaseFilterDraft.envKey}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, envKey: e.target.value })}
                        >
                          <option value="all">Any Environment</option>
                          <option value="staging">staging</option>
                          <option value="prod">prod</option>
                        </select>
                      </div>
                      <div className="field">
                        <label>Reporter</label>
                        <input
                          className="input"
                          placeholder="Name or email"
                          value={releaseFilterDraft.reporter}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, reporter: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label>Assignee</label>
                        <input
                          className="input"
                          placeholder="Name or email"
                          value={releaseFilterDraft.assignee}
                          onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, assignee: e.target.value })}
                        />
                      </div>
                      <div className="field" style={{ gridColumn: '1 / -1' }}>
                        <label>Time Range</label>
                        <select
                          className="select"
                          style={{ width: '100%' }}
                          value={releaseFilterDraft.timeRange}
                          onChange={(e) =>
                            setReleaseFilterDraft({
                              ...releaseFilterDraft,
                              timeRange: e.target.value as ReleaseFilterCriteria['timeRange'],
                            })
                          }
                        >
                          <option value="all">Any Time</option>
                          <option value="1h">Last 1 hour</option>
                          <option value="6h">Last 6 hours</option>
                          <option value="24h">Last 24 hours</option>
                          <option value="7d">Last 7 days</option>
                          <option value="30d">Last 30 days</option>
                          <option value="custom">Custom range</option>
                        </select>
                      </div>
                      {releaseFilterDraft.timeRange === 'custom' && (
                        <>
                          <div className="field">
                            <label>From</label>
                            <input
                              type="datetime-local"
                              className="input"
                              value={releaseFilterDraft.fromTime}
                              onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, fromTime: e.target.value })}
                            />
                          </div>
                          <div className="field">
                            <label>To</label>
                            <input
                              type="datetime-local"
                              className="input"
                              value={releaseFilterDraft.toTime}
                              onChange={(e) => setReleaseFilterDraft({ ...releaseFilterDraft, toTime: e.target.value })}
                            />
                          </div>
                        </>
                      )}
                    </div>
                    <div className="modal-footer">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setReleaseFilterDraft(EMPTY_RELEASE_FILTER)}
                      >
                        Reset
                      </button>
                      <button type="button" className="btn" onClick={() => setShowFilterModal(false)}>
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-primary">
                        Apply Filters
                      </button>
                    </div>
                  </form>
                </div>
              )}
              </>
            );
          })()}

          {tab === 'calendar' && releaseCalendar && (
            <ReleaseCalendarPage
              calendar={releaseCalendar}
              onUpdated={(next) => setReleaseCalendar(next)}
              onNotify={notify}
            />
          )}

          {tab === 'workflows' && canAccessTab('workflows') && (() => {
            const selectedWorkflow = workflows.find((wf) => wf.id === selectedWorkflowId) ?? null;
            return (
              <>
                <div className="card">
                  <div className="card-header" style={{ marginBottom: 0 }}>
                    <h2 className="card-title">Workflow</h2>
                    <div style={{ minWidth: 280 }}>
                      <select
                        className="select"
                        style={{ width: '100%' }}
                        value={selectedWorkflowId}
                        onChange={(e) => setSelectedWorkflowId(e.target.value)}
                      >
                        <option value="">-- Select a workflow --</option>
                        {workflows.map((wf) => (
                          <option key={wf.id} value={wf.id}>
                            {wf.name} ({wf.id})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {selectedWorkflow ? (
                  <WorkflowEditor
                    key={selectedWorkflow.id}
                    workflow={selectedWorkflow}
                    onRefresh={refreshAll}
                    onNotify={notify}
                  />
                ) : (
                  <div className="card">
                    <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                      Select a workflow from the dropdown above to view and edit its diagram, statuses, transitions, and conflict rules.
                    </div>
                  </div>
                )}

                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">Rule Tester</h2>
                    <button type="button" className="btn btn-primary btn-sm" onClick={handleEvalRule}>Evaluate as {currentUser?.email ?? 'guest'}</button>
                  </div>
                  <textarea className="textarea" value={ruleInput} onChange={(e) => setRuleInput(e.target.value)} />
                  {ruleResult && <pre className="code-block" style={{ marginTop: 10 }}>{ruleResult}</pre>}
                </div>
              </>
            );
          })()}

          {tab === 'governance' && canAccessTab('governance') && (
            <>
              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">RBAC Roles &amp; Permissions</h2>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setRoleForm({ id: '', name: '', scope: 'system', description: '', permissions: '' });
                      setShowRoleModal(true);
                    }}
                  >
                    + Create Role
                  </button>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Role</th>
                        <th>Scope</th>
                        <th>Permissions</th>
                        <th style={{ width: 150 }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roles.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <strong>{r.name}</strong>
                            {r.isBuiltin && <span className="badge" style={{ marginLeft: 8 }}>built-in</span>}
                            <div className="muted">{r.description}</div>
                          </td>
                          <td><span className="badge">{r.scope}</span></td>
                          <td>
                            <div className="row">
                              {r.permissions.map((p) => <span key={p.id} className="badge badge-primary mono">{p.permission}</span>)}
                            </div>
                          </td>
                          <td>
                            <div className="row" style={{ gap: 6 }}>
                              <button type="button" className="btn btn-sm" onClick={() => handleEditRole(r)}>
                                Edit
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={Boolean(r.isBuiltin)}
                                title={r.isBuiltin ? 'Built-in roles cannot be deleted' : 'Delete role'}
                                onClick={() => handleDeleteRole(r)}
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {showRoleModal && (
                <div className="modal-backdrop" onClick={() => setShowRoleModal(false)}>
                  <form
                    className="modal"
                    onClick={(e) => e.stopPropagation()}
                    onSubmit={handleSaveRole}
                  >
                    <div className="modal-header">
                      <h3 className="modal-title">{roleForm.id ? 'Edit Role' : 'Create Role'}</h3>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setShowRoleModal(false)}
                      >
                        Close
                      </button>
                    </div>
                    <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                      <div className="field">
                        <label>Name</label>
                        <input
                          className="input"
                          placeholder="e.g. release_manager"
                          value={roleForm.name}
                          onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                          required
                        />
                      </div>
                      <div className="field">
                        <label>Scope</label>
                        <select
                          className="select"
                          style={{ width: '100%' }}
                          value={roleForm.scope}
                          onChange={(e) => setRoleForm({ ...roleForm, scope: e.target.value === 'global' ? 'global' : 'system' })}
                        >
                          <option value="system">system</option>
                          <option value="global">global</option>
                        </select>
                      </div>
                      <div className="field" style={{ gridColumn: '1 / -1' }}>
                        <label>Description</label>
                        <input
                          className="input"
                          placeholder="Brief description of this role's responsibilities"
                          value={roleForm.description}
                          onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                        />
                      </div>
                      <div className="field" style={{ gridColumn: '1 / -1' }}>
                        <label>Permissions (comma-separated)</label>
                        <input
                          className="input mono"
                          placeholder="e.g. release:create, release:qa_approve, service:deploy"
                          value={roleForm.permissions}
                          onChange={(e) => setRoleForm({ ...roleForm, permissions: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setShowRoleModal(false)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-primary">
                        {roleForm.id ? 'Save Changes' : 'Create Role'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              <div className="card" style={{ marginTop: 16 }}>
                <div className="card-header">
                  <div>
                    <h2 className="card-title">CI API Tokens</h2>
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      Dedicated tokens for GitLab CI, GitHub Actions, or Jenkins to push new service tags via <span className="mono">POST /api/services/:slug/tags</span>.
                    </div>
                  </div>
                </div>

                <form onSubmit={handleCreateCiToken} style={{ marginBottom: 14 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 10, alignItems: 'end' }}>
                    <div className="field">
                      <label>Token Name</label>
                      <input
                        className="input"
                        placeholder="e.g. gitlab-ci-prod-runner"
                        value={ciTokenName}
                        onChange={(e) => setCiTokenName(e.target.value)}
                        required
                      />
                    </div>
                    <button type="submit" className="btn btn-primary" style={{ height: 36 }} disabled={ciTokenBusy}>
                      {ciTokenBusy ? 'Creating...' : '+ Generate Token'}
                    </button>
                  </div>
                </form>

                {newlyCreatedCiToken && (
                  <div
                    style={{
                      marginBottom: 14,
                      padding: 12,
                      borderRadius: 8,
                      background: 'rgba(16, 185, 129, 0.12)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                    }}
                  >
                    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                      <strong style={{ fontSize: 13, color: '#065f46' }}>
                        Token &quot;{newlyCreatedCiToken.name}&quot; created — copy it now (shown only once):
                      </strong>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            void navigator.clipboard?.writeText(newlyCreatedCiToken.token);
                            notify('CI token copied to clipboard');
                          }}
                        >
                          Copy Token
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setNewlyCreatedCiToken(null)}>
                          Dismiss
                        </button>
                      </div>
                    </div>
                    <div className="mono" style={{ fontSize: 12, wordBreak: 'break-all', color: '#064e3b' }}>
                      {newlyCreatedCiToken.token}
                    </div>
                  </div>
                )}

                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Prefix</th>
                        <th>Created By</th>
                        <th>Last Used</th>
                        <th style={{ width: 100 }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ciTokens.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 14 }}>
                            No CI tokens created yet.
                          </td>
                        </tr>
                      ) : (
                        ciTokens.map((t) => (
                          <tr key={t.id}>
                            <td><strong>{t.name}</strong></td>
                            <td className="mono muted">{t.tokenPrefix}…</td>
                            <td className="muted">{t.createdBy}</td>
                            <td className="muted">{t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : 'Never'}</td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                onClick={() => handleRevokeCiToken(t.id, t.name)}
                              >
                                Revoke
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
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
