# Release Calendar & Prod Release Window Check Design

## Intent & Why
Prevent accidental production deployments outside approved working hours while giving teams clear visibility into when releases are allowed, manual per-day overrides (holidays/maintenance/special release days), and an admin-only emergency bypass for urgent production releases.

## Goals
1. **Annual Release Calendar (`/calendar`)**: Full-year (12-month) calendar view where allowed days are green and blocked days are red, with clear indicators for manual overrides and today's date.
2. **Customizable Rules & Database Persistence**: Defaults to **Monday–Friday, `09:00–18:00`, `UTC`**. Users with `workflow:write` permission can edit timezone (IANA), start/end time, default allowed weekdays, and toggle per-day overrides (`allow`, `block`, or clear back to default). Persisted in database via `FluxaDatabaseState.releaseCalendar`.
3. **Rule Semantics**:
   - Manual `block` on a date blocks the entire day.
   - Manual `allow` on a date allows releases **only within the configured working hours** (e.g., `09:00–18:00` in the configured timezone).
   - Otherwise, falls back to whether the date's weekday is in `allowedWeekdays` and the time is within `startTime–endTime`.
4. **Release List Status Banner**: Banner above the Releases list table displaying whether production releases are **currently allowed** (green) or **blocked** (red), plus the **nearest allowed release window** (next window start when blocked; current window end when allowed) and a quick link to `/calendar`.
5. **Workflow Release Window Gate (`window_check` / `window_blocked`)**:
   - In both built-in workflows (`wf-golden-path` and `wf-env-vars`), insert `window_check` (Release Window Check) between `approved` and `deploying` (Deploy Prod), with a sibling failure status `window_blocked` (Outside Release Window).
   - Auto-migrate existing persisted workflows on API startup.
   - Transitions:
     - `approved → window_check` (`deploy`, `service:deploy`): Evaluates current time against the release calendar.
       - If allowed → automatically advances to `deploying` and executes the prod `deploy` action.
       - If blocked → transitions to `window_blocked`, records audit log with reason and next allowed release time.
     - `window_blocked → window_check` (`retry_window_check`, `service:deploy`): Re-evaluates the calendar; when in an allowed window, advances to `deploying`.
     - `window_blocked → deploying` (`force_deploy`, `requiredPermission: '*'`, `guardRule: { isSysAdmin: true }`): Emergency direct prod deploy, **admin only**, executes prod `deploy` action and records audit log.

## Non-Goals
- Per-workflow or per-system separate calendars (single global calendar keeps the Releases list banner unambiguous).
- Automatic scheduled/deferred deployment when the window opens (users retry manually once inside the window).
- Changing SQL table DDL (stored inside `FluxaDatabaseState`, persisted in `app_state` across SQLite, PostgreSQL, MySQL, file, and Cloudflare D1).

## Approaches Considered
- **Approach A (Selected)**: Shared pure module `packages/shared/src/release-calendar.ts` using standard `Intl.DateTimeFormat` (zero external dependencies, Cloudflare Workers compatible) + global `releaseCalendar` in `FluxaDatabaseState` + REST endpoints (`/api/calendar`, `/api/calendar/overrides/:date`) + `window_check` / `window_blocked` / `force_deploy` matching the existing `conflict_check` pattern.
- **Approach B (Rejected)**: Per-workflow calendars — rejected because the Releases list banner represents a single global release window status.

## API & Shared Data Model
- `packages/shared/src/release-calendar.ts`:
  - `ReleaseCalendarConfig`: `{ timezone: string; allowedWeekdays: number[]; startTime: string; endTime: string; overrides: Record<string, 'allow' | 'block'> }` (weekday `0=Sun..6=Sat`, default `[1,2,3,4,5]`, `09:00–18:00`, `UTC`).
  - `normalizeReleaseCalendarConfig(input)`: safe defaults and validation.
  - `evaluateReleaseDay(dateStr, config)`: `{ allowed: boolean; source: 'override_allow' | 'override_block' | 'default' }`.
  - `evaluateReleaseWindow(nowMs, config)`: `{ allowed: boolean; reason: string; dateKey: string; localTime: string; timezone: string; currentWindowEndMs: number | null; nextAllowedStartMs: number | null; nextAllowedDateKey: string | null }`.
- `apps/api/src/store.ts`: Add optional `releaseCalendar?: ReleaseCalendarConfig` to `FluxaDatabaseState` with default initialized in `createEmptyState()` and ensured on startup.
- `apps/api/src/index.ts`:
  - `GET /api/calendar`: returns `{ config, status, canEdit }`.
  - `PUT /api/calendar`: updates timezone, allowedWeekdays, startTime, endTime (requires `workflow:write`).
  - `PUT /api/calendar/overrides/:date`: sets `'allow' | 'block' | 'default'` (deletes key for `'default'`, requires `workflow:write`).
  - `POST /api/releases/:id/transition`: handle `window_check` auto-advance / block, and allow `force_deploy` from `window_blocked` for `isSysAdmin` only.
  - Release detail enrichment: attach `windowCheck` metadata when in `window_check` or `window_blocked`.
  - Startup workflow migration for `wf-golden-path` and `wf-env-vars` (and any workflow with `approved → deploying`).

## Frontend Changes
- `apps/web/src/router.ts`: Add `{ page: 'calendar' }` (`/calendar`).
- `apps/web/src/ReleaseCalendarPage.tsx`: Dedicated annual calendar component with year switcher, color-coded 12-month grid (green/red + override dot + today ring), click-to-override popover/modal, settings editor (timezone select, weekday toggles, HH:mm start/end time), and live window status card.
- `apps/web/src/App.tsx`:
  - Add sidebar nav item for **Release Calendar**.
  - Add live **Release Window Status** banner above the Releases table.
  - Show `window_blocked` alert banner (reason + next allowed window time + hint about Retry / Admin Emergency Deploy) on release detail view.
  - Add `window_check` and `window_blocked` to status filter dropdown and badge styling.
  - Handle `wf-golden-path` / `wf-env-vars` status transitions seamlessly.

## Builder Decisions & Defaults
- `allowedWeekdays` defaults to `[1, 2, 3, 4, 5]`, `startTime: '09:00'`, `endTime: '18:00'`, `timezone: 'UTC'`.
- `nextAllowedStartMs` scans up to 366 days ahead to find the earliest valid window start.
- Existing `apps/api/src/index.test.ts` tests are updated/extended to test both in-window, out-of-window, retry, and admin-only `force_deploy` flows.
