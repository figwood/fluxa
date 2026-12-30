import { z } from 'zod';

export const environmentKeySchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[a-z0-9-]+$/, 'Environment key must be lowercase alphanumeric with hyphens');

export const createSystemSchema = z.object({
  code: z
    .string()
    .min(2)
    .max(32)
    .regex(/^[a-z0-9-]+$/, 'System code must be lowercase alphanumeric with hyphens'),
  name: z.string().min(1).max(100),
  description: z.string().max(500).default(''),
  ownerEmail: z.string().email(),
});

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
});

export const createReleaseSchema = z.object({
  systemId: z.string().min(1),
  workflowId: z.string().min(1),
  envKey: environmentKeySchema,
  title: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  services: z
    .array(
      z.object({
        serviceId: z.string().min(1),
        targetVersion: z.string().min(1).max(128),
      }),
    )
    .min(1),
});

export type CreateSystemInput = z.infer<typeof createSystemSchema>;
export type CreateServiceInput = z.infer<typeof createServiceSchema>;
export type CreateReleaseInput = z.infer<typeof createReleaseSchema>;
