import { Hono } from 'hono';
import {
  checkPermission,
  createReleaseSchema,
  createServiceSchema,
  createSystemSchema,
  evaluateCondition,
  type RuleCondition,
  type RuleContext,
} from '@fluxa/shared';
import { SimulatedDeployProvider, SimulatedRepoProvider } from '@fluxa/providers';
import type { FluxaEnv } from './types';

const app = new Hono<{ Bindings: FluxaEnv }>();

const repoProvider = new SimulatedRepoProvider();
const deployProvider = new SimulatedDeployProvider();

// Structured JSON request logging middleware
app.use('*', async (c, next) => {
  const start = Date.now();
  await next();
  console.log(
    JSON.stringify({
      service: 'fluxa-api',
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
    }),
  );
});

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'fluxa-api',
    environment: c.env?.ENVIRONMENT ?? 'development',
    timestamp: new Date().toISOString(),
  });
});

// Service Catalog stubs (wire to Drizzle D1 once database is provisioned)
app.post('/api/systems', async (c) => {
  const body = await c.req.json();
  const parsed = createSystemSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }
  return c.json({ id: crypto.randomUUID(), ...parsed.data }, 201);
});

app.post('/api/services', async (c) => {
  const body = await c.req.json();
  const parsed = createServiceSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }
  return c.json({ id: crypto.randomUUID(), ...parsed.data }, 201);
});

app.get('/api/services/:slug/tags', async (c) => {
  const slug = c.req.param('slug');
  const tags = await repoProvider.listTags(`https://github.com/fluxa-demo/${slug}`);
  return c.json({ slug, provider: repoProvider.name, tags });
});

// Release & Rule DSL preview endpoint
app.post('/api/releases', async (c) => {
  const body = await c.req.json();
  const parsed = createReleaseSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload', issues: parsed.error.issues }, 400);
  }
  return c.json(
    {
      id: crypto.randomUUID(),
      releaseKey: `REL-${Math.floor(100 + Math.random() * 900)}`,
      statusKey: 'draft',
      ...parsed.data,
    },
    201,
  );
});

app.post('/api/rules/evaluate', async (c) => {
  const body = (await c.req.json()) as {
    condition: RuleCondition | null;
    context: RuleContext;
    requiredPermission?: string;
  };
  const allowedByRule = evaluateCondition(body.condition, body.context);
  const allowedByRbac = body.requiredPermission
    ? checkPermission(body.requiredPermission, {
        isSysAdmin: body.context.isSysAdmin,
        permissions: ['*'],
        isSystemMember: true,
      })
    : true;
  return c.json({ allowed: allowedByRule && allowedByRbac, allowedByRule, allowedByRbac });
});

// Simulated deploy dry-run endpoint demonstrating the provider contract
app.post('/api/deployments/simulate', async (c) => {
  const body = (await c.req.json()) as {
    serviceSlug: string;
    envKey: string;
    version: string;
  };
  const result = await deployProvider.deploy({
    deploymentId: crypto.randomUUID(),
    serviceSlug: body.serviceSlug,
    envKey: body.envKey,
    version: body.version,
    envVars: { LOG_LEVEL: 'info' },
  });
  return c.json(result);
});

export default app;
