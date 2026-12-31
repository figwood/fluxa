export type ReleaseDayOverride = 'allow' | 'block';

export interface ReleaseCalendarConfig {
  timezone: string;
  /** 0 = Sunday, 1 = Monday, ..., 6 = Saturday */
  allowedWeekdays: number[];
  /** HH:mm (24-hour) */
  startTime: string;
  /** HH:mm (24-hour) */
  endTime: string;
  /** Per-date manual overrides keyed by YYYY-MM-DD in the configured timezone */
  overrides: Record<string, ReleaseDayOverride>;
}

export interface ReleaseDayEvaluation {
  dateKey: string;
  allowed: boolean;
  source: 'default' | 'override_allow' | 'override_block';
}

export interface ReleaseWindowStatus {
  allowed: boolean;
  reason: string;
  dateKey: string;
  localTime: string;
  localDateTime: string;
  timezone: string;
  startTime: string;
  endTime: string;
  daySource: 'default' | 'override_allow' | 'override_block';
  currentWindowEndMs: number | null;
  currentWindowEndLocal: string | null;
  nextAllowedStartMs: number | null;
  nextAllowedStartLocal: string | null;
  nextAllowedDateKey: string | null;
}

export const DEFAULT_RELEASE_CALENDAR: ReleaseCalendarConfig = {
  timezone: 'UTC',
  allowedWeekdays: [1, 2, 3, 4, 5],
  startTime: '09:00',
  endTime: '18:00',
  overrides: {},
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isValidTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function parseTimeToMinutes(value: string): number | null {
  const m = TIME_RE.exec(value);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function normalizeReleaseCalendarConfig(
  input?: Partial<ReleaseCalendarConfig> | null,
): ReleaseCalendarConfig {
  const timezone = input?.timezone && isValidTimeZone(input.timezone) ? input.timezone : DEFAULT_RELEASE_CALENDAR.timezone;

  const rawWeekdays = Array.isArray(input?.allowedWeekdays) ? input.allowedWeekdays : DEFAULT_RELEASE_CALENDAR.allowedWeekdays;
  const allowedWeekdays = Array.from(
    new Set(rawWeekdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)),
  ).sort((a, b) => a - b);

  let startTime = input?.startTime && TIME_RE.test(input.startTime) ? input.startTime : DEFAULT_RELEASE_CALENDAR.startTime;
  let endTime = input?.endTime && TIME_RE.test(input.endTime) ? input.endTime : DEFAULT_RELEASE_CALENDAR.endTime;

  const startMin = parseTimeToMinutes(startTime) ?? 540;
  const endMin = parseTimeToMinutes(endTime) ?? 1080;
  if (startMin >= endMin) {
    startTime = DEFAULT_RELEASE_CALENDAR.startTime;
    endTime = DEFAULT_RELEASE_CALENDAR.endTime;
  }

  const overrides: Record<string, ReleaseDayOverride> = {};
  if (input?.overrides && typeof input.overrides === 'object') {
    for (const [key, val] of Object.entries(input.overrides)) {
      if (DATE_KEY_RE.test(key) && (val === 'allow' || val === 'block')) {
        overrides[key] = val;
      }
    }
  }

  return {
    timezone,
    allowedWeekdays,
    startTime,
    endTime,
    overrides,
  };
}

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
  dateKey: string;
  localTime: string;
  minutesOfDay: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getLocalParts(timestampMs: number, timeZone: string): LocalDateParts {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(new Date(timestampMs));
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    lookup[part.type] = part.value;
  }
  const year = Number(lookup.year);
  const month = Number(lookup.month);
  const day = Number(lookup.day);
  const hour = Number(lookup.hour) % 24;
  const minute = Number(lookup.minute);
  const weekday = WEEKDAY_MAP[lookup.weekday ?? ''] ?? 0;
  return {
    year,
    month,
    day,
    hour,
    minute,
    weekday,
    dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
    localTime: `${pad2(hour)}:${pad2(minute)}`,
    minutesOfDay: hour * 60 + minute,
  };
}

export function formatLocalDateTime(timestampMs: number, timeZone: string): string {
  const parts = getLocalParts(timestampMs, timeZone);
  return `${parts.dateKey} ${parts.localTime}`;
}

function zonedLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;
  for (let i = 0; i < 2; i++) {
    const p = getLocalParts(guess, safeTz);
    const actualAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    const diff = targetAsUtc - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function evaluateReleaseDay(
  dateKey: string,
  rawConfig?: Partial<ReleaseCalendarConfig> | null,
): ReleaseDayEvaluation {
  const config = normalizeReleaseCalendarConfig(rawConfig);
  const override = config.overrides[dateKey];
  if (override === 'block') {
    return { dateKey, allowed: false, source: 'override_block' };
  }
  if (override === 'allow') {
    return { dateKey, allowed: true, source: 'override_allow' };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) {
    return { dateKey, allowed: false, source: 'default' };
  }
  const weekday = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return {
    dateKey,
    allowed: config.allowedWeekdays.includes(weekday),
    source: 'default',
  };
}

export function evaluateReleaseWindow(
  nowMs: number,
  rawConfig?: Partial<ReleaseCalendarConfig> | null,
): ReleaseWindowStatus {
  const config = normalizeReleaseCalendarConfig(rawConfig);
  const parts = getLocalParts(nowMs, config.timezone);
  const startMin = parseTimeToMinutes(config.startTime) ?? 540;
  const endMin = parseTimeToMinutes(config.endTime) ?? 1080;
  const startH = Math.floor(startMin / 60);
  const startM = startMin % 60;
  const endH = Math.floor(endMin / 60);
  const endM = endMin % 60;

  const todayEval = evaluateReleaseDay(parts.dateKey, config);
  const inWorkingHours = parts.minutesOfDay >= startMin && parts.minutesOfDay < endMin;
  const allowed = todayEval.allowed && inWorkingHours;

  const localDateTime = `${parts.dateKey} ${parts.localTime}`;

  if (allowed) {
    const currentWindowEndMs = zonedLocalToUtcMs(parts.year, parts.month, parts.day, endH, endM, config.timezone);
    return {
      allowed: true,
      reason: `Within release window (${config.startTime}–${config.endTime} ${config.timezone})`,
      dateKey: parts.dateKey,
      localTime: parts.localTime,
      localDateTime,
      timezone: config.timezone,
      startTime: config.startTime,
      endTime: config.endTime,
      daySource: todayEval.source,
      currentWindowEndMs,
      currentWindowEndLocal: `${parts.dateKey} ${config.endTime}`,
      nextAllowedStartMs: null,
      nextAllowedStartLocal: null,
      nextAllowedDateKey: null,
    };
  }

  let nextAllowedStartMs: number | null = null;
  let nextAllowedStartLocal: string | null = null;
  let nextAllowedDateKey: string | null = null;

  if (todayEval.allowed && parts.minutesOfDay < startMin) {
    nextAllowedStartMs = zonedLocalToUtcMs(parts.year, parts.month, parts.day, startH, startM, config.timezone);
    nextAllowedDateKey = parts.dateKey;
    nextAllowedStartLocal = `${parts.dateKey} ${config.startTime}`;
  } else {
    for (let offset = 1; offset <= 366; offset++) {
      const candidate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + offset));
      const cy = candidate.getUTCFullYear();
      const cm = candidate.getUTCMonth() + 1;
      const cd = candidate.getUTCDate();
      const candidateKey = `${cy}-${pad2(cm)}-${pad2(cd)}`;
      if (evaluateReleaseDay(candidateKey, config).allowed) {
        nextAllowedStartMs = zonedLocalToUtcMs(cy, cm, cd, startH, startM, config.timezone);
        nextAllowedDateKey = candidateKey;
        nextAllowedStartLocal = `${candidateKey} ${config.startTime}`;
        break;
      }
    }
  }

  let reason: string;
  if (todayEval.source === 'override_block') {
    reason = `${parts.dateKey} is manually blocked on the release calendar`;
  } else if (!todayEval.allowed) {
    reason = `${parts.dateKey} is not an allowed release day`;
  } else {
    reason = `Current time (${parts.localTime} ${config.timezone}) is outside working hours (${config.startTime}–${config.endTime})`;
  }

  return {
    allowed: false,
    reason,
    dateKey: parts.dateKey,
    localTime: parts.localTime,
    localDateTime,
    timezone: config.timezone,
    startTime: config.startTime,
    endTime: config.endTime,
    daySource: todayEval.source,
    currentWindowEndMs: null,
    currentWindowEndLocal: null,
    nextAllowedStartMs,
    nextAllowedStartLocal,
    nextAllowedDateKey,
  };
}
