# Fluxa Architecture

Fluxa is a **100% Cloudflare-native** Internal Developer Platform (IDP) for self-service releases, workflow governance, and environment configuration management.

## High-Level Topology

```text
Browser
  │
  ▼
Workers Static Assets (apps/web — Vite + React 19 SPA)
  │  same-origin /api/*
  ▼
Cloudflare Workers (apps/api — Hono + Zod)
  ├── D1 (Drizzle ORM)    ── Catalog, RBAC, workflows, releases, env metadata
  ├── R2                  ── Immutable config snapshots & deployment logs
  ├── Workflows           ── Durable multi-step release execution & rollback
  ├── Queues              ── Async webhook / notification delivery
  └── Cron Triggers       ── Log retention & public demo reset
```

## Removed Company-Specific Couplings

Compared to the legacy `publish-tool` / `publish-web` repositories, Fluxa intentionally drops:

- **Portainer & Nexus** runtime coupling (replaced with pluggable `DeployProvider` / `RepoProvider` contracts)
- **WeChat miniprogram (`miniprogram-ci`)** subprocess execution
- **GitLab R&D quality reports** (`REPORT_RULES.md`)
- **Internal LDAP TCP sync** & private Docker/npm mirrors
- **Next.js BFF proxy routes** (`app/api/**`)

## Cloudflare Deployment Notes

This repository intentionally omits a Wrangler config so you can initialize and deploy cleanly with the official Cloudflare CLI (`cf`):

- Use `cf` for Workers, D1, R2, Queues, and Workflows provisioning.
- Enable **Workers Logs** and **Traces** (`observability.enabled` and `observability.traces.enabled`) in production.
- Store `ENCRYPTION_KEY` and `JWT_SECRET` as Worker secrets, never in source control.
