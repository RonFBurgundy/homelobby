import { z } from 'zod';

/** One fun, per-user stat for the Discover footer. Values are pre-formatted display strings. */
export const UserStatSchema = z.object({
  /** Unique within the response: the stats service namespaces a provider's id as `<providerId>:<id>`. */
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(120),
  hint: z.string().max(200).optional(),
  /** Slug of the integration (or `homelobby`) the stat comes from, for the UI's status light. */
  serviceSlug: z.string().min(1).max(40),
});
export type UserStat = z.infer<typeof UserStatSchema>;

export const UserStatsFooterResponseSchema = z.object({
  stats: z.array(UserStatSchema),
});
export type UserStatsFooterResponse = z.infer<typeof UserStatsFooterResponseSchema>;
