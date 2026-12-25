import type { PodcastEpisode, PodcastSummary, RecentPodcastEpisode } from '@homelobby/shared';

export interface PodcastCover {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly etag?: string;
  readonly lastModified?: string;
}

export interface PodcastEpisodeDownload {
  readonly response: Response;
  readonly filename: string;
  readonly body: ReadableStream<Uint8Array> | null;
}

export interface PodcastListPage {
  readonly items: PodcastSummary[];
  readonly hasMore: boolean;
}

export interface PodcastDetailPage {
  readonly podcast: PodcastSummary;
  /** The requested window of episodes, newest first. */
  readonly episodes: PodcastEpisode[];
  readonly totalEpisodes: number;
  readonly hasMore: boolean;
}

/**
 * One podcast backend. Sources return HomeLobby-shaped DTOs (route URLs, plain-text descriptions,
 * no upstream URLs, tokens or file paths); the routes render whatever is registered.
 */
export interface PodcastSource {
  /** Lowercase slug; also the literal path segment in `/api/podcasts/<sourceId>/...`. */
  readonly sourceId: string;
  /** True when the integration is set up and has something to browse (e.g. a podcast library exists). */
  isAvailable(): boolean;
  list(params: { readonly q: string; readonly page: number; readonly limit: number }): Promise<PodcastListPage>;
  recentEpisodes(limit: number): Promise<RecentPodcastEpisode[]>;
  get(
    podcastId: string,
    window: { readonly offset: number; readonly limit: number },
  ): Promise<PodcastDetailPage | null>;
  fetchCover(podcastId: string): Promise<PodcastCover | null>;
  fetchEpisodeDownload(
    podcastId: string,
    episodeId: string,
    options: { readonly signal: AbortSignal },
  ): Promise<PodcastEpisodeDownload | null>;
}

export interface PodcastSourceRegistry {
  register(source: PodcastSource): void;
  get(sourceId: string): PodcastSource | undefined;
  list(): PodcastSource[];
  /** Whether any registered source is available right now (drives the `podcasts` feature). */
  anyAvailable(): boolean;
}
