import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './index';
import { createFilePersistence } from './node-persistence';
import { createMysqlPersistence, createPostgresPersistence } from './sql-persistence';
import type { PersistenceHook } from './store';

const port = Number(process.env.PORT ?? 3000);
const staticDir = resolve(process.env.STATIC_DIR ?? '../web/dist');
const dataFile = process.env.FLUXA_DATA_FILE ?? resolve(process.env.DATA_DIR ?? './data', 'fluxa-store.json');
const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
const explicitDriver = (process.env.DB_DRIVER ?? '').trim().toLowerCase();

function resolvePersistence(): { driver: 'file' | 'postgres' | 'mysql'; persistence: PersistenceHook } {
  const isPostgres =
    explicitDriver === 'postgres' ||
    explicitDriver === 'postgresql' ||
    databaseUrl.startsWith('postgres://') ||
    databaseUrl.startsWith('postgresql://');
  if (isPostgres) {
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=postgres');
    }
    return { driver: 'postgres', persistence: createPostgresPersistence(databaseUrl) };
  }

  const isMysql = explicitDriver === 'mysql' || databaseUrl.startsWith('mysql://');
  if (isMysql) {
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=mysql');
    }
    return { driver: 'mysql', persistence: createMysqlPersistence(databaseUrl) };
  }

  return { driver: 'file', persistence: createFilePersistence(dataFile) };
}

const { driver: storageDriver, persistence } = resolvePersistence();

const app = createApp({
  persistence,
  encryptionKey: process.env.ENCRYPTION_KEY,
  jwtSecret: process.env.JWT_SECRET,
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
        storageDriver,
        ...(storageDriver === 'file' ? { dataFile } : {}),
        staticDir: existsSync(staticDir) ? staticDir : null,
      }),
    );
  },
);
