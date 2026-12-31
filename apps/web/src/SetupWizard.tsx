import { useCallback, useEffect, useState } from 'react';
import { apiRequest, setStoredToken } from './api';
import { EnvConfigFields, formatEnvTargetSummary } from './EnvConfigFields';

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

interface RoleOption {
  id: string;
  name: string;
  scope: string;
  description: string;
}

interface UserOption {
  id: string;
  email: string;
  displayName: string;
  globalRoleIds: string[];
  globalRoleNames: string[];
}

interface EnvOption {
  id: string;
  key: string;
  name: string;
  runtimeType?: 'k8s' | 'vm';
  requiresApproval: boolean;
  runtimeConfigJson?: string;
}

interface NotifyGroupOption {
  id: string;
  name: string;
  type: NotifyChannelType;
  target: string;
}

interface SystemOption {
  id: string;
  code: string;
  name: string;
  ownerEmail: string;
  envKeys?: string[];
  notifyGroupId?: string;
  members: Array<{ id: string; userEmail: string; roleName: string }>;
}

interface ServiceOption {
  id: string;
  systemId: string;
  systemName: string;
  slug: string;
  name: string;
  repoProvider: string;
  repoRef: string;
}

interface SetupWizardProps {
  needsAdmin: boolean;
  onNotify: (msg: string, error?: boolean) => void;
  onComplete: (goToCreateRelease: boolean) => Promise<void>;
  onAdminCreated: (user: { id: string; email: string; displayName: string; access: { isSysAdmin: boolean; permissions: string[]; globalRoles: string[]; systemRoles: string[] } }) => void;
  currentUserEmail?: string;
}

const STEPS = [
  { key: 'admin', label: '1. Admin' },
  { key: 'members', label: '2. Members' },
  { key: 'environments', label: '3. Environments' },
  { key: 'notify', label: '4. Notify Groups' },
  { key: 'systems', label: '5. Systems' },
  { key: 'services', label: '6. Services' },
  { key: 'finish', label: '7. Finish' },
] as const;

export function SetupWizard({ needsAdmin, onNotify, onComplete, onAdminCreated, currentUserEmail }: SetupWizardProps) {
  const [step, setStep] = useState<number>(needsAdmin || !currentUserEmail ? 0 : 1);
  const [busy, setBusy] = useState(false);

  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [environments, setEnvironments] = useState<EnvOption[]>([]);
  const [notifyGroups, setNotifyGroups] = useState<NotifyGroupOption[]>([]);
  const [systems, setSystems] = useState<SystemOption[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);

  const [adminForm, setAdminForm] = useState({ displayName: '', email: '', password: '', confirmPassword: '' });
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [memberForm, setMemberForm] = useState({ displayName: '', email: '', password: '', roleId: 'role-developer' });
  const [envForm, setEnvForm] = useState({ key: '', name: '', runtimeType: 'k8s' as 'k8s' | 'vm', requiresApproval: false, runtimeConfigJson: '{}' });
  const [envTestResult, setEnvTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [ngTestResult, setNgTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [ngForm, setNgForm] = useState<{ name: string; type: NotifyChannelType; target: string; description: string }>({
    name: '',
    type: 'slack',
    target: '',
    description: '',
  });
  const [sysForm, setSysForm] = useState({
    code: '',
    name: '',
    description: '',
    ownerEmail: currentUserEmail ?? '',
    envKeys: [] as string[],
    notifyGroupId: '',
  });
  const [assignForm, setAssignForm] = useState({ systemId: '', userEmail: '', roleId: 'role-tech-lead' });
  const [svcForm, setSvcForm] = useState({ systemId: '', slug: '', name: '', repoProvider: 'github', repoRef: '' });

  const loadWizardData = useCallback(async () => {
    try {
      const [rRes, eRes, nRes, sRes, svcRes] = await Promise.all([
        apiRequest<{ roles: RoleOption[] }>('/api/roles'),
        apiRequest<{ environments: EnvOption[] }>('/api/environments'),
        apiRequest<{ notifyGroups: NotifyGroupOption[] }>('/api/notify-groups'),
        apiRequest<{ systems: SystemOption[] }>('/api/systems'),
        apiRequest<{ services: ServiceOption[] }>('/api/services'),
      ]);
      setRoles(rRes.roles);
      setEnvironments(eRes.environments);
      setNotifyGroups(nRes.notifyGroups);
      setSystems(sRes.systems);
      setServices(svcRes.services);
      setSysForm((prev) => ({
        ...prev,
        ownerEmail: prev.ownerEmail || currentUserEmail || '',
        envKeys: prev.envKeys.length > 0 ? prev.envKeys : eRes.environments.map((ev) => ev.key),
      }));
      if (sRes.systems.length > 0) {
        setSvcForm((prev) => ({ ...prev, systemId: prev.systemId || sRes.systems[0]!.id }));
        setAssignForm((prev) => ({ ...prev, systemId: prev.systemId || sRes.systems[0]!.id }));
      }
      if (currentUserEmail) {
        const uRes = await apiRequest<{ users: UserOption[] }>('/api/users');
        setUsers(uRes.users);
        if (uRes.users.length > 0) {
          setAssignForm((prev) => ({ ...prev, userEmail: prev.userEmail || uRes.users[0]!.email }));
        }
      }
    } catch {
      // Ignore unauthorized before admin is created
    }
  }, [currentUserEmail]);

  useEffect(() => {
    void loadWizardData();
  }, [loadWizardData, step]);

  async function handleCreateAdmin(e: React.FormEvent) {
    e.preventDefault();
    if (adminForm.password !== adminForm.confirmPassword) {
      onNotify('Passwords do not match', true);
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{
        token: string;
        user: { id: string; email: string; displayName: string; access: { isSysAdmin: boolean; permissions: string[]; globalRoles: string[]; systemRoles: string[] } };
      }>('/api/setup/admin', {
        method: 'POST',
        body: JSON.stringify({
          displayName: adminForm.displayName,
          email: adminForm.email,
          password: adminForm.password,
        }),
      });
      setStoredToken(res.token);
      onAdminCreated(res.user);
      setSysForm((prev) => ({ ...prev, ownerEmail: res.user.email }));
      onNotify(`Administrator "${res.user.displayName}" created`);
      setStep(1);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create administrator', true);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          displayName: memberForm.displayName,
          email: memberForm.email,
          password: memberForm.password,
          globalRoleIds: memberForm.roleId ? [memberForm.roleId] : [],
        }),
      });
      setMemberForm({ displayName: '', email: '', password: '', roleId: 'role-developer' });
      onNotify('Team member added');
      await loadWizardData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add member', true);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMember(id: string) {
    try {
      await apiRequest(`/api/users/${id}`, { method: 'DELETE' });
      await loadWizardData();
      onNotify('Team member removed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove member', true);
    }
  }

  async function handleAddEnvironment(payload: { key: string; name: string; runtimeType: 'k8s' | 'vm'; requiresApproval: boolean; runtimeConfigJson?: string }) {
    setBusy(true);
    try {
      await apiRequest('/api/environments', {
        method: 'POST',
        body: JSON.stringify({ ...payload, runtimeConfigJson: payload.runtimeConfigJson ?? '{}' }),
      });
      setEnvForm({ key: '', name: '', runtimeType: 'k8s', requiresApproval: false, runtimeConfigJson: '{}' });
      setEnvTestResult(null);
      onNotify(`Environment "${payload.key}" created`);
      await loadWizardData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create environment', true);
    } finally {
      setBusy(false);
    }
  }

  async function handleTestEnvironment(runtimeType: 'k8s' | 'vm', runtimeConfigJson: string) {
    setBusy(true);
    setEnvTestResult(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/environments/test', {
        method: 'POST',
        body: JSON.stringify({ runtimeType, runtimeConfigJson }),
      });
      setEnvTestResult({ ok: res.ok, message: res.message });
      onNotify(res.message, !res.ok);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Environment test failed';
      setEnvTestResult({ ok: false, message: msg });
      onNotify(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddNotifyGroup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/notify-groups', { method: 'POST', body: JSON.stringify({ ...ngForm, enabled: true }) });
      setNgForm({ name: '', type: 'slack', target: '', description: '' });
      setNgTestResult(null);
      onNotify('Notify group created');
      await loadWizardData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create notify group', true);
    } finally {
      setBusy(false);
    }
  }

  async function handleTestNotifyGroup(payload: { name: string; type: NotifyChannelType; target: string }) {
    setBusy(true);
    setNgTestResult(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/notify-groups/test', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setNgTestResult({ ok: res.ok, message: res.message });
      onNotify(res.message, !res.ok);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Notify group test failed';
      setNgTestResult({ ok: false, message: msg });
      onNotify(msg, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddSystem(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/systems', {
        method: 'POST',
        body: JSON.stringify({
          ...sysForm,
          ownerEmail: sysForm.ownerEmail || currentUserEmail || '',
        }),
      });
      setSysForm({
        code: '',
        name: '',
        description: '',
        ownerEmail: currentUserEmail ?? '',
        envKeys: environments.map((ev) => ev.key),
        notifyGroupId: '',
      });
      onNotify('System created');
      await loadWizardData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create system', true);
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignMember(e: React.FormEvent) {
    e.preventDefault();
    if (!assignForm.systemId || !assignForm.userEmail || !assignForm.roleId) return;
    setBusy(true);
    try {
      await apiRequest(`/api/systems/${assignForm.systemId}/members`, {
        method: 'POST',
        body: JSON.stringify({ userEmail: assignForm.userEmail, roleId: assignForm.roleId }),
      });
      onNotify('Member assigned to system');
      await loadWizardData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to assign member', true);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddService(e: React.FormEvent) {
    e.preventDefault();
    if (!svcForm.systemId) {
      onNotify('Please create a system first', true);
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/api/services', { method: 'POST', body: JSON.stringify(svcForm) });
      setSvcForm((prev) => ({ ...prev, slug: '', name: '', repoRef: '' }));
      onNotify('Service created');
      await loadWizardData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create service', true);
    } finally {
      setBusy(false);
    }
  }

  async function handleFinish(goToCreateRelease: boolean) {
    setBusy(true);
    try {
      await apiRequest('/api/setup/complete', { method: 'POST' });
      await onComplete(goToCreateRelease);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to finalize setup', true);
    } finally {
      setBusy(false);
    }
  }

  const selectedNgMeta = NOTIFY_CHANNEL_OPTIONS.find((o) => o.value === ngForm.type);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', padding: '32px 16px' }}>
      <div style={{ maxWidth: 920, margin: '0 auto' }}>
        <div className="row" style={{ gap: 12, marginBottom: 20, justifyContent: 'center' }}>
          <img src="/fluxa-icon.jpg" alt="Fluxa" style={{ width: 36, height: 36, borderRadius: 10, objectFit: 'cover' }} />
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>Fluxa Initial Setup</h1>
            <div className="muted" style={{ fontSize: 13 }}>
              Configure your platform step by step until you are ready to submit your first release.
            </div>
          </div>
        </div>

        <div className="card" style={{ marginBottom: 16, padding: 12 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'space-between' }}>
            {STEPS.map((s, idx) => {
              const active = idx === step;
              const done = idx < step;
              const locked = idx > 0 && !currentUserEmail;
              return (
                <button
                  key={s.key}
                  type="button"
                  disabled={locked}
                  className={`btn btn-sm ${active ? 'btn-primary' : done ? '' : ''}`}
                  style={{ opacity: locked ? 0.5 : 1, fontWeight: active ? 600 : 500 }}
                  onClick={() => setStep(idx)}
                >
                  {done ? `✓ ${s.label}` : s.label}
                </button>
              );
            })}
          </div>
        </div>

        {step === 0 && (
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 6 }}>Create First Administrator</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13 }}>
              This account receives the global <strong>admin</strong> role with full access to workflows, roles, systems, and releases.
            </p>
            {!needsAdmin && currentUserEmail ? (
              <div>
                <div className="badge badge-success" style={{ marginBottom: 14 }}>
                  Signed in as {currentUserEmail} (admin)
                </div>
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-primary" onClick={() => setStep(1)}>
                    Continue to Members →
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateAdmin}>
                <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                  <div className="field">
                    <label>Display Name</label>
                    <input
                      className="input"
                      placeholder="e.g. Alex Chen"
                      value={adminForm.displayName}
                      onChange={(e) => setAdminForm({ ...adminForm, displayName: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Email</label>
                    <input
                      className="input"
                      type="email"
                      placeholder="admin@company.com"
                      value={adminForm.email}
                      onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Admin Login Password (min 6 characters)</label>
                    <input
                      className="input"
                      type={showAdminPassword ? 'text' : 'password'}
                      minLength={6}
                      placeholder="Enter a strong password"
                      value={adminForm.password}
                      onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Confirm Password</label>
                    <input
                      className="input"
                      type={showAdminPassword ? 'text' : 'password'}
                      minLength={6}
                      placeholder="Re-enter password"
                      value={adminForm.confirmPassword}
                      onChange={(e) => setAdminForm({ ...adminForm, confirmPassword: e.target.value })}
                      required
                    />
                  </div>
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={showAdminPassword}
                        onChange={(e) => setShowAdminPassword(e.target.checked)}
                      />
                      <span>Show password</span>
                    </label>
                  </div>
                </div>
                <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Creating...' : 'Create Admin & Continue →'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 6 }}>Add Team Members &amp; Roles</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13 }}>
              Create accounts for your developers, QA reviewers, and tech leaders. You can also skip and add them later.
            </p>
            <form onSubmit={handleAddMember} style={{ marginBottom: 16 }}>
              <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                <div className="field">
                  <label>Display Name</label>
                  <input className="input" placeholder="e.g. Jordan Lee" value={memberForm.displayName} onChange={(e) => setMemberForm({ ...memberForm, displayName: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Email</label>
                  <input className="input" type="email" placeholder="jordan@company.com" value={memberForm.email} onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Password (min 6 chars)</label>
                  <input className="input" type="password" minLength={6} value={memberForm.password} onChange={(e) => setMemberForm({ ...memberForm, password: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Role</label>
                  <select className="select" style={{ width: '100%' }} value={memberForm.roleId} onChange={(e) => setMemberForm({ ...memberForm, roleId: e.target.value })}>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.scope})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>+ Add Member</button>
              </div>
            </form>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead>
                  <tr><th>Name</th><th>Email</th><th>Roles</th><th style={{ width: 90 }}>Action</th></tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td><strong>{u.displayName}</strong></td>
                      <td className="mono muted">{u.email}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          {u.globalRoleNames.length === 0 && <span className="muted">No global role</span>}
                          {u.globalRoleNames.map((rn) => <span key={rn} className="badge badge-primary">{rn}</span>)}
                        </div>
                      </td>
                      <td>
                        {u.email.toLowerCase() !== currentUserEmail?.toLowerCase() && (
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteMember(u.id)}>Delete</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn" onClick={() => setStep(0)}>← Back</button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>Next: Environments →</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Create Environments</h2>
                <div className="muted" style={{ fontSize: 13 }}>Define target runtime environments (Kubernetes or VM).</div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                {!environments.some((ev) => ev.key === 'staging') && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleAddEnvironment({ key: 'staging', name: 'Staging', runtimeType: 'k8s', requiresApproval: false })}>
                    + Quick Add staging
                  </button>
                )}
                {!environments.some((ev) => ev.key === 'prod') && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleAddEnvironment({ key: 'prod', name: 'Production', runtimeType: 'k8s', requiresApproval: true })}>
                    + Quick Add prod
                  </button>
                )}
              </div>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); void handleAddEnvironment(envForm); }} style={{ marginBottom: 16 }}>
              <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                <div className="field">
                  <label>Key</label>
                  <input className="input mono" placeholder="staging" value={envForm.key} onChange={(e) => setEnvForm({ ...envForm, key: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Name</label>
                  <input className="input" placeholder="Staging" value={envForm.name} onChange={(e) => setEnvForm({ ...envForm, name: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Runtime</label>
                  <select className="select" style={{ width: '100%' }} value={envForm.runtimeType} onChange={(e) => setEnvForm({ ...envForm, runtimeType: e.target.value as 'k8s' | 'vm' })}>
                    <option value="k8s">Kubernetes (k8s)</option>
                    <option value="vm">Virtual Machine (vm)</option>
                  </select>
                </div>
                <div className="field" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', paddingBottom: 4 }}>
                  <label className="row" style={{ cursor: 'pointer' }}>
                    <input type="checkbox" checked={envForm.requiresApproval} onChange={(e) => setEnvForm({ ...envForm, requiresApproval: e.target.checked })} />
                    <span>Requires Approval</span>
                  </label>
                  <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                    Marks deployments to this environment as requiring manual approval.
                  </div>
                </div>
                <EnvConfigFields
                  runtimeType={envForm.runtimeType}
                  runtimeConfigJson={envForm.runtimeConfigJson}
                  onChange={(runtimeConfigJson) => {
                    setEnvTestResult(null);
                    setEnvForm({ ...envForm, runtimeConfigJson });
                  }}
                />
                {envTestResult && (
                  <div
                    style={{
                      gridColumn: '1 / -1',
                      padding: '8px 12px',
                      borderRadius: 8,
                      fontSize: 12,
                      background: envTestResult.ok ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                      color: envTestResult.ok ? '#065f46' : '#991b1b',
                      border: `1px solid ${envTestResult.ok ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                    }}
                  >
                    {envTestResult.message}
                  </div>
                )}
              </div>
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => handleTestEnvironment(envForm.runtimeType, envForm.runtimeConfigJson)}
                >
                  Test Connection
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>+ Add Environment</button>
              </div>
            </form>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead><tr><th>Key</th><th>Name</th><th>Runtime</th><th>Target Config</th><th>Approval</th><th style={{ width: 80 }}>Action</th></tr></thead>
                <tbody>
                  {environments.length === 0 ? (
                    <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 16 }}>No environments added yet.</td></tr>
                  ) : environments.map((ev) => (
                    <tr key={ev.id}>
                      <td className="mono">{ev.key}</td>
                      <td>{ev.name}</td>
                      <td><span className={`badge ${ev.runtimeType === 'vm' ? 'badge-warning' : 'badge-primary'}`}>{ev.runtimeType === 'vm' ? 'VM' : 'K8s'}</span></td>
                      <td className="mono muted">{formatEnvTargetSummary(ev.runtimeType, ev.runtimeConfigJson)}</td>
                      <td>{ev.requiresApproval ? 'Required' : 'No'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => handleTestEnvironment(ev.runtimeType === 'vm' ? 'vm' : 'k8s', ev.runtimeConfigJson ?? '{}')}
                        >
                          Test
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn" onClick={() => setStep(1)}>← Back</button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(3)}>Next: Notify Groups →</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 6 }}>Create Notify Groups</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13 }}>
              Add notification channels (Slack, Lark, DingTalk, WeCom, Teams, Discord, Telegram, Webhook, Email, PagerDuty). Optional.
            </p>
            <form onSubmit={handleAddNotifyGroup} style={{ marginBottom: 16 }}>
              <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                <div className="field">
                  <label>Name</label>
                  <input className="input" placeholder="e.g. Platform Releases" value={ngForm.name} onChange={(e) => setNgForm({ ...ngForm, name: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Channel Type</label>
                  <select className="select" style={{ width: '100%' }} value={ngForm.type} onChange={(e) => { setNgTestResult(null); setNgForm({ ...ngForm, type: e.target.value as NotifyChannelType }); }}>
                    {NOTIFY_CHANNEL_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </div>
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label>Target</label>
                  <input className="input mono" placeholder={selectedNgMeta?.placeholder ?? ''} value={ngForm.target} onChange={(e) => { setNgTestResult(null); setNgForm({ ...ngForm, target: e.target.value }); }} required />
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
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !ngForm.target.trim()}
                  onClick={() => handleTestNotifyGroup({ name: ngForm.name, type: ngForm.type, target: ngForm.target })}
                >
                  Test Notification
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>+ Add Notify Group</button>
              </div>
            </form>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead><tr><th>Name</th><th>Type</th><th>Target</th><th style={{ width: 80 }}>Action</th></tr></thead>
                <tbody>
                  {notifyGroups.length === 0 ? (
                    <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 16 }}>No notify groups added yet (optional).</td></tr>
                  ) : notifyGroups.map((ng) => (
                    <tr key={ng.id}>
                      <td><strong>{ng.name}</strong></td>
                      <td><span className="badge badge-primary">{ng.type}</span></td>
                      <td className="mono muted">{ng.target}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => handleTestNotifyGroup({ name: ng.name, type: ng.type, target: ng.target })}
                        >
                          Test
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn" onClick={() => setStep(2)}>← Back</button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(4)}>Next: Systems →</button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 6 }}>Create Systems &amp; Assign Members</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13 }}>
              A system groups related services, target environments, notification channels, and team members.
            </p>
            <form onSubmit={handleAddSystem} style={{ marginBottom: 18 }}>
              <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                <div className="field">
                  <label>Code (lowercase, e.g. payments)</label>
                  <input className="input mono" placeholder="payments" value={sysForm.code} onChange={(e) => setSysForm({ ...sysForm, code: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Name</label>
                  <input className="input" placeholder="Payments Platform" value={sysForm.name} onChange={(e) => setSysForm({ ...sysForm, name: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Owner Email</label>
                  <input className="input" type="email" value={sysForm.ownerEmail} onChange={(e) => setSysForm({ ...sysForm, ownerEmail: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Notify Group</label>
                  <select className="select" style={{ width: '100%' }} value={sysForm.notifyGroupId} onChange={(e) => setSysForm({ ...sysForm, notifyGroupId: e.target.value })}>
                    <option value="">None</option>
                    {notifyGroups.map((ng) => <option key={ng.id} value={ng.id}>{ng.name} ({ng.type})</option>)}
                  </select>
                </div>
                {environments.length > 0 && (
                  <div className="field" style={{ gridColumn: '1 / -1' }}>
                    <label>Environments</label>
                    <div className="row" style={{ gap: 14, flexWrap: 'wrap', paddingTop: 4 }}>
                      {environments.map((ev) => {
                        const checked = sysForm.envKeys.includes(ev.key);
                        return (
                          <label key={ev.key} className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSysForm((prev) => ({
                                  ...prev,
                                  envKeys: checked ? prev.envKeys.filter((k) => k !== ev.key) : [...prev.envKeys, ev.key],
                                }))
                              }
                            />
                            <span>{ev.key}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>+ Add System</button>
              </div>
            </form>

            {systems.length > 0 && users.length > 0 && (
              <form onSubmit={handleAssignMember} style={{ padding: 12, borderRadius: 8, background: 'var(--bg)', marginBottom: 16 }}>
                <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Assign Member Role to System</div>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <select className="select" value={assignForm.systemId} onChange={(e) => setAssignForm({ ...assignForm, systemId: e.target.value })}>
                    {systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <select className="select" value={assignForm.userEmail} onChange={(e) => setAssignForm({ ...assignForm, userEmail: e.target.value })}>
                    {users.map((u) => <option key={u.id} value={u.email}>{u.displayName}</option>)}
                  </select>
                  <select className="select" value={assignForm.roleId} onChange={(e) => setAssignForm({ ...assignForm, roleId: e.target.value })}>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Assign</button>
                </div>
              </form>
            )}

            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead><tr><th>Code</th><th>Name</th><th>Environments</th><th>Members</th></tr></thead>
                <tbody>
                  {systems.length === 0 ? (
                    <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 16 }}>No systems added yet.</td></tr>
                  ) : systems.map((s) => (
                    <tr key={s.id}>
                      <td className="mono"><strong>{s.code}</strong></td>
                      <td>{s.name}</td>
                      <td><div className="row">{(s.envKeys ?? []).map((k) => <span key={k} className="badge">{k}</span>)}</div></td>
                      <td><div className="row">{s.members.map((m) => <span key={m.id} className="badge">{users.find((u) => u.email.toLowerCase() === m.userEmail.toLowerCase())?.displayName ?? m.userEmail}: {m.roleName}</span>)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn" onClick={() => setStep(3)}>← Back</button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(5)}>Next: Services →</button>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 6 }}>Create Services</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13 }}>
              Register the services and Git repositories you want to release through Fluxa.
            </p>
            <form onSubmit={handleAddService} style={{ marginBottom: 16 }}>
              <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
                <div className="field">
                  <label>System</label>
                  <select className="select" style={{ width: '100%' }} value={svcForm.systemId} onChange={(e) => setSvcForm({ ...svcForm, systemId: e.target.value })} required>
                    <option value="">Select a system</option>
                    {systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Git Provider</label>
                  <select className="select" style={{ width: '100%' }} value={svcForm.repoProvider} onChange={(e) => setSvcForm({ ...svcForm, repoProvider: e.target.value })}>
                    <option value="github">github</option>
                    <option value="gitlab">gitlab</option>
                    <option value="simulated">simulated</option>
                  </select>
                </div>
                <div className="field">
                  <label>Slug (lowercase, e.g. api-gateway)</label>
                  <input className="input mono" placeholder="api-gateway" value={svcForm.slug} onChange={(e) => setSvcForm({ ...svcForm, slug: e.target.value })} required />
                </div>
                <div className="field">
                  <label>Name</label>
                  <input className="input" placeholder="API Gateway" value={svcForm.name} onChange={(e) => setSvcForm({ ...svcForm, name: e.target.value })} required />
                </div>
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label>Git Repository URL</label>
                  <input className="input mono" placeholder="https://github.com/org/repo" value={svcForm.repoRef} onChange={(e) => setSvcForm({ ...svcForm, repoRef: e.target.value })} />
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy || systems.length === 0}>+ Add Service</button>
              </div>
            </form>
            <div className="table-wrap" style={{ marginBottom: 16 }}>
              <table>
                <thead><tr><th>Service</th><th>System</th><th>Repository</th></tr></thead>
                <tbody>
                  {services.length === 0 ? (
                    <tr><td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 16 }}>No services added yet.</td></tr>
                  ) : services.map((svc) => (
                    <tr key={svc.id}>
                      <td><strong>{svc.name}</strong><div className="mono muted">{svc.slug}</div></td>
                      <td>{svc.systemName}</td>
                      <td className="mono muted"><span className="badge" style={{ marginRight: 6 }}>{svc.repoProvider}</span>{svc.repoRef || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn" onClick={() => setStep(4)}>← Back</button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(6)}>Next: Review &amp; Finish →</button>
            </div>
          </div>
        )}

        {step === 6 && (
          <div className="card">
            <h2 className="card-title" style={{ marginBottom: 6 }}>Ready to Release!</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: 18, fontSize: 13 }}>
              Review your initial configuration below. You can modify or expand everything anytime inside Service Catalog, Workflows, and Audit &amp; RBAC.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12, marginBottom: 20 }}>
              <div style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 10 }}>
                <div className="muted" style={{ fontSize: 12 }}>Users</div>
                <div style={{ fontSize: 24, fontWeight: 700 }}>{users.length}</div>
              </div>
              <div style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 10 }}>
                <div className="muted" style={{ fontSize: 12 }}>Environments</div>
                <div style={{ fontSize: 24, fontWeight: 700 }}>{environments.length}</div>
              </div>
              <div style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 10 }}>
                <div className="muted" style={{ fontSize: 12 }}>Notify Groups</div>
                <div style={{ fontSize: 24, fontWeight: 700 }}>{notifyGroups.length}</div>
              </div>
              <div style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 10 }}>
                <div className="muted" style={{ fontSize: 12 }}>Systems</div>
                <div style={{ fontSize: 24, fontWeight: 700 }}>{systems.length}</div>
              </div>
              <div style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 10 }}>
                <div className="muted" style={{ fontSize: 12 }}>Services</div>
                <div style={{ fontSize: 24, fontWeight: 700 }}>{services.length}</div>
              </div>
              <div style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 10 }}>
                <div className="muted" style={{ fontSize: 12 }}>Built-in Workflows</div>
                <div style={{ fontSize: 24, fontWeight: 700 }}>2</div>
              </div>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <button type="button" className="btn" onClick={() => setStep(5)}>← Back</button>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn" disabled={busy} onClick={() => handleFinish(false)}>
                  Go to Releases
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => handleFinish(true)}>
                  {busy ? 'Finalizing...' : 'Finish & Create First Release →'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
