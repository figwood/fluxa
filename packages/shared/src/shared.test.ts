import { describe, expect, it } from 'vitest';
import {
  checkPermission,
  evaluateCondition,
  mergeEnvVars,
  redactEnvVars,
  scopeMatches,
  SECRET_MASK,
  type RuleContext,
} from './index';

describe('scopeMatches & checkPermission', () => {
  it('supports wildcard, exact, group wildcard, and multi-action permissions', () => {
    expect(scopeMatches('*', 'service:deploy')).toBe(true);
    expect(scopeMatches('service:deploy', 'service:deploy')).toBe(true);
    expect(scopeMatches('service:*', 'service:deploy')).toBe(true);
    expect(scopeMatches('service:deploy', 'service:*')).toBe(true);
    expect(scopeMatches('service:read,deploy', 'service:deploy')).toBe(true);
    expect(scopeMatches('service:read,deploy', 'service:delete')).toBe(false);
  });

  it('enforces system membership for scoped permissions', () => {
    expect(
      checkPermission('release:approve', {
        isSysAdmin: false,
        permissions: ['release:*'],
        isSystemMember: false,
      }),
    ).toBe(false);

    expect(
      checkPermission('release:approve', {
        isSysAdmin: false,
        permissions: ['release:*'],
        isSystemMember: true,
      }),
    ).toBe(true);

    expect(
      checkPermission('release:approve', {
        isSysAdmin: true,
        permissions: [],
        isSystemMember: false,
      }),
    ).toBe(true);
  });
});

describe('JSON Rule DSL', () => {
  const baseCtx: RuleContext = {
    operator: 'alice@fluxa.dev',
    reporter: 'bob@fluxa.dev',
    owner: 'carol@fluxa.dev',
    isSysAdmin: false,
    globalRoles: ['engineer'],
    systemRoles: ['tech_lead'],
    vars: { env: 'prod' },
  };

  it('prevents self-approval while allowing tech leads', () => {
    const rule = {
      all: [{ inSystemRole: 'tech_lead' }, { neq: ['$operator', '$reporter'] as [string, string] }],
    };

    expect(evaluateCondition(rule, baseCtx)).toBe(true);
    expect(evaluateCondition(rule, { ...baseCtx, operator: 'bob@fluxa.dev' })).toBe(false);
  });

  it('bypasses checks for sys admins and empty conditions', () => {
    expect(evaluateCondition(null, baseCtx)).toBe(true);
    expect(
      evaluateCondition({ inGlobalRole: 'sre' }, { ...baseCtx, isSysAdmin: true }),
    ).toBe(true);
  });
});

describe('mergeEnvVars & redactEnvVars', () => {
  it('merges system defaults with service overrides and masks secrets', () => {
    const merged = mergeEnvVars(
      [
        { scope: 'system', envKey: 'prod', key: 'LOG_LEVEL', value: 'info', isSecret: false },
        { scope: 'system', envKey: 'prod', key: 'API_KEY', value: 'sys-secret', isSecret: true },
        { scope: 'service', envKey: 'prod', key: 'LOG_LEVEL', value: 'warn', isSecret: false },
        { scope: 'service', envKey: 'dev', key: 'DEBUG', value: 'true', isSecret: false },
      ],
      'prod',
    );

    expect(merged).toEqual([
      { key: 'API_KEY', value: 'sys-secret', isSecret: true, source: 'system' },
      { key: 'LOG_LEVEL', value: 'warn', isSecret: false, source: 'service' },
    ]);

    const redacted = redactEnvVars(merged);
    expect(redacted[0]?.value).toBe(SECRET_MASK);
    expect(redacted[1]?.value).toBe('warn');
  });
});
