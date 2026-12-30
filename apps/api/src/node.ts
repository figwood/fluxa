import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './index';
import { createFilePersistence } from './node-persistence';

const port = Number(process.env.PORT ?? 3000);
const staticDir = resolve(process.env.STATIC_DIR ?? '../web/dist');
const dataFile = process.env.FLUXA_DATA_FILE ?? resolve(process.env.DATA_DIR ?? './data', 'fluxa-store.json');

const app = createApp({
  persistence: createFilePersistence(dataFile),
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
        dataFile,
        staticDir: existsSync(staticDir) ? staticDir : null,
      }),
    );
  },
);
