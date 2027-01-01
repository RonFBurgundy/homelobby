import { z } from 'zod';
import { OnboardingActionSchema } from './onboardingAction.js';

const SERVICE_SLUG_REGEX = /^[a-z][a-z0-9_-]{0,39}$/;

function splitCommaList(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    const parts = value
      .flatMap((entry) => (typeof entry === 'string' ? entry.split(',') : [entry]))
      .map((entry) => (typeof entry === 'string' ? entry.trim() : entry))
      .filter((entry) => entry !== '');
    return parts.length > 0 ? parts : undefined;
  }
  if (typeof value === 'string') {
    const parts = value
      .split(',')
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0);
    return parts.length > 0 ? parts : undefined;
  }
  return value;
}

export const ActivityKindSchema = z.enum([
  'watched',
  'requested',
  'downloaded',
  'bookmarked',
  'watchlisted',
  'saved',
]);
export type ActivityKind = z.infer<typeof ActivityKindSchema>;

export const ActivityUserSchema = z.object({
  id: z.number().int().positive(),
  username: z.string(),
  thumb: z.string().nullable(),
});
export type ActivityUser = z.infer<typeof ActivityUserSchema>;

export const ActivityItemSchema = z.object({
  id: z.string().min(1),
  kind: ActivityKindSchema,
  sourceId: z.string().min(1),
  serviceSlug: z.string().min(1),
  user: ActivityUserSchema,
  title: z.string().min(1),
  subtitle: z.string().nullable(),
  mediaType: z.string().nullable(),
  detail: z.string().nullable(),
  occurredAt: z.string(),
});
export type ActivityItem = z.infer<typeof ActivityItemSchema>;

export const ActivitySourceStatusSchema = z.object({
  id: z.string(),
  ok: z.boolean(),
});
export type ActivitySourceStatus = z.infer<typeof ActivitySourceStatusSchema>;

export const ActivitySummarySchema = z.object({
  total: z.number().int().nonnegative(),
  byKind: z.array(
    z.object({
      kind: ActivityKindSchema,
      count: z.number().int(),
    }),
  ),
  byService: z.array(
    z.object({
      serviceSlug: z.string(),
      count: z.number().int(),
    }),
  ),
  byUser: z.array(
    z.object({
      user: ActivityUserSchema,
      count: z.number().int(),
    }),
  ),
});
export type ActivitySummary = z.infer<typeof ActivitySummarySchema>;

export const ActivityFeedResponseSchema = z.object({
  scope: z.enum(['user', 'server']),
  items: z.array(ActivityItemSchema),
  summary: ActivitySummarySchema,
  sources: z.array(ActivitySourceStatusSchema),
});
export type ActivityFeedResponse = z.infer<typeof ActivityFeedResponseSchema>;

export const ActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
  kinds: z.preprocess(splitCommaList, z.array(ActivityKindSchema).optional()),
  services: z.preprocess(
    splitCommaList,
    z.array(z.string().regex(SERVICE_SLUG_REGEX)).optional(),
  ),
  userId: z.coerce.number().int().positive().optional(),
});
export type ActivityQuery = z.infer<typeof ActivityQuerySchema>;

export const AdminActivityUserSchema = z.object({
  id: z.number().int().positive(),
  username: z.string(),
  thumb: z.string().nullable(),
  role: z.enum(['admin', 'user']),
  lastLoginAt: z.string().nullable(),
});
export type AdminActivityUser = z.infer<typeof AdminActivityUserSchema>;

export const AdminActivityUsersResponseSchema = z.object({
  users: z.array(AdminActivityUserSchema),
});
export type AdminActivityUsersResponse = z.infer<typeof AdminActivityUsersResponseSchema>;

export const SetupStateSchema = z.enum(['done', 'dismissed', 'todo']);
export type SetupState = z.infer<typeof SetupStateSchema>;

/** What completes a setup item: an onboarding action, or a named in-app page (`account:ereaders`). */
export const SetupActionSchema = z.discriminatedUnion('type', [
  ...OnboardingActionSchema.options,
  z.object({
    type: z.literal('page'),
    target: z.string().min(1).max(120).regex(/^[a-z0-9-]+(:[a-z0-9-]+)?$/),
  }),
]);
export type SetupAction = z.infer<typeof SetupActionSchema>;

export const SetupItemSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string(),
  serviceSlug: z.string(),
  label: z.string().min(1),
  state: SetupStateSchema,
  detail: z.string().nullable(),
  at: z.string().nullable(),
  action: SetupActionSchema.nullable(),
});
export type SetupItem = z.infer<typeof SetupItemSchema>;

export const UserSetupResponseSchema = z.object({
  items: z.array(SetupItemSchema),
  sources: z.array(ActivitySourceStatusSchema),
});
export type UserSetupResponse = z.infer<typeof UserSetupResponseSchema>;

export const SetupOverviewRowSchema = z.object({
  user: ActivityUserSchema,
  done: z.number().int(),
  dismissed: z.number().int(),
  todo: z.number().int(),
  linkedServices: z.array(z.string()),
});
export type SetupOverviewRow = z.infer<typeof SetupOverviewRowSchema>;

export const SetupOverviewResponseSchema = z.object({
  users: z.array(SetupOverviewRowSchema),
});
export type SetupOverviewResponse = z.infer<typeof SetupOverviewResponseSchema>;
