import { INIT_SQL } from '@fluxa/db';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '@fluxa/db/schema';

export const MAX_D1_ARTIFACT_BYTES = 128 * 1024;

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

/**
 * Truncate artifact text to stay well within D1 row size limits.
 */
export function truncateArtifact(content: string, maxBytes = MAX_D1_ARTIFACT_BYTES): string {
  if (content.length <= maxBytes) return content;
  const notice = '\n...[truncated to fit D1 storage limit]';
  return content.slice(content.length - (maxBytes - notice.length)) + notice;
}

export async function putD1Artifact(db: D1Database, key: string, content: string): Promise<void> {
  const safeContent = truncateArtifact(content);
  await db
    .prepare(
      'INSERT INTO artifacts (key, content, created_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET content = excluded.content, created_at = excluded.created_at',
    )
    .bind(key, safeContent, Date.now())
    .run();
}

export async function getD1Artifact(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT content FROM artifacts WHERE key = ?').bind(key).first<{ content: string }>();
  return row?.content ?? null;
}

export async function pruneD1Artifacts(db: D1Database, maxAgeMs: number): Promise<void> {
  const cutoff = Date.now() - maxAgeMs;
  await db.prepare('DELETE FROM artifacts WHERE created_at < ?').bind(cutoff).run();
}

const APP_STATE_KEY = 'main';
let appStateTableReady = false;

export async function ensureD1AppStateTable(db: D1Database): Promise<void> {
  if (appStateTableReady) return;
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at INTEGER NOT NULL)',
    )
    .run();
  appStateTableReady = true;
}

export async function loadD1AppStateVersion(db: D1Database): Promise<number | null> {
  await ensureD1AppStateTable(db);
  const row = await db
    .prepare('SELECT updated_at FROM app_state WHERE key = ?')
    .bind(APP_STATE_KEY)
    .first<{ updated_at: number }>();
  return row ? Number(row.updated_at) : null;
}

export async function loadD1AppState<T>(db: D1Database): Promise<{ state: T; updatedAt: number } | null> {
  await ensureD1AppStateTable(db);
  const row = await db
    .prepare('SELECT content, updated_at FROM app_state WHERE key = ?')
    .bind(APP_STATE_KEY)
    .first<{ content: string; updated_at: number }>();
  if (!row?.content) return null;
  try {
    return { state: JSON.parse(row.content) as T, updatedAt: Number(row.updated_at) };
  } catch {
    return null;
  }
}

export async function saveD1AppState<T>(db: D1Database, state: T): Promise<number> {
  await ensureD1AppStateTable(db);
  const now = Date.now();
  await db
    .prepare(
      'INSERT INTO app_state (key, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at',
    )
    .bind(APP_STATE_KEY, JSON.stringify(state), now)
    .run();
  return now;
}
