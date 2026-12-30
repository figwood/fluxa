/**
 * Layered environment configuration inheritance:
 *   system-level defaults < service-level overrides
 * filtered by environment key (e.g. `dev`, `staging`, `prod`).
 */

export type ConfigScope = 'system' | 'service';

export interface EnvVarEntry {
  scope: ConfigScope;
  envKey: string;
  key: string;
  value: string;
  isSecret: boolean;
}

export interface MergedEnvVar {
  key: string;
  value: string;
  isSecret: boolean;
  source: ConfigScope;
}

export const SECRET_MASK = '********';

/**
 * Merge system-level and service-level vars for a specific environment.
 * Service-level entries override system-level entries with the same key.
 */
export function mergeEnvVars(entries: EnvVarEntry[], envKey: string): MergedEnvVar[] {
  const map = new Map<string, MergedEnvVar>();

  for (const entry of entries) {
    if (entry.envKey === envKey && entry.scope === 'system') {
      map.set(entry.key, {
        key: entry.key,
        value: entry.value,
        isSecret: entry.isSecret,
        source: 'system',
      });
    }
  }

  for (const entry of entries) {
    if (entry.envKey === envKey && entry.scope === 'service') {
      map.set(entry.key, {
        key: entry.key,
        value: entry.value,
        isSecret: entry.isSecret,
        source: 'service',
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Redact secret values before returning configuration to API clients or UI diffs.
 */
export function redactEnvVars(vars: MergedEnvVar[]): MergedEnvVar[] {
  return vars.map((v) => (v.isSecret ? { ...v, value: SECRET_MASK } : v));
}
