# ADR 0002: Separate Metadata (D1) from Immutable Snapshots (R2)

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

The legacy MySQL schema stored large `longtext` columns (`docker_compose`, `env_file`, `last_docker_compose`, `last_env_file`) inline inside `svc_pub_log` and `svc_deploy_log`.

## Decision

- Store relational metadata (catalog, RBAC, workflows, releases, env var keys, encrypted values) in **Cloudflare D1** via Drizzle ORM.
- Store immutable deployment configuration snapshots and raw deployment logs in **Cloudflare R2**, referenced by `snapshot_r2_key` and `log_r2_key`.

## Consequences

- Small, fast D1 queries and predictable row sizes.
- Immutable, auditable snapshots that make diffing and rollback straightforward.
