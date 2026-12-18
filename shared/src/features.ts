import { z } from 'zod';

/** Built-in feature ids; integrations may contribute any other valid id. */
export const FEATURE_IDS = {
  moviesTv: 'movies_tv',
  music: 'music',
  books: 'books',
  audiobooks: 'audiobooks',
  stats: 'stats',
  ereaderDelivery: 'ereader_delivery',
} as const;

export const FeatureItemSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9_-]*$/),
  available: z.boolean(),
});
export type FeatureItem = z.infer<typeof FeatureItemSchema>;

export const FeaturesResponseSchema = z.object({
  features: z.array(FeatureItemSchema),
});
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>;
