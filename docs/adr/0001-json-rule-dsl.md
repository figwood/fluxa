# ADR 0001: Replace Embedded Tengo Scripts with a JSON Rule DSL

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

The legacy Go backend (`publish-tool`) embedded `github.com/d5/tengo/v2` to evaluate workflow transition guards and post-transition actions, injecting hardcoded role variables (`tl`, `qa`, `sre`, `reporter`, `po`).

Cloudflare Workers prohibits dynamic code evaluation (`eval` / `new Function`), and arbitrary scripts are difficult to validate and render in a visual workflow editor.

## Decision

Replace embedded imperative scripts with a declarative, typed **JSON Rule & Action DSL** in `@fluxa/shared`:

- Guard conditions compose boolean nodes (`all`, `any`, `not`, `eq`, `neq`, `in`, role helpers).
- Actions are strictly typed unions (`assign`, `notify`, `transit`, `deploy`, `rollback`).

## Consequences

- Safe, deterministic execution inside Cloudflare Workers.
- Directly unit-testable with Vitest.
- Visual form-based rule editing inside ReactFlow without writing code.
