import pg from 'pg';
import mysql from 'mysql2/promise';
import type { FluxaDatabaseState, PersistenceHook } from './store';

const STATE_KEY = 'main';

export function createPostgresPersistence(connectionString: string): PersistenceHook {
  const pool = new pg.Pool({ connectionString });
  let tableReady = false;

  async function ensureTable() {
    if (tableReady) return;
    await pool.query(
      `CREATE TABLE IF NOT EXISTS fluxa_app_state (
        key TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        updated_at BIGINT NOT NULL
      )`,
    );
    tableReady = true;
  }

  return {
    async load() {
      await ensureTable();
      const res = await pool.query<{ content: string }>(
        'SELECT content FROM fluxa_app_state WHERE key = $1',
        [STATE_KEY],
      );
      const raw = res.rows[0]?.content;
      if (!raw) return null;
      return JSON.parse(raw) as FluxaDatabaseState;
    },
    async save(state) {
      await ensureTable();
      await pool.query(
        `INSERT INTO fluxa_app_state (key, content, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (key) DO UPDATE
         SET content = EXCLUDED.content, updated_at = EXCLUDED.updated_at`,
        [STATE_KEY, JSON.stringify(state), Date.now()],
      );
    },
  };
}

export function createMysqlPersistence(connectionString: string): PersistenceHook {
  const pool = mysql.createPool(connectionString);
  let tableReady = false;

  async function ensureTable() {
    if (tableReady) return;
    await pool.query(
      `CREATE TABLE IF NOT EXISTS fluxa_app_state (
        \`key\` VARCHAR(64) PRIMARY KEY,
        content LONGTEXT NOT NULL,
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    );
    tableReady = true;
  }

  return {
    async load() {
      await ensureTable();
      const [rows] = await pool.query<mysql.RowDataPacket[]>(
        'SELECT content FROM fluxa_app_state WHERE `key` = ?',
        [STATE_KEY],
      );
      const raw = rows[0]?.content as string | undefined;
      if (!raw) return null;
      return JSON.parse(raw) as FluxaDatabaseState;
    },
    async save(state) {
      await ensureTable();
      await pool.query(
        `INSERT INTO fluxa_app_state (\`key\`, content, updated_at)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE content = VALUES(content), updated_at = VALUES(updated_at)`,
        [STATE_KEY, JSON.stringify(state), Date.now()],
      );
    },
  };
}
