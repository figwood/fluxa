# Fluxa

> An Internal Developer Platform (IDP) for self-service releases, visual workflow governance, and environment configuration management.

Fluxa is a full-stack TypeScript IDP that brings release orchestration, visual approval pipelines, environment variable releases, conflict detection, and scoped RBAC together in a lightweight, self-hostable application. It supports **SQLite**, **PostgreSQL**, and **MySQL** out of the box.

![Fluxa Releases Overview](./assets/screenshots/releases.png)

---

## Live Demo

- **Demo URL**: [https://fluxa.fogsea.top](https://fluxa.fogsea.top)
- **Overview**: Use the **Persona** selector in the top-right header to switch between demo accounts (`Alice (Admin)`, `Bob (Tech Leader)`, `Dana (QA)`, and `Carol (Developer)`) and explore the end-to-end release lifecycle. *(The online preview instance runs on Cloudflare Workers.)*

---

## Usage Tutorial

For a complete feature walkthrough with annotated screenshots—covering persona permissions, multi-condition filtering & CSV export, release creation, ticket transitions, statistics, Service Catalog (including Notify Groups), visual workflow customization, and RBAC administration—see **[TUTORIAL.md](./TUTORIAL.md)**.

---

## Project Highlights

- **Extensible Release Workflows**: Workflows are fully configurable rather than hardcoded. Teams can define custom release pipelines, statuses, transitions, approval gates, and JSON actions to match their actual delivery processes, starting from built-in templates such as **Golden Path Release** and **Environment Variables Release**.
- **Visual Top-Down Workflow Engine**: Jira-inspired top-down flowchart editor supporting node dragging, auto-layout, zero-`eval` JSON guard rules, status `On-Enter Actions`, and transition `Actions` (`deploy`, `rollback`, `notify`, `assign`).
- **Notify Groups & Scriptable Notifications**: Manage notification groups under **Service Catalog → Notify Groups** with full CRUD across 10 mainstream channels (`slack`, `lark`, `dingtalk`, `wecom`, `teams`, `discord`, `telegram`, `webhook`, `email`, and `pagerduty`). Systems bind directly to a Notify Group, and workflow `notify` actions can target a specific group or dynamically route to the release system's group using `"notifyGroupId": "$system.notifyGroupId"` (with automatic webhook POST delivery when the target is an HTTP(S) URL).
- **Conflict Detection**: Detects conflicts before release so issues can be caught and resolved prior to deployment.
- **Jira-Style Ticket Operations & Traceability**: Permission-filtered **Operations** status dropdown, reporter-triggered `terminated` state from any stage, `retry_staging` support, per-deployment execution timestamps & durations, and a complete ticket **Activity Log**.
- **Multi-Condition Filtering & CSV Export**: Combine multiple filter criteria (keyword, status, system, service, workflow, environment, reporter, assignee, and preset or custom time ranges) to accurately locate specific release records and export results to **CSV**.
- **Scoped RBAC Governance & Secret Encryption**: Built-in and custom roles managed via modal CRUD with wildcard and resource-scoped permissions (`*`, `system:*`, `service:deploy`, `release:qa_approve`, etc.), plus Web Crypto AES-GCM encryption for secret environment variables.
- **Guided First-Run Setup (`DEMO=0`)**: Launch with `DEMO=0` for a clean database and a step-by-step **Initial Setup Wizard** (admin account with password, team members, environments, notify groups, systems, and services) that runs once and persists a completion flag in the database.
- **Service Tags & CI Token Reporting**: Persist service tags directly in Fluxa with manual CRUD in **Service Catalog → Services → Tags** and dedicated `X-Fluxa-CI-Token` API keys (managed in **Audit & RBAC → CI API Tokens**) for pushing new tags from GitLab CI, GitHub Actions, or Jenkins.
- **Multi-Database Support**: Supports **SQLite**, **PostgreSQL**, and **MySQL** (as well as local JSON file persistence) through `DB_DRIVER` / `DATABASE_URL`, with dedicated Docker Compose configurations for each database.

---

## Architecture

```text
fluxa/
├── packages/
│   ├── shared/      # Zod schemas, scoped RBAC, JSON Rule DSL, conflict checks, env inheritance
│   ├── db/          # Drizzle ORM schema + demo seed data
│   └── providers/   # Pluggable Repo / Deploy / Notifier interfaces + Simulated / GitHub / Webhook adapters
├── apps/
│   ├── api/         # Hono API server with pluggable persistence (SQLite, PostgreSQL, MySQL, file, D1)
│   └── web/         # Vite + React 19 SPA
├── Dockerfile
├── docker-compose.yml           # Fluxa with built-in SQLite (/data/fluxa.db)
├── docker-compose.postgres.yml  # Fluxa + PostgreSQL 16
└── docker-compose.mysql.yml     # Fluxa + MySQL 8.4
```

---

## Development & Deployment Steps

### Prerequisites

- **Node.js** `>= 22.18.0`
- **pnpm** `>= 10` (`packageManager`: `pnpm@12.21.0`)
- *(Optional)* **Docker & Docker Compose**, **PostgreSQL 16+**, or **MySQL 8.4+**

### 1. Install Dependencies

```bash
pnpm install
```

### 2. Start Local Development Servers

Run the API server and web SPA in two terminals:

```bash
# Terminal 1 — Hono API server (apps/api)
pnpm dev:api

# Terminal 2 — Vite React SPA (apps/web)
pnpm dev:web
```

### 3. Typecheck, Test & Build

```bash
pnpm typecheck
pnpm test
pnpm build
```

Run checks for an individual package:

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

### 5. Environment Configuration

In the Node.js runtime, Fluxa selects its persistence driver automatically from `DB_DRIVER` and `DATABASE_URL`:

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP listen port | `3000` |
| `DEMO` | `1` to seed demo accounts/data and persona switcher; `0` for a clean database with the first-run **Initial Setup Wizard** and email/password login | `1` |
| `DB_DRIVER` | `sqlite`, `postgres`, `mysql`, or `file` (auto-detected from `DATABASE_URL` when omitted) | `sqlite` |
| `DATABASE_URL` | Connection URL for PostgreSQL (`postgresql://...`), MySQL (`mysql://...`), or SQLite (`sqlite://...`) | — |
| `DATABASE_PATH` | SQLite database file path when `DB_DRIVER=sqlite` | `/data/fluxa.db` |
| `DATA_DIR` / `FLUXA_DATA_FILE` | Directory / JSON file path when `DB_DRIVER=file` | `/data` / `/data/fluxa-store.json` |
| `JWT_SECRET` | Secret key used to sign authentication tokens | — |
| `ENCRYPTION_KEY` | 32-byte Base64 key (or passphrase derived via SHA-256) for secret encryption | — |

#### Demo Mode vs. Initial Setup Wizard (`DEMO`)

- **`DEMO=1` (default)**: Loads sample users, systems, services, workflows, and releases for quick evaluation.
- **`DEMO=0`**: Starts with a clean database (built-in roles and default workflows only) and launches the **Initial Setup Wizard** (Admin with password → Members → Environments → Notify Groups → Systems → Services → Finish). After completion, Fluxa saves a `setupCompleted` marker in the database so future restarts go directly to the login screen. Remember to add version tags under **Service Catalog → Services → Tags** or push them from CI using an `X-Fluxa-CI-Token` before creating releases.

### 6. Deployment with Docker Compose

#### Option A: SQLite (Single Container)

```bash
cp .env.example .env
docker compose up -d --build
```

#### Option B: PostgreSQL

```bash
docker compose -f docker-compose.postgres.yml up -d --build
```

#### Option C: MySQL

```bash
docker compose -f docker-compose.mysql.yml up -d --build
```

### 7. Direct Node.js Execution

```bash
pnpm build

# SQLite
DB_DRIVER=sqlite DATABASE_PATH=./data/fluxa.db STATIC_DIR=./apps/web/dist node apps/api/dist/node.js

# PostgreSQL
DB_DRIVER=postgres DATABASE_URL=postgresql://fluxa:fluxa@localhost:5432/fluxa STATIC_DIR=./apps/web/dist node apps/api/dist/node.js

# MySQL
DB_DRIVER=mysql DATABASE_URL=mysql://fluxa:fluxa@localhost:3306/fluxa STATIC_DIR=./apps/web/dist node apps/api/dist/node.js
```
