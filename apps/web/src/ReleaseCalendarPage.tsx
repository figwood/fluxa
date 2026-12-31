import { useMemo, useState } from 'react';
import {
  evaluateReleaseDay,
  type ReleaseCalendarConfig,
  type ReleaseWindowStatus,
} from '@fluxa/shared';
import { apiRequest } from './api';

export interface ReleaseCalendarResponse {
  config: ReleaseCalendarConfig;
  status: ReleaseWindowStatus;
  canEdit: boolean;
}

const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
];

const WEEKDAY_LABELS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildMonthCells(year: number, monthIndex: number): Array<{ day: number | null; dateKey: string | null }> {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay(); // 0=Sun..6=Sat
  const leadingBlanks = (firstDay + 6) % 7; // Monday-first grid
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: Array<{ day: number | null; dateKey: string | null }> = [];
  for (let i = 0; i < leadingBlanks; i++) {
    cells.push({ day: null, dateKey: null });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ day: d, dateKey: `${year}-${pad2(monthIndex + 1)}-${pad2(d)}` });
  }
  return cells;
}

export function ReleaseCalendarPage({
  calendar,
  onUpdated,
  onNotify,
}: {
  calendar: ReleaseCalendarResponse;
  onUpdated: (next: ReleaseCalendarResponse) => void;
  onNotify: (msg: string, error?: boolean) => void;
}) {
  const { config, status, canEdit } = calendar;
  const initialYear = Number(status.dateKey.slice(0, 4)) || new Date().getUTCFullYear();
  const [year, setYear] = useState(initialYear);

  const [timezone, setTimezone] = useState(config.timezone);
  const [startTime, setStartTime] = useState(config.startTime);
  const [endTime, setEndTime] = useState(config.endTime);
  const [allowedWeekdays, setAllowedWeekdays] = useState<number[]>(config.allowedWeekdays);
  const [savingSettings, setSavingSettings] = useState(false);

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [savingOverride, setSavingOverride] = useState(false);

  const timezoneOptions = useMemo(() => {
    return COMMON_TIMEZONES.includes(timezone) ? COMMON_TIMEZONES : [timezone, ...COMMON_TIMEZONES];
  }, [timezone]);

  const dirty =
    timezone !== config.timezone ||
    startTime !== config.startTime ||
    endTime !== config.endTime ||
    JSON.stringify([...allowedWeekdays].sort()) !== JSON.stringify([...config.allowedWeekdays].sort());

  function toggleWeekday(day: number) {
    setAllowedWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    );
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    setSavingSettings(true);
    try {
      const updated = await apiRequest<ReleaseCalendarResponse>('/api/calendar', {
        method: 'PUT',
        body: JSON.stringify({ timezone, allowedWeekdays, startTime, endTime }),
      });
      onUpdated(updated);
      setTimezone(updated.config.timezone);
      setStartTime(updated.config.startTime);
      setEndTime(updated.config.endTime);
      setAllowedWeekdays(updated.config.allowedWeekdays);
      onNotify('Release calendar settings saved');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save release calendar settings', true);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSetOverride(dateKey: string, nextStatus: 'allow' | 'block' | 'default') {
    if (!canEdit) return;
    setSavingOverride(true);
    try {
      const updated = await apiRequest<ReleaseCalendarResponse>(`/api/calendar/overrides/${dateKey}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      onUpdated(updated);
      setSelectedDate(null);
      onNotify(
        nextStatus === 'default'
          ? `Reset ${dateKey} to default rule`
          : `Set ${dateKey} to ${nextStatus === 'allow' ? 'allowed (working hours)' : 'blocked (full day)'}`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update date override', true);
    } finally {
      setSavingOverride(false);
    }
  }

  const selectedEval = selectedDate ? evaluateReleaseDay(selectedDate, config) : null;
  const overrideCount = Object.keys(config.overrides).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        className={`release-window-banner ${status.allowed ? 'is-allowed' : 'is-blocked'}`}
      >
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className={`release-window-dot ${status.allowed ? 'is-allowed' : 'is-blocked'}`} />
          <div>
            <strong>
              {status.allowed ? 'Production Release Window: OPEN' : 'Production Release Window: CLOSED'}
            </strong>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              Current time: <span className="mono">{status.localDateTime}</span> ({status.timezone}) · Working hours:{' '}
              <span className="mono">
                {config.startTime}–{config.endTime}
              </span>
            </div>
          </div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 13 }}>
          {status.allowed ? (
            <>
              <div className="muted" style={{ fontSize: 11 }}>Current window ends</div>
              <strong className="mono">{status.currentWindowEndLocal} {status.timezone}</strong>
            </>
          ) : (
            <>
              <div className="muted" style={{ fontSize: 11 }}>Next release window</div>
              <strong className="mono">
                {status.nextAllowedStartLocal ? `${status.nextAllowedStartLocal} ${status.timezone}` : 'None scheduled'}
              </strong>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="row" style={{ gap: 10, alignItems: 'center' }}>
            <h2 className="card-title">{year} Release Calendar</h2>
            <div className="row" style={{ gap: 4 }}>
              <button type="button" className="btn btn-sm" onClick={() => setYear((y) => y - 1)}>
                ← {year - 1}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setYear(initialYear)}>
                Today
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setYear((y) => y + 1)}>
                {year + 1} →
              </button>
            </div>
          </div>
          <div className="row" style={{ gap: 14, fontSize: 12, flexWrap: 'wrap' }}>
            <span className="row" style={{ gap: 5, alignItems: 'center' }}>
              <span className="cal-legend-swatch is-allowed" /> Allowed ({config.startTime}–{config.endTime})
            </span>
            <span className="row" style={{ gap: 5, alignItems: 'center' }}>
              <span className="cal-legend-swatch is-blocked" /> Blocked
            </span>
            <span className="row" style={{ gap: 5, alignItems: 'center' }}>
              <span className="cal-legend-dot" /> Manual override
            </span>
          </div>
        </div>

        <div className="cal-year-grid">
          {MONTH_NAMES.map((monthName, monthIndex) => {
            const cells = buildMonthCells(year, monthIndex);
            return (
              <div key={monthName} className="cal-month-card">
                <div className="cal-month-title">{monthName}</div>
                <div className="cal-weekdays">
                  {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                    <span key={i}>{d}</span>
                  ))}
                </div>
                <div className="cal-days-grid">
                  {cells.map((cell, idx) => {
                    if (!cell.day || !cell.dateKey) {
                      return <span key={idx} className="cal-day-empty" />;
                    }
                    const evalDay = evaluateReleaseDay(cell.dateKey, config);
                    const isToday = cell.dateKey === status.dateKey;
                    const isOverride = evalDay.source !== 'default';
                    const title = `${cell.dateKey}: ${
                      evalDay.allowed ? `Allowed (${config.startTime}–${config.endTime} ${config.timezone})` : 'Blocked (full day)'
                    }${isOverride ? ` [Manual: ${evalDay.source === 'override_allow' ? 'Allow' : 'Block'}]` : ''}`;

                    return (
                      <button
                        key={cell.dateKey}
                        type="button"
                        title={title}
                        disabled={!canEdit}
                        onClick={() => setSelectedDate(cell.dateKey)}
                        className={[
                          'cal-day-cell',
                          evalDay.allowed ? 'is-allowed' : 'is-blocked',
                          isToday ? 'is-today' : '',
                          isOverride ? 'is-override' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {cell.day}
                        {isOverride && <span className="cal-override-dot" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Release Window Rules</h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
              Default schedule applies to all dates without a manual override. Manually allowed dates are open only during the configured working hours.
              {!canEdit && ' (Read-only — requires workflow:write permission to edit.)'}
            </p>
          </div>
          {overrideCount > 0 && (
            <span className="badge badge-primary">{overrideCount} manual override{overrideCount > 1 ? 's' : ''}</span>
          )}
        </div>

        <form onSubmit={handleSaveSettings} style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="form-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
            <div className="field">
              <label>Timezone (IANA)</label>
              <select
                className="select"
                value={timezone}
                disabled={!canEdit}
                onChange={(e) => setTimezone(e.target.value)}
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Window Start (HH:mm)</label>
              <input
                type="time"
                className="input"
                value={startTime}
                disabled={!canEdit}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Window End (HH:mm)</label>
              <input
                type="time"
                className="input"
                value={endTime}
                disabled={!canEdit}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>

          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 12, marginRight: 4 }}>Allowed Days:</span>
              {WEEKDAY_LABELS.map((wd) => {
                const active = allowedWeekdays.includes(wd.value);
                return (
                  <button
                    key={wd.value}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => toggleWeekday(wd.value)}
                    className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                    style={{ minWidth: 48 }}
                  >
                    {wd.label}
                  </button>
                );
              })}
            </div>
            {canEdit && (
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingSettings || !dirty}>
                {savingSettings ? 'Saving...' : 'Save Rules'}
              </button>
            )}
          </div>
        </form>
      </div>

      {selectedDate && selectedEval && (
        <div className="modal-backdrop" onClick={() => setSelectedDate(null)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title mono">{selectedDate}</h3>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedDate(null)}>
                Close
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13 }}>
                Current status:{' '}
                <span className={`badge ${selectedEval.allowed ? 'badge-success' : 'badge-danger'}`}>
                  {selectedEval.allowed ? 'Allowed' : 'Blocked'}
                </span>{' '}
                <span className="muted" style={{ fontSize: 12 }}>
                  ({selectedEval.source === 'default' ? 'default schedule' : selectedEval.source === 'override_allow' ? 'manual allow' : 'manual block'})
                </span>
              </div>
              <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
                Setting a day to <strong>Allow</strong> opens it only during working hours (
                <span className="mono">
                  {config.startTime}–{config.endTime} {config.timezone}
                </span>
                ). Setting it to <strong>Block</strong> prevents all non-emergency prod releases for the entire day.
              </p>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ background: '#dcfce7', color: '#166534', borderColor: '#86efac' }}
                  disabled={savingOverride}
                  onClick={() => handleSetOverride(selectedDate, 'allow')}
                >
                  Allow (working hours)
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ background: '#fee2e2', color: '#991b1b', borderColor: '#fca5a5' }}
                  disabled={savingOverride}
                  onClick={() => handleSetOverride(selectedDate, 'block')}
                >
                  Block (full day)
                </button>
                {selectedEval.source !== 'default' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={savingOverride}
                    onClick={() => handleSetOverride(selectedDate, 'default')}
                  >
                    Reset to Default
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
