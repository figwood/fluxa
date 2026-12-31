/**
 * Declarative, zero-eval Conflict Detection engine for Fluxa release workflows.
 * Configurable per workflow via JSON so admins can toggle or adjust rules easily.
 */

export interface ConflictCheckConfig {
  noDuplicateServices: boolean;
  noVersionDowngrade: boolean;
  blockOnEarlierPendingRelease: boolean;
  /** Release statuses considered completed / non-blocking for earlier-release checks. */
  terminalStatuses: string[];
}

export const DEFAULT_CONFLICT_CHECK_CONFIG: ConflictCheckConfig = {
  noDuplicateServices: true,
  noVersionDowngrade: true,
  blockOnEarlierPendingRelease: true,
  terminalStatuses: ['released', 'rolled_back', 'rejected', 'terminated', 'failed'],
};

export interface ConflictIssue {
  rule: 'duplicate_service' | 'version_downgrade' | 'earlier_pending_release';
  severity: 'error' | 'warning';
  serviceId: string;
  serviceSlug: string;
  message: string;
  blockingReleaseKey?: string;
}

export interface ConflictCheckResult {
  passed: boolean;
  issues: ConflictIssue[];
  checkedAt: number;
}

export interface ConflictCheckInput {
  releaseId: string;
  releaseCreatedAt: number;
  items: Array<{
    serviceId: string;
    serviceSlug: string;
    targetVersion: string;
    activeProdVersion: string;
  }>;
  otherReleases: Array<{
    id: string;
    releaseKey: string;
    statusKey: string;
    createdAt: number;
    serviceIds: string[];
  }>;
  config?: Partial<ConflictCheckConfig> | null;
}

/**
 * Parse a semver-like version string (e.g. "v1.4.2", "1.3.0-beta.1") into numeric tuple.
 * Returns null if the string cannot be compared numerically.
 */
export function parseVersionTuple(raw: string): number[] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0] ?? '';
  if (!/^\d+(\.\d+)*$/.test(cleaned)) return null;
  return cleaned.split('.').map((part) => Number(part));
}

/**
 * Compare two semver-like versions.
 * Returns < 0 if a < b, 0 if equal, > 0 if a > b, or null if not comparable.
 */
export function compareVersions(a: string, b: string): number | null {
  const va = parseVersionTuple(a);
  const vb = parseVersionTuple(b);
  if (!va || !vb) return null;
  const len = Math.max(va.length, vb.length);
  for (let i = 0; i < len; i++) {
    const na = va[i] ?? 0;
    const nb = vb[i] ?? 0;
    if (na !== nb) return na - nb;
  }
  return 0;
}

export function normalizeConflictConfig(raw?: Partial<ConflictCheckConfig> | null): ConflictCheckConfig {
  return {
    noDuplicateServices: raw?.noDuplicateServices ?? DEFAULT_CONFLICT_CHECK_CONFIG.noDuplicateServices,
    noVersionDowngrade: raw?.noVersionDowngrade ?? DEFAULT_CONFLICT_CHECK_CONFIG.noVersionDowngrade,
    blockOnEarlierPendingRelease:
      raw?.blockOnEarlierPendingRelease ?? DEFAULT_CONFLICT_CHECK_CONFIG.blockOnEarlierPendingRelease,
    terminalStatuses: Array.isArray(raw?.terminalStatuses) && raw.terminalStatuses.length > 0
      ? raw.terminalStatuses
      : DEFAULT_CONFLICT_CHECK_CONFIG.terminalStatuses,
  };
}

export function evaluateConflictChecks(input: ConflictCheckInput): ConflictCheckResult {
  const cfg = normalizeConflictConfig(input.config);
  const issues: ConflictIssue[] = [];

  // 1. Duplicate service within the same release ticket
  if (cfg.noDuplicateServices) {
    const seen = new Set<string>();
    for (const item of input.items) {
      if (seen.has(item.serviceId)) {
        issues.push({
          rule: 'duplicate_service',
          severity: 'error',
          serviceId: item.serviceId,
          serviceSlug: item.serviceSlug,
          message: `Duplicate service "${item.serviceSlug}" in the same release.`,
        });
      } else {
        seen.add(item.serviceId);
      }
    }
  }

  // 2. Target version must not be lower than active online (production) version
  if (cfg.noVersionDowngrade) {
    for (const item of input.items) {
      if (!item.activeProdVersion) continue;
      const cmp = compareVersions(item.targetVersion, item.activeProdVersion);
      if (cmp !== null && cmp < 0) {
        issues.push({
          rule: 'version_downgrade',
          severity: 'error',
          serviceId: item.serviceId,
          serviceSlug: item.serviceSlug,
          message: `Target version ${item.targetVersion} is lower than current online version ${item.activeProdVersion} for "${item.serviceSlug}".`,
        });
      }
    }
  }

  // 3. Earlier active release containing the same service
  if (cfg.blockOnEarlierPendingRelease) {
    const terminal = new Set(cfg.terminalStatuses);
    const activeEarlier = input.otherReleases.filter(
      (r) =>
        r.id !== input.releaseId &&
        !terminal.has(r.statusKey) &&
        r.createdAt < input.releaseCreatedAt,
    );

    for (const item of input.items) {
      const blocker = activeEarlier.find((r) => r.serviceIds.includes(item.serviceId));
      if (blocker) {
        issues.push({
          rule: 'earlier_pending_release',
          severity: 'error',
          serviceId: item.serviceId,
          serviceSlug: item.serviceSlug,
          blockingReleaseKey: blocker.releaseKey,
          message: `Conflict: earlier release ${blocker.releaseKey} (${blocker.statusKey}) is also deploying "${item.serviceSlug}". Wait for it to finish before proceeding.`,
        });
      }
    }
  }

  return {
    passed: issues.length === 0,
    issues,
    checkedAt: Date.now(),
  };
}
