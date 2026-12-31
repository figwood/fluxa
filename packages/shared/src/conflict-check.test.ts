import { describe, expect, it } from 'vitest';
import { compareVersions, evaluateConflictChecks } from './conflict-check';

describe('conflict detection engine', () => {
  it('compares semver-like version strings', () => {
    expect(compareVersions('v1.4.0', 'v1.3.9')).toBeGreaterThan(0);
    expect(compareVersions('1.3.0', 'v1.3.0')).toBe(0);
    expect(compareVersions('v1.2.9', 'v1.3.1')).toBeLessThan(0);
    expect(compareVersions('latest', 'v1.0.0')).toBeNull();
  });

  it('detects duplicate services, version downgrade, and earlier pending release', () => {
    const res = evaluateConflictChecks({
      releaseId: 'rel-2',
      releaseCreatedAt: 2000,
      items: [
        { serviceId: 'svc-a', serviceSlug: 'checkout-api', targetVersion: 'v1.2.0', activeProdVersion: 'v1.3.1' },
        { serviceId: 'svc-a', serviceSlug: 'checkout-api', targetVersion: 'v1.4.0', activeProdVersion: 'v1.3.1' },
      ],
      otherReleases: [
        { id: 'rel-1', releaseKey: 'REL-101', statusKey: 'qa_review', createdAt: 1000, serviceIds: ['svc-a'] },
        { id: 'rel-done', releaseKey: 'REL-100', statusKey: 'released', createdAt: 500, serviceIds: ['svc-a'] },
      ],
    });
    expect(res.passed).toBe(false);
    expect(res.issues.some((i) => i.rule === 'duplicate_service')).toBe(true);
    expect(res.issues.some((i) => i.rule === 'version_downgrade')).toBe(true);
    expect(res.issues.some((i) => i.rule === 'earlier_pending_release' && i.blockingReleaseKey === 'REL-101')).toBe(true);
  });

  it('passes when no conflicts exist or rules are disabled', () => {
    const res = evaluateConflictChecks({
      releaseId: 'rel-2',
      releaseCreatedAt: 2000,
      items: [
        { serviceId: 'svc-a', serviceSlug: 'checkout-api', targetVersion: 'v1.4.0', activeProdVersion: 'v1.3.1' },
      ],
      otherReleases: [
        { id: 'rel-done', releaseKey: 'REL-100', statusKey: 'released', createdAt: 500, serviceIds: ['svc-a'] },
      ],
    });
    expect(res.passed).toBe(true);
    expect(res.issues).toHaveLength(0);
  });
});
