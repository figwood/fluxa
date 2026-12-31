/**
 * Cloudflare Workers bindings for Fluxa API.
 * Uses D1 for all persistent data (including artifacts/snapshots/logs) by default.
 * R2 (`ARTIFACTS`) is optional and only needed for very large log archives.
 */
export interface FluxaEnv {
  DB?: D1Database;
  ARTIFACTS?: R2Bucket;
  ENVIRONMENT: string;
  ENCRYPTION_KEY?: string;
  JWT_SECRET?: string;
  DEMO?: string;
}
