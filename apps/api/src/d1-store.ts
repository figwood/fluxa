import { INIT_SQL } from '@fluxa/db';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '@fluxa/db/schema';

/**
 * Create a typed Drizzle ORM client backed by Cloudflare D1.
 */
export function createD1Client(db: D1Database) {
  return drizzle(db, { schema });
}

/**
 * Execute idempotent DDL statements against a Cloudflare D1 binding.
 */
export async function initD1Schema(db: D1Database): Promise<void> {
  const statements = INIT_SQL.split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const stmt of statements) {
    await db.prepare(stmt).run();
  }
}
