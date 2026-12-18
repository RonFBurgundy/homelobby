import { z } from 'zod';

import { ServiceIconSchema } from './serviceIcon.js';

export const MAX_QUOTA_LIMIT = 10000;
export const MAX_QUOTA_DAYS = 365;

const SlugSchema = z.string().max(40).regex(/^[a-z0-9_]+$/);

/** `limit` is the value in force, `fallback` the env value. null = unlimited, 0 = disabled. */
export const AdminQuotaKindSchema = z.object({
  kind: z.string(),
  label: z.string(),
  limit: z.number().int().min(0).nullable(),
  fallback: z.number().int().min(0).nullable(),
  overridden: z.boolean(),
});
export type AdminQuotaKind = z.infer<typeof AdminQuotaKindSchema>;

export const AdminQuotaIntegrationSchema = z.object({
  integration: z.string(),
  label: z.string(),
  icon: ServiceIconSchema.optional(),
  days: z.number().int(),
  fallbackDays: z.number().int(),
  daysOverridden: z.boolean(),
  kinds: z.array(AdminQuotaKindSchema),
});
export type AdminQuotaIntegration = z.infer<typeof AdminQuotaIntegrationSchema>;

export const AdminQuotasResponseSchema = z.object({
  integrations: z.array(AdminQuotaIntegrationSchema),
});
export type AdminQuotasResponse = z.infer<typeof AdminQuotasResponseSchema>;

const EnvSourceSchema = z.object({ source: z.literal('env') }).strict();

const DaysUpdateSchema = z.discriminatedUnion('source', [
  EnvSourceSchema,
  z
    .object({
      source: z.literal('custom'),
      value: z.number().int().min(1).max(MAX_QUOTA_DAYS),
    })
    .strict(),
]);

const LimitUpdateSchema = z.discriminatedUnion('source', [
  EnvSourceSchema,
  z
    .object({
      source: z.literal('custom'),
      value: z.number().int().min(0).max(MAX_QUOTA_LIMIT).nullable(),
    })
    .strict(),
]);

export const UpdateQuotaRequestSchema = z
  .object({
    days: DaysUpdateSchema.optional(),
    limits: z.record(SlugSchema, LimitUpdateSchema).optional(),
  })
  .strict()
  .refine((body) => body.days !== undefined || body.limits !== undefined, {
    message: 'Provide days or limits',
  });
export type UpdateQuotaRequest = z.infer<typeof UpdateQuotaRequestSchema>;
