# ADR 0003: Hono API + Static SPA over Next.js BFF

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

The legacy `publish-web` project used Next.js 15 App Router primarily as a static UI plus ~100 thin `app/api/**` proxy routes forwarding requests to the Go server.

## Decision

- Serve the frontend as a lightweight **Vite + React 19 SPA** via **Workers Static Assets**.
- Expose the backend directly on the same origin (`/api/*`) using **Hono** on Cloudflare Workers.

## Consequences

- Eliminates redundant BFF proxy boilerplate.
- Faster builds, simpler deployments, and zero SSR overhead for an authenticated dashboard.
