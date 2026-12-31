import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RELEASE_CALENDAR,
  evaluateReleaseDay,
  evaluateReleaseWindow,
  normalizeReleaseCalendarConfig,
} from './release-calendar';

describe('release-calendar', () => {
  it('allows weekday working hours in UTC by default', () => {
    // 2026-12-31 is a Thursday
    const inside = Date.parse('2026-12-31T10:30:00Z');
    const res = evaluateReleaseWindow(inside, DEFAULT_RELEASE_CALENDAR);
    expect(res.allowed).toBe(true);
    expect(res.dateKey).toBe('2026-12-31');
    expect(res.localTime).toBe('10:30');
    expect(res.currentWindowEndLocal).toBe('2026-12-31 18:00');
    expect(res.nextAllowedStartMs).toBeNull();
  });

  it('blocks outside working hours on a weekday and reports next start', () => {
    // Before 09:00 UTC on Thursday
    const before = Date.parse('2026-12-31T08:59:00Z');
    const beforeRes = evaluateReleaseWindow(before, DEFAULT_RELEASE_CALENDAR);
    expect(beforeRes.allowed).toBe(false);
    expect(beforeRes.nextAllowedStartLocal).toBe('2026-12-31 09:00');

    // At 18:00 UTC on Thursday (exclusive end) -> next is Friday 2027-01-01 09:00
    const after = Date.parse('2026-12-31T18:00:00Z');
    const afterRes = evaluateReleaseWindow(after, DEFAULT_RELEASE_CALENDAR);
    expect(afterRes.allowed).toBe(false);
    expect(afterRes.nextAllowedStartLocal).toBe('2027-01-01 09:00');
  });

  it('blocks weekends and finds Monday as next allowed day', () => {
    // 2027-01-02 is Saturday
    const sat = Date.parse('2027-01-02T12:00:00Z');
    const res = evaluateReleaseWindow(sat, DEFAULT_RELEASE_CALENDAR);
    expect(res.allowed).toBe(false);
    expect(res.nextAllowedDateKey).toBe('2027-01-04');
    expect(res.nextAllowedStartLocal).toBe('2027-01-04 09:00');
  });

  it('honors custom timezone (Asia/Shanghai)', () => {
    const cfg = normalizeReleaseCalendarConfig({
      timezone: 'Asia/Shanghai',
      allowedWeekdays: [1, 2, 3, 4, 5],
      startTime: '09:00',
      endTime: '18:00',
      overrides: {},
    });
    // 2026-12-31T02:00:00Z = 2026-12-31 10:00 Asia/Shanghai
    const res = evaluateReleaseWindow(Date.parse('2026-12-31T02:00:00Z'), cfg);
    expect(res.allowed).toBe(true);
    expect(res.localTime).toBe('10:00');
    expect(res.timezone).toBe('Asia/Shanghai');

    // 2026-12-31T10:30:00Z = 2026-12-31 18:30 Asia/Shanghai (blocked)
    const late = evaluateReleaseWindow(Date.parse('2026-12-31T10:30:00Z'), cfg);
    expect(late.allowed).toBe(false);
    expect(late.nextAllowedStartLocal).toBe('2027-01-01 09:00');
  });

  it('respects manual block override for the entire day', () => {
    const cfg = normalizeReleaseCalendarConfig({
      ...DEFAULT_RELEASE_CALENDAR,
      overrides: { '2026-12-31': 'block' },
    });
    expect(evaluateReleaseDay('2026-12-31', cfg)).toEqual({
      dateKey: '2026-12-31',
      allowed: false,
      source: 'override_block',
    });
    const res = evaluateReleaseWindow(Date.parse('2026-12-31T12:00:00Z'), cfg);
    expect(res.allowed).toBe(false);
    expect(res.nextAllowedDateKey).toBe('2027-01-01');
  });

  it('respects manual allow override only within configured working hours', () => {
    // 2027-01-02 is Saturday
    const cfg = normalizeReleaseCalendarConfig({
      ...DEFAULT_RELEASE_CALENDAR,
      overrides: { '2027-01-02': 'allow' },
    });
    expect(evaluateReleaseDay('2027-01-02', cfg).source).toBe('override_allow');

    const earlySat = evaluateReleaseWindow(Date.parse('2027-01-02T07:00:00Z'), cfg);
    expect(earlySat.allowed).toBe(false);
    expect(earlySat.nextAllowedStartLocal).toBe('2027-01-02 09:00');

    const workSat = evaluateReleaseWindow(Date.parse('2027-01-02T10:00:00Z'), cfg);
    expect(workSat.allowed).toBe(true);
    expect(workSat.daySource).toBe('override_allow');

    const lateSat = evaluateReleaseWindow(Date.parse('2027-01-02T19:00:00Z'), cfg);
    expect(lateSat.allowed).toBe(false);
    expect(lateSat.nextAllowedDateKey).toBe('2027-01-04');
  });

  it('falls back safely to UTC for invalid timezone strings', () => {
    const cfg = normalizeReleaseCalendarConfig({ timezone: 'Not/A_Zone' });
    expect(cfg.timezone).toBe('UTC');
  });
});
