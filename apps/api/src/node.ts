import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './index';
import { createFilePersistence } from './node-persistence';
import { createMysqlPersistence, createPostgresPersistence, createSqlitePersistence } from './sql-persistence';
import type { PersistenceHook } from './store';

const port = Number(process.env.PORT ?? 3000);
const staticDir = resolve(process.env.STATIC_DIR ?? '../web/dist');
const dataDir = process.env.DATA_DIR ?? './data';
const dataFile = process.env.FLUXA_DATA_FILE ?? resolve(dataDir, 'fluxa-store.json');
const databasePath = process.env.DATABASE_PATH ?? resolve(dataDir, 'fluxa.db');
const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
const explicitDriver = (process.env.DB_DRIVER ?? '').trim().toLowerCase();

function resolvePersistence(): {
  driver: 'sqlite' | 'postgres' | 'mysql' | 'file';
  persistence: PersistenceHook;
  meta: Record<string, string>;
} {
  const isPostgres =
    explicitDriver === 'postgres' ||
    explicitDriver === 'postgresql' ||
    databaseUrl.startsWith('postgres://') ||
    databaseUrl.startsWith('postgresql://');
  if (isPostgres) {
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=postgres');
    }
    return { driver: 'postgres', persistence: createPostgresPersistence(databaseUrl), meta: {} };
  }

  const isMysql = explicitDriver === 'mysql' || databaseUrl.startsWith('mysql://');
  if (isMysql) {
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=mysql');
    }
    return { driver: 'mysql', persistence: createMysqlPersistence(databaseUrl), meta: {} };
  }

  if (explicitDriver === 'file') {
    return { driver: 'file', persistence: createFilePersistence(dataFile), meta: { dataFile } };
  }

  const sqliteTarget =
    databaseUrl.startsWith('sqlite://') || databaseUrl.startsWith('file:') ? databaseUrl : databasePath;
  return {
    driver: 'sqlite',
    persistence: createSqlitePersistence(sqliteTarget),
    meta: { databasePath: sqliteTarget },
  };
}

const rawDemo = (process.env.DEMO ?? '').trim().toLowerCase();
const demoMode = rawDemo !== '0' && rawDemo !== 'false';
const { driver: storageDriver, persistence, meta } = resolvePersistence();

const app = createApp({
  persistence,
  encryptionKey: process.env.ENCRYPTION_KEY,
  jwtSecret: process.env.JWT_SECRET,
  demoMode,
});

if (existsSync(staticDir)) {
  app.use('/*', serveStatic({ root: staticDir }));
  app.get('*', serveStatic({ path: resolve(staticDir, 'index.html') }));
}

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(
      JSON.stringify({
        service: 'fluxa-api',
        runtime: 'node',
        port: info.port,
        demoMode,
        storageDriver,
        ...meta,
        staticDir: existsSync(staticDir) ? staticDir : null,
      }),
    );
  },
);
