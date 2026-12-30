/**
 * Cloudflare Workers bindings for Fluxa API.
 * When deploying with `cf`, align these names with your bindings config.
 */
export interface FluxaEnv {
  DB: D1Database;
  ARTIFACTS: R2Bucket;
  ENVIRONMENT: string;
  ENCRYPTION_KEY: string;
  JWT_SECRET: string;
}
