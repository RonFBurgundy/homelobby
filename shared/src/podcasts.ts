import { z } from 'zod';

/** Registry-safe source id; also a literal URL path segment. */
export const PodcastSourceIdSchema = z.string().min(1).max(40).regex(/^[a-z][a-z0-9-]*$/);
/** Upstream podcast/episode ids are opaque to HomeLobby; the charset is what keeps them path-safe. */
export const PodcastExternalIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

export const PodcastSummarySchema = z.object({
  sourceId: PodcastSourceIdSchema,
  id: PodcastExternalIdSchema,
  title: z.string().min(1),
  author: z.string().nullable(),
  description: z.string().nullable(),
  episodeCount: z.number().int().nonnegative(),
  genres: z.array(z.string()).optional(),
  /** HomeLobby cover route; never an upstream URL. */
  coverUrl: z.string().nullable(),
});
export type PodcastSummary = z.infer<typeof PodcastSummarySchema>;

export const PodcastEpisodeSchema = z.object({
  id: PodcastExternalIdSchema,
  title: z.string().min(1),
  /** Plain text: markup is stripped server-side. */
  description: z.string().nullable(),
  publishedAt: z.string().nullable(),
  durationSeconds: z.number().nonnegative().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  season: z.string().nullable(),
  episode: z.string().nullable(),
  /** HomeLobby download route; never an upstream URL. */
  downloadUrl: z.string(),
});
export type PodcastEpisode = z.infer<typeof PodcastEpisodeSchema>;

export const PodcastsResponseSchema = z.object({
  /** True when at least one podcast source is registered and available. */
  configured: z.boolean(),
  items: z.array(PodcastSummarySchema),
  hasMore: z.boolean(),
});
export type PodcastsResponse = z.infer<typeof PodcastsResponseSchema>;

export const PodcastDetailResponseSchema = z.object({
  podcast: PodcastSummarySchema,
  /** Newest first. */
  episodes: z.array(PodcastEpisodeSchema),
  totalEpisodes: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
export type PodcastDetailResponse = z.infer<typeof PodcastDetailResponseSchema>;

export const RecentPodcastEpisodeSchema = PodcastEpisodeSchema.extend({
  sourceId: PodcastSourceIdSchema,
  podcastId: PodcastExternalIdSchema,
  podcastTitle: z.string().nullable(),
  /** The parent podcast's genres; empty when the source reports none. */
  genres: z.array(z.string()).default([]),
  /** HomeLobby podcast cover route; never an upstream URL. */
  coverUrl: z.string().nullable(),
});
export type RecentPodcastEpisode = z.infer<typeof RecentPodcastEpisodeSchema>;

export const RecentPodcastEpisodesResponseSchema = z.object({
  /** True when at least one podcast source is registered and available. */
  configured: z.boolean(),
  items: z.array(RecentPodcastEpisodeSchema),
});
export type RecentPodcastEpisodesResponse = z.infer<typeof RecentPodcastEpisodesResponseSchema>;
