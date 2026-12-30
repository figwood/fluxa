import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import app from './index';

const port = Number(process.env.PORT ?? 3000);
const staticDir = resolve(process.env.STATIC_DIR ?? '../web/dist');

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
        staticDir: existsSync(staticDir) ? staticDir : null,
      }),
    );
  },
);
