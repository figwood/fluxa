interface EnvConfigFieldsProps {
  runtimeType: 'k8s' | 'vm';
  runtimeConfigJson: string;
  onChange: (nextJson: string) => void;
}

function parseConfig(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function formatEnvTargetSummary(runtimeType: 'k8s' | 'vm' | undefined, runtimeConfigJson?: string): string {
  const cfg = parseConfig(runtimeConfigJson ?? '{}');
  if (runtimeType === 'vm') {
    const host = String(cfg.host ?? '').trim();
    const port = cfg.port ? String(cfg.port) : '22';
    const user = String(cfg.username ?? '').trim();
    const path = String(cfg.deployPath ?? '').trim();
    if (!host) return 'Not configured';
    const target = user ? `${user}@${host}:${port}` : `${host}:${port}`;
    return path ? `${target} (${path})` : target;
  }
  const apiServer = String(cfg.apiServer ?? cfg.server ?? cfg.endpoint ?? '').trim();
  const cluster = String(cfg.cluster ?? '').trim();
  const namespace = String(cfg.namespace ?? 'default').trim();
  if (apiServer) return `${apiServer} (ns: ${namespace})`;
  if (cluster) return `${cluster} (ns: ${namespace})`;
  return 'Not configured';
}

export function EnvConfigFields({ runtimeType, runtimeConfigJson, onChange }: EnvConfigFieldsProps) {
  const cfg = parseConfig(runtimeConfigJson);

  function updateField(key: string, value: string | number | boolean) {
    const next = { ...cfg, [key]: value };
    onChange(JSON.stringify(next));
  }

  if (runtimeType === 'vm') {
    const authMethod = String(cfg.authMethod ?? 'key') === 'password' ? 'password' : 'key';
    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, gridColumn: '1 / -1' }}>
        <div className="field">
          <label>Host / IP</label>
          <input
            className="input mono"
            placeholder="e.g. 10.0.1.25 or app.internal"
            value={String(cfg.host ?? '')}
            onChange={(e) => updateField('host', e.target.value)}
          />
        </div>
        <div className="field">
          <label>SSH Port</label>
          <input
            className="input mono"
            type="number"
            min={1}
            max={65535}
            placeholder="22"
            value={cfg.port !== undefined && cfg.port !== '' ? String(cfg.port) : '22'}
            onChange={(e) => updateField('port', Number(e.target.value || 22))}
          />
        </div>
        <div className="field">
          <label>Username</label>
          <input
            className="input mono"
            placeholder="e.g. deploy"
            value={String(cfg.username ?? '')}
            onChange={(e) => updateField('username', e.target.value)}
          />
        </div>
        <div className="field">
          <label>Deploy Path</label>
          <input
            className="input mono"
            placeholder="/opt/app"
            value={String(cfg.deployPath ?? '/opt/app')}
            onChange={(e) => updateField('deployPath', e.target.value)}
          />
        </div>
        <div className="field">
          <label>Auth Method</label>
          <select
            className="select"
            style={{ width: '100%' }}
            value={authMethod}
            onChange={(e) => updateField('authMethod', e.target.value)}
          >
            <option value="key">SSH Private Key</option>
            <option value="password">Password</option>
          </select>
        </div>
        <div className="field">
          <label>{authMethod === 'password' ? 'SSH Password' : 'SSH Private Key (optional)'}</label>
          {authMethod === 'password' ? (
            <input
              className="input"
              type="password"
              placeholder="Enter SSH password"
              value={String(cfg.password ?? '')}
              onChange={(e) => updateField('password', e.target.value)}
            />
          ) : (
            <input
              className="input mono"
              type="password"
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----..."
              value={String(cfg.privateKey ?? '')}
              onChange={(e) => updateField('privateKey', e.target.value)}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, gridColumn: '1 / -1' }}>
      <div className="field">
        <label>Cluster Name</label>
        <input
          className="input mono"
          placeholder="e.g. prod-k8s"
          value={String(cfg.cluster ?? '')}
          onChange={(e) => updateField('cluster', e.target.value)}
        />
      </div>
      <div className="field">
        <label>Namespace</label>
        <input
          className="input mono"
          placeholder="default"
          value={String(cfg.namespace ?? 'default')}
          onChange={(e) => updateField('namespace', e.target.value)}
        />
      </div>
      <div className="field" style={{ gridColumn: '1 / -1' }}>
        <label>Kubernetes API Server URL</label>
        <input
          className="input mono"
          placeholder="https://k8s.example.com:6443"
          value={String(cfg.apiServer ?? '')}
          onChange={(e) => updateField('apiServer', e.target.value)}
        />
      </div>
      <div className="field" style={{ gridColumn: '1 / -1' }}>
        <label>Bearer Token (ServiceAccount token, optional)</label>
        <input
          className="input mono"
          type="password"
          placeholder="eyJhbGciOiJSUzI1NiIs..."
          value={String(cfg.token ?? '')}
          onChange={(e) => updateField('token', e.target.value)}
        />
      </div>
      <div className="field" style={{ gridColumn: '1 / -1' }}>
        <label className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
          <input
            type="checkbox"
            checked={Boolean(cfg.insecureSkipTlsVerify)}
            onChange={(e) => updateField('insecureSkipTlsVerify', e.target.checked)}
          />
          <span>Skip TLS certificate verification</span>
        </label>
      </div>
    </div>
  );
}
