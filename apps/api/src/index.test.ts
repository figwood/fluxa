import { describe, expect, it } from 'vitest';
import app from './index';

describe('fluxa-api health & rules endpoints', () => {
  it('returns healthy status from /api/health', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; service: string };
    expect(data.ok).toBe(true);
    expect(data.service).toBe('fluxa-api');
  });

  it('evaluates declarative JSON rule via /api/rules/evaluate', async () => {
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
