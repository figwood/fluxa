# Fluxa

> An Internal Developer Platform (IDP) for self-service releases, visual workflow governance, and environment configuration management.

Fluxa is a full-stack TypeScript IDP that combines release orchestration, visual approval pipelines, environment variable releases, conflict detection, and scoped RBAC in a single lightweight application. It supports multiple persistence backends including **PostgreSQL**, **MySQL**, local file storage, and Cloudflare D1.

## Live Demo

- **URL**: https://fluxa.fogsea.top
- **Overview**: A hosted preview instance running on Cloudflare Workers (with D1 for persistence). Use the `Persona` selector in the top-right corner to switch between demo roles (`admin`, `tech_leader`, `qa`, and regular user) and explore the full release lifecycle.

## Architecture Overview

```text
fluxa/
├── packages/
│   ├── shared/      # Zod schemas, scoped RBAC, JSON Rule DSL, conflict checks, env inheritance
│   ├── db/          # Drizzle ORM schema + demo seed data
│   └── providers/   # Pluggable Repo / Deploy / Notifier interfaces + Simulated / GitHub / Webhook adapters
└── apps/
    ├── api/         # Hono API server with pluggable persistence (PostgreSQL, MySQL, file, D1) and audit logging
    └── web/         # Vite + React 19 SPA
```

## Project Highlights

1. **Flexible Storage & Deployment**: Supports **PostgreSQL**, **MySQL**, local JSON file storage, and Cloudflare D1 out of the box via a minimal persistence interface (`DB_DRIVER` / `DATABASE_URL`), so you can run it against your existing database or standalone with minimal operational overhead.
2. **Visual Top-Down Workflow Engine**: Jira-inspired top-down flowchart editor supporting node dragging, auto-layout, status/transition editing, guard rules (zero-`eval` JSON Rule DSL), status-level `onEnterActions`, transition-level `actions` (`deploy`, `rollback`, `notify`, `assign`), and configurable conflict-check rules.
3. **Extensible Release Workflows**: Workflows are fully configurable rather than hardcoded—teams can define custom release pipelines, statuses, approval gates, and actions to fit their own delivery processes. Built-in templates include:
   - **Golden Path Release (`wf-golden-path`)**: Multi-service version releases following `draft → conflict_check → staging_deploying → qa_review → pending_approval → prod_deploying → released`, with automatic advancement after staging and production deployments.
   - **Environment Variables Release (`wf-env-vars`)**: Single-service environment variable releases with Staging/Production CRUD editing, validation, and synchronized service version deployment.
4. **Conflict Detection**: Checks for conflicts before release so issues can be caught and resolved before deployment proceeds.
5. **Jira-Style Ticket Operations & Full Traceability**:
   - Permission-filtered `Operations` status dropdown on the Release Detail panel executes transitions immediately upon selection.
   - Built-in `terminated` status lets the reporter manually abort a release from any state across all workflows.
   - Built-in `retry_staging` transition allows retrying staging deployment from `qa_review` or `failed`.
   - `Deployment Runs` displays `Executed At` and `Duration` with simulated deployment latency, paired with a complete per-release `Activity Log`.
6. **Multi-Condition Filtering & CSV Export**: Supports combining multiple filter conditions (status, environment, workflow, reporter, assignee, custom time range, etc.) to accurately locate specific release records, and export the filtered results to **CSV**.
7. **Scoped RBAC Governance & Encryption**: Built-in `admin`, `tech_leader`, and `qa` roles plus modal-based CRUD for custom roles using wildcard/resource-scoped permissions (`*`, `system:*`, `service:deploy`, etc.). Sensitive environment variables are encrypted with Web Crypto AES-GCM.

## Usage Guide

### 1. Roles & Navigation Access

Use the `Persona` selector in the top-right corner to switch demo accounts:

- **admin**: Full access to `Statistics`, `Service Catalog`, `Releases`, `Workflows`, and `Audit & RBAC`.
- **tech_leader**: Access to `Statistics`, `Service Catalog`, and `Releases`.
- **qa**: Access to `Releases` (cannot create releases, but can review and approve QA gates).
- **Regular users**: Access to `Releases` only; the left sidebar is hidden automatically.

> The left sidebar can be toggled at any time via the menu button in the header.

### 2. Releases

- **Filter & Export**: Click `Filter` to open the multi-condition filter modal (`Time Range` spans a full row with `From`/`To` below when `Custom range` is selected). Once filters are active, filter chips, `Clear Filters`, and `Export CSV` appear.
- **Create a Release**: Click `+ Create Release` to open the dedicated creation page:
  - **Golden Path Release**: Enter a title, choose a system, pick services and target versions via cascading selectors, and provide `ccTo` and change details. Duplicate-service validation runs on submit.
  - **Environment Variables Release**: Select one service and version, then create, update, or delete Staging/Production environment variables (at least one change is required). Changes apply alongside the service deployment.
- **Review & Transition**: Open any release ticket to inspect details, conflict warnings, deployment runs, and `Activity Log`. Use the blue `Operations` dropdown on the right panel to run transitions permitted for your role.

### 3. Service Catalog

Organized into three focused sub-tabs with modal-based creation forms:

- **Systems**: Manage projects/systems (code, name, owner, environments, notify group) with search. Click a system's service count button to jump directly to `Services & Git Repositories` filtered to that system.
- **Services & Git Repositories**: Filter by system and search by name, slug, or repository URL. Click `List Tags` to view Git tags in a modal.
- **Environments**: Manage Kubernetes (`k8s`) and Virtual Machine (`vm`) target environments and approval settings.

### 4. Workflows (Admin Only)

- Select a workflow from the top dropdown (defaults to the first workflow).
- Click any **status node** to edit its display name, category, and **`On-Enter Actions` (JSON array)**.
- Click any **transition label** to edit source/target statuses, required permission, `Guard Rule`, and **`Actions` (JSON array)**.
- Open the conflict rules editor to toggle checks or modify the rule configuration JSON directly.

### 5. Audit & RBAC (Admin Only)

- In `RBAC Roles & Permissions`, click `+ Create Role` to add a custom role in a modal, or use `Edit` / `Delete` in the table rows. Built-in roles and roles currently assigned to system members cannot be deleted.

## Development Steps

### Prerequisites

- Node.js `>= 22.18.0`
- pnpm `>= 10` (`packageManager`: `pnpm@12.21.0`)
- Optional: PostgreSQL 16+, MySQL 8+, or Docker & Docker Compose

### 1. Install Dependencies

```bash
pnpm install
```

### 2. Run Local Development Servers

Run the API and web frontend in separate terminals:

```bash
# Start the Hono API server (apps/api)
pnpm dev:api

# Start the Vite React SPA (apps/web)
pnpm dev:web
```

### 3. Typecheck, Test & Build

```bash
pnpm typecheck
pnpm test
pnpm build
```

You can also run checks per package:

```bash
pnpm --filter @fluxa/api typecheck
pnpm --filter @fluxa/api test
pnpm --filter @fluxa/web typecheck
pnpm --filter @fluxa/web build
```

### 4. Generate Database Schema

```bash
pnpm db:generate
```

### 5. Configuration & Deployment

Fluxa automatically selects its storage backend in the Node.js runtime based on `DB_DRIVER` and `DATABASE_URL`:

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP server port | `3000` |
| `DB_DRIVER` | Storage driver: `file`, `postgres`, or `mysql` (auto-detected from `DATABASE_URL` when omitted) | `file` |
| `DATABASE_URL` | PostgreSQL or MySQL connection string (`postgresql://...` or `mysql://...`) | — |
| `DATA_DIR` / `FLUXA_DATA_FILE` | File storage directory/path when using `DB_DRIVER=file` | `/data` / `/data/fluxa-store.json` |
| `JWT_SECRET` | Secret used to sign session tokens | — |
| `ENCRYPTION_KEY` | Base64 32-byte key (or passphrase derived via SHA-256) for encrypting secrets | — |

#### With PostgreSQL (Docker Compose)

```bash
docker compose -f docker-compose.postgres.yml up -d --build
```

#### With MySQL (Docker Compose)

```bash
docker compose -f docker-compose.mysql.yml up -d --build
```

#### Standalone File Storage (Docker Compose)

```bash
cp .env.example .env
docker compose up -d --build
```

#### Run Directly with Node.js

```bash
pnpm build
DB_DRIVER=postgres DATABASE_URL=postgresql://fluxa:fluxa@localhost:5432/fluxa STATIC_DIR=./apps/web/dist node apps/api/dist/node.js
# or MySQL:
DB_DRIVER=mysql DATABASE_URL=mysql://fluxa:fluxa@localhost:3306/fluxa STATIC_DIR=./apps/web/dist node apps/api/dist/node.js
```

#### Live Demo Hosting (Cloudflare Workers)

The preview site at https://fluxa.fogsea.top is deployed on Cloudflare Workers (with D1 for persistence) for convenient online previewing.
