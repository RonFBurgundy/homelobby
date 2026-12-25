import { z } from 'zod';

/** Built-in feature ids; integrations may contribute any other valid id. */
export const FEATURE_IDS = {
  moviesTv: 'movies_tv',
  music: 'music',
  books: 'books',
  audiobooks: 'audiobooks',
  podcasts: 'podcasts',
  comics: 'comics',
  musicLibrary: 'music_library',
  stats: 'stats',
  ereaderDelivery: 'ereader_delivery',
  status: 'status',
  upgrades: 'upgrades',
  issues: 'issues',
} as const;

const FeatureIdSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);

/** `available` means the feature is configured AND an admin has not switched it off. */
export const FeatureItemSchema = z.object({
  id: FeatureIdSchema,
  available: z.boolean(),
});
export type FeatureItem = z.infer<typeof FeatureItemSchema>;

export const FeaturesResponseSchema = z.object({
  features: z.array(FeatureItemSchema),
});
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>;

export const AdminFeatureItemSchema = z.object({
  id: FeatureIdSchema,
  label: z.string().min(1).max(80),
  description: z.string().max(300),
  configured: z.boolean(),
  enabled: z.boolean(),
});
export type AdminFeatureItem = z.infer<typeof AdminFeatureItemSchema>;

export const AdminFeaturesResponseSchema = z.object({
  features: z.array(AdminFeatureItemSchema),
});
export type AdminFeaturesResponse = z.infer<typeof AdminFeaturesResponseSchema>;

export const UpdateFeatureRequestSchema = z.object({ enabled: z.boolean() }).strict();
export type UpdateFeatureRequest = z.infer<typeof UpdateFeatureRequestSchema>;

export const FeatureAccessUserSchema = z.object({
  /** Provider-qualified identity key `"<provider>:<externalId>"`. */
  subject: z.string().min(1),
  provider: z.string().min(1),
  username: z.string().min(1),
  email: z.string().nullable(),
  thumb: z.string().nullable(),
  role: z.enum(['admin', 'user']).nullable(),
  signedIn: z.boolean(),
  deniedFeatureIds: z.array(FeatureIdSchema),
});
export type FeatureAccessUser = z.infer<typeof FeatureAccessUserSchema>;

export const FeatureAccessListResponseSchema = z.object({
  users: z.array(FeatureAccessUserSchema),
});
export type FeatureAccessListResponse = z.infer<typeof FeatureAccessListResponseSchema>;

export const SetFeatureAccessRequestSchema = z
  .object({ deniedFeatureIds: z.array(FeatureIdSchema) })
  .strict();
export type SetFeatureAccessRequest = z.infer<typeof SetFeatureAccessRequestSchema>;

export const BulkFeatureAccessRequestSchema = z
  .object({
    subjects: z.array(z.string().trim().min(1).max(200)).min(1).max(500),
    featureId: z.string().min(1).max(80),
    denied: z.boolean(),
  })
  .strict();
export type BulkFeatureAccessRequest = z.infer<typeof BulkFeatureAccessRequestSchema>;

export const BulkFeatureAccessResponseSchema = FeatureAccessListResponseSchema.extend({
  skipped: z.array(z.string()),
});
export type BulkFeatureAccessResponse = z.infer<typeof BulkFeatureAccessResponseSchema>;
