# Release Calendar & Prod Release Window Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a database-persisted annual Release Calendar (default Mon–Fri 09:00–18:00 UTC, customizable timezone/hours/per-day overrides), a live status banner on the Releases list page, and a `window_check` / `window_blocked` gate with retry and admin-only `force_deploy` before prod deployment in Fluxa workflows.

**Architecture:** Share a pure `Intl.DateTimeFormat`-based calculator in `packages/shared/src/release-calendar.ts` between API and web. Persist config and per-day overrides in `FluxaDatabaseState.releaseCalendar` (zero SQL DDL change). Mirror the existing `conflict_check` pattern in `apps/api/src/index.ts` and `packages/db/src/seed.ts`.

**Tech Stack:** TypeScript, Zod, Vitest, Hono, React 19, Vite, pnpm monorepo.

**Spec:** `docs/superpowers/specs/2026-12-31-release-calendar-window-check-design.md`

## Global Constraints
- Zero `eval` / `new Function`; compatible with Cloudflare Workers.
- Default calendar: Monday–Friday (`[1, 2, 3, 4, 5]`), `09:00`–`18:00`, `UTC`.
- Manual `allow` on a date allows releases **only during the configured working hours**; manual `block` blocks the entire day.
- `force_deploy` from `window_blocked` to `deploying` is **admin-only** (`isSysAdmin: true`, `requiredPermission: '*'`).
- Updating calendar settings/overrides requires `workflow:write` permission.

## Review Focus
- Invalid IANA timezone string falling back safely to `UTC`.
- `startTime >= endTime` rejected by Zod validation on `PUT /api/calendar`.
- Manual `allow` on a weekend outside working hours returning `allowed: false` with next allowed start inside that day's window (or next allowed day).
- Non-admin calling `force_deploy` from `window_blocked` receiving `403`.
- Existing persisted workflows missing `window_check` / `window_blocked` / `force_deploy` auto-migrated on startup without duplicating transitions.

---

### Task 1: Shared Release Calendar Module & Tests
**Files:**
- Create: `packages/shared/src/release-calendar.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `packages/shared/src/schemas.ts`
- Test: `packages/shared/src/release-calendar.test.ts`

**Interfaces:**
- Exports `DEFAULT_RELEASE_CALENDAR`, `ReleaseCalendarConfig`, `ReleaseDayEvaluation`, `ReleaseWindowStatus`, `normalizeReleaseCalendarConfig`, `isValidTimeZone`, `formatLocalDateTime`, `evaluateReleaseDay`, `evaluateReleaseWindow`, `updateReleaseCalendarSchema`, `setReleaseCalendarOverrideSchema`.

- [ ] **Step 1:** Create `packages/shared/src/release-calendar.ts` with pure `Intl.DateTimeFormat` timezone helpers, `evaluateReleaseDay`, and `evaluateReleaseWindow` (scanning up to 366 days ahead).
- [ ] **Step 2:** Export it from `packages/shared/src/index.ts` and add Zod schemas to `packages/shared/src/schemas.ts`.
- [ ] **Step 3:** Add unit tests in `packages/shared/src/release-calendar.test.ts` covering defaults, weekday boundaries, custom timezone (`Asia/Shanghai`), manual `block`, manual `allow` inside vs outside hours, and invalid timezone fallback.
- [ ] **Step 4:** Run `pnpm --filter @fluxa/shared test`.

---

### Task 2: Workflow Seed, Store Persistence & API Endpoints
**Files:**
- Modify: `packages/db/src/seed.ts`
- Modify: `apps/api/src/store.ts`
- Modify: `apps/api/src/index.ts`
- Test: `apps/api/src/index.test.ts`

**Interfaces:**
- `FluxaDatabaseState.releaseCalendar?: ReleaseCalendarConfig`
- `GET /api/calendar` -> `{ config, status, canEdit }`
- `PUT /api/calendar` -> `{ config, status, canEdit }` (requires `workflow:write`)
- `PUT /api/calendar/overrides/:date` -> `{ config, status, canEdit }` (requires `workflow:write`)
- `POST /api/releases/:id/transition`: `window_check` auto-advance / block, `retry_window_check`, admin-only `force_deploy`.

- [ ] **Step 1:** Update `wf-golden-path` and `wf-env-vars` in `packages/db/src/seed.ts` to insert `window_check` and `window_blocked` between `approved` and `deploying`, with `deploy` (`approved -> window_check`), `enter_deploy` (`window_check -> deploying`), `retry_window_check` (`window_blocked -> window_check`), and `force_deploy` (`window_blocked -> deploying`, admin-only).
- [ ] **Step 2:** Add `releaseCalendar` to `FluxaDatabaseState` in `apps/api/src/store.ts`.
- [ ] **Step 3:** In `apps/api/src/index.ts`:
  - Add startup auto-migration for `releaseCalendar` and for workflows missing `window_check` / `window_blocked` / `force_deploy`.
  - Add `GET /api/calendar`, `PUT /api/calendar`, `PUT /api/calendar/overrides/:date`.
  - Enrich release responses with `windowCheck` when status is `window_check` or `window_blocked`.
  - Handle `window_check` in `POST /api/releases/:id/transition` (mirroring `conflict_check`) and record audit logs.
- [ ] **Step 4:** Add/update API tests in `apps/api/src/index.test.ts` covering calendar CRUD, RBAC (`403` for non-admin), `window_blocked` transition, retry in-window, and admin-only `force_deploy`.
- [ ] **Step 5:** Run `pnpm --filter @fluxa/api test`.

---

### Task 3: Frontend Release Calendar Page, Banner & Release Detail UI
**Files:**
- Modify: `apps/web/src/router.ts`
- Create: `apps/web/src/ReleaseCalendarPage.tsx`
- Modify: `apps/web/src/App.tsx`
- Modify: `apps/web/src/styles.css` (minimal styles for annual calendar grid & banner)

- [ ] **Step 1:** Add `{ page: 'calendar' }` (`/calendar`) to `apps/web/src/router.ts`.
- [ ] **Step 2:** Create `apps/web/src/ReleaseCalendarPage.tsx` with year selector, 12-month grid (green allowed / red blocked / override dot / today outline), click-to-override modal/popover, rule editor (timezone, start/end time, allowed weekdays), and live status card.
- [ ] **Step 3:** In `apps/web/src/App.tsx`:
  - Add **Release Calendar** nav item.
  - Fetch `/api/calendar` and display the live release window status banner above the Releases list table.
  - Show `window_blocked` alert box in Release Detail (reason + next allowed time + Retry / Admin Emergency Deploy note).
  - Add `window_check` and `window_blocked` to status badges and status filter dropdown.
- [ ] **Step 4:** Run `pnpm typecheck`, `pnpm test`, and `pnpm build`.
