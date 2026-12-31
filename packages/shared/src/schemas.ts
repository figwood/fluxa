import { z } from 'zod';

export const environmentKeySchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[a-z0-9-]+$/, 'Environment key must be lowercase alphanumeric with hyphens');

// ---------------------------------------------------------------------------
// Auth & RBAC Schemas
// ---------------------------------------------------------------------------

export const registerSchema = z.object({
  email: z.string().email(),
  displayName: z.string().min(1).max(80),
  password: z.string().min(6).max(128),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
});

export const createRoleSchema = z.object({
  scope: z.enum(['global', 'system']),
  name: z.string().min(1).max(64),
  description: z.string().max(300).default(''),
  permissions: z.array(z.string().min(1).max(64)).default([]),
});

export const updateRoleSchema = createRoleSchema.partial();

// ---------------------------------------------------------------------------
// Service Catalog Schemas
// ---------------------------------------------------------------------------

export const createEnvironmentSchema = z.object({
  key: environmentKeySchema,
  name: z.string().min(1).max(64),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  requiresApproval: z.boolean().default(false),
  runtimeType: z.enum(['k8s', 'vm']).default('k8s'),
  runtimeConfigJson: z.string().max(4000).default('{}'),
});

export const updateEnvironmentSchema = createEnvironmentSchema.omit({ key: true }).partial();

export const createSystemSchema = z.object({
  code: z
    .string()
    .min(2)
    .max(32)
    .regex(/^[a-z0-9-]+$/, 'System code must be lowercase alphanumeric with hyphens'),
  name: z.string().min(1).max(100),
  description: z.string().max(500).default(''),
  ownerEmail: z.string().email(),
  envKeys: z.array(environmentKeySchema).default([]),
  notifyGroupId: z.string().max(128).default(''),
});

export const updateSystemSchema = createSystemSchema.partial();

export const addSystemMemberSchema = z.object({
  userEmail: z.string().email(),
  roleId: z.string().min(1),
});

export const NOTIFY_CHANNEL_TYPES = [
  'slack',
  'lark',
  'dingtalk',
  'wecom',
  'teams',
  'discord',
  'telegram',
  'webhook',
  'email',
  'pagerduty',
] as const;

export const notifyChannelTypeSchema = z.enum(NOTIFY_CHANNEL_TYPES);

export const createNotifyGroupSchema = z.object({
  name: z.string().min(1).max(100),
  type: notifyChannelTypeSchema,
  target: z.string().min(1).max(500),
  description: z.string().max(500).default(''),
  enabled: z.boolean().default(true),
});

export const updateNotifyGroupSchema = createNotifyGroupSchema.partial();

export const createServiceSchema = z.object({
  systemId: z.string().min(1),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Service slug must be lowercase alphanumeric with hyphens'),
  name: z.string().min(1).max(100),
  repoProvider: z.enum(['simulated', 'github', 'gitlab']).default('simulated'),
  repoRef: z.string().max(255).default(''),
  deployProvider: z.enum(['simulated', 'webhook', 'github-actions']).default('simulated'),
  deployConfigJson: z.string().max(4000).default('{}'),
});

export const updateServiceSchema = createServiceSchema.omit({ systemId: true }).partial();

// ---------------------------------------------------------------------------
// Config & Secret Governance Schemas
// ---------------------------------------------------------------------------

export const upsertEnvVarSchema = z.object({
  scope: z.enum(['system', 'service']),
  scopeId: z.string().min(1),
  envKey: environmentKeySchema,
  key: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Z0-9_]+$/, 'Env var key must be uppercase letters, digits, or underscores'),
  value: z.string().max(8192),
  isSecret: z.boolean().default(false),
});

// ---------------------------------------------------------------------------
// Workflow & Rule DSL Schemas
// ---------------------------------------------------------------------------

export const ruleConditionSchema: z.ZodType<Record<string, unknown>> = z.record(z.unknown());

export const ruleActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('assign'), target: z.string().min(1) }),
  z.object({
    type: z.literal('notify'),
    channel: z.string().min(1),
    template: z.string().min(1),
    recipients: z.array(z.string().min(1)),
  }),
  z.object({ type: z.literal('transit'), transitionKey: z.string().min(1) }),
  z.object({ type: z.literal('deploy'), env: z.string().optional() }),
  z.object({ type: z.literal('rollback'), env: z.string().optional() }),
]);

export const createWorkflowSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).default(''),
  startStatusKey: z.string().min(1).max(64),
});

export const createWorkflowStatusSchema = z.object({
  statusKey: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/),
  name: z.string().min(1).max(64),
  category: z.enum(['draft', 'approval', 'deploying', 'done', 'failed', 'in_progress']).default('in_progress'),
  onEnterActions: z.array(ruleActionSchema).default([]),
  posX: z.number().int().default(0),
  posY: z.number().int().default(0),
});

export const createWorkflowTransitionSchema = z.object({
  transitionKey: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/),
  name: z.string().min(1).max(64),
  fromStatusKey: z.string().min(1).max(200),
  toStatusKey: z.string().min(1).max(64),
  requiredPermission: z.string().min(1).max(64).default('*'),
  guardRule: z.unknown().nullable().optional(),
  actions: z.array(ruleActionSchema).default([]),
  displayOrder: z.number().int().default(0),
});

// ---------------------------------------------------------------------------
// Release & Deployment Schemas
// ---------------------------------------------------------------------------

export const envChangeSchema = z.object({
  envKey: z.enum(['staging', 'prod']),
  scope: z.enum(['system', 'service']),
  op: z.enum(['create', 'update', 'delete']),
  key: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Z][A-Z0-9_]*$/),
  value: z.string().max(4096).default(''),
  isSecret: z.boolean().default(false),
});

export const createReleaseSchema = z.object({
  systemId: z.string().min(1),
  workflowId: z.string().min(1),
  envKey: environmentKeySchema,
  title: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  ccTo: z.string().max(500).default(''),
  services: z
    .array(
      z.object({
        serviceId: z.string().min(1),
        targetVersion: z.string().min(1).max(128),
      }),
    )
    .min(1),
  envChanges: z.array(envChangeSchema).default([]),
});

export const updateReleaseSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  ccTo: z.string().max(500).optional(),
  envChanges: z.array(envChangeSchema).optional(),
});

export const transitionReleaseSchema = z.object({
  transitionKey: z.string().min(1).max(64),
  comment: z.string().max(500).optional(),
});

// ---------------------------------------------------------------------------
// Pluggable Integrations Schemas
// ---------------------------------------------------------------------------

export const createIntegrationSchema = z.object({
  kind: z.enum(['repo', 'deploy', 'notifier']),
  provider: z.enum(['simulated', 'github', 'gitlab', 'webhook', 'feishu', 'slack']),
  name: z.string().min(1).max(100),
  config: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(true),
});

export const updateIntegrationSchema = createIntegrationSchema.partial();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type CreateEnvironmentInput = z.infer<typeof createEnvironmentSchema>;
export type CreateSystemInput = z.infer<typeof createSystemSchema>;
export type CreateServiceInput = z.infer<typeof createServiceSchema>;
export type UpsertEnvVarInput = z.infer<typeof upsertEnvVarSchema>;
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type CreateWorkflowStatusInput = z.infer<typeof createWorkflowStatusSchema>;
export type CreateWorkflowTransitionInput = z.infer<typeof createWorkflowTransitionSchema>;
export type EnvChangeInput = z.infer<typeof envChangeSchema>;
export type CreateReleaseInput = z.infer<typeof createReleaseSchema>;
export type TransitionReleaseInput = z.infer<typeof transitionReleaseSchema>;
export const updateReleaseCalendarSchema = z
  .object({
    timezone: z.string().min(1).max(64),
    allowedWeekdays: z.array(z.number().int().min(0).max(6)),
    startTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'startTime must be HH:mm'),
    endTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'endTime must be HH:mm'),
  })
  .refine((val) => val.startTime < val.endTime, {
    message: 'startTime must be earlier than endTime',
    path: ['endTime'],
  });

export const setReleaseCalendarOverrideSchema = z.object({
  status: z.enum(['allow', 'block', 'default']),
});

export type UpdateReleaseCalendarInput = z.infer<typeof updateReleaseCalendarSchema>;
export type SetReleaseCalendarOverrideInput = z.infer<typeof setReleaseCalendarOverrideSchema>;
export type CreateIntegrationInput = z.infer<typeof createIntegrationSchema>;
