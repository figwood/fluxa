# Fluxa

> A Cloudflare-native Internal Developer Platform (IDP) for self-service releases, workflow governance, and environment configuration management.

Fluxa is a ground-up TypeScript re-architecture of a bespoke release management tool into a generic, cloud-native IDP that runs **100% on Cloudflare** with zero persistent servers to maintain.

## Architecture

```text
fluxa/
├── packages/
│   ├── shared/      # Zod schemas, scoped RBAC (scopeMatches), JSON Rule DSL, env inheritance
│   ├── db/          # Drizzle ORM schema (Cloudflare D1 / SQLite) + demo seed data
│   └── providers/   # Pluggable Repo / Deploy / Notifier interfaces + Simulated & Webhook adapters
├── apps/
│   ├── api/         # Cloudflare Workers + Hono API (with Workflows, Queues, Cron & Observability)
│   └── web/         # Vite + React 19 SPA (hosted on Workers Static Assets)
└── docs/
    ├── architecture.md
    └── adr/         # Architecture Decision Records
```

## Core Pillars

1. **Service Catalog** — `System → Service → Environment` hierarchy with owners, repository references, active versions, and deployment history.
2. **Golden Path Workflows** — State-machine release pipelines governed by a safe, zero-`eval` **JSON Rule & Action DSL** (replacing embedded imperative scripts).
3. **Config & Secret Governance** — Layered environment inheritance (`system → service → environment`), AES-GCM encryption via Web Crypto API, and immutable snapshots in R2.
4. **Scoped RBAC & Audit Trail** — Wildcard + resource-scoped permission matching (`*`, `system:*`, `service:deploy`, `group:a,b,c`) with full change and release audit logs.

## Quick Start

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

### Deploy on VPS with Docker (Single Container)

```bash
cp .env.example .env
docker compose up -d --build
```

The container serves both the Vite SPA and the Hono `/api/*` endpoints on port `3000`, storing data in the `fluxa_data` volume (`/data`).

## Documentation

- [Architecture Overview](./docs/architecture.md)
- [ADR 0001: JSON Rule DSL over Embedded Scripts](./docs/adr/0001-json-rule-dsl.md)
- [ADR 0002: D1 + R2 Storage Separation](./docs/adr/0002-d1-r2-separation.md)
- [ADR 0003: Hono API + Static SPA over Next.js BFF](./docs/adr/0003-hono-spa-over-nextjs-bff.md)
