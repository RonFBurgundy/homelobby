import type { PodcastEpisode, PodcastSummary, RecentPodcastEpisode } from '@homelobby/shared';
import type {
  AbsPodcastEpisode,
  AbsPodcastSummary,
  AudiobookshelfClient,
} from '../../providers/audiobookshelf.js';
import type { PodcastDetailPage, PodcastSource } from './types.js';

export const AUDIOBOOKSHELF_PODCAST_SOURCE_ID = 'audiobookshelf';

function routeBase(sourceId: string, podcastId: string): string {
  return `/api/podcasts/${sourceId}/${encodeURIComponent(podcastId)}`;
}

function toSummary(sourceId: string, podcast: AbsPodcastSummary): PodcastSummary {
  return {
    sourceId,
    id: podcast.id,
    title: podcast.title,
    author: podcast.author,
    description: podcast.description,
    episodeCount: podcast.episodeCount,
    ...(podcast.genres && podcast.genres.length > 0 ? { genres: podcast.genres } : {}),
    coverUrl: `${routeBase(sourceId, podcast.id)}/cover`,
  };
}

function toEpisode(sourceId: string, podcastId: string, episode: AbsPodcastEpisode): PodcastEpisode {
  const downloadParams = new URLSearchParams({ title: episode.title });
  return {
    id: episode.id,
    title: episode.title,
    description: episode.description,
    publishedAt: episode.publishedAt,
    durationSeconds: episode.durationSeconds,
    sizeBytes: episode.sizeBytes,
    season: episode.season,
    episode: episode.episode,
    downloadUrl: `${routeBase(sourceId, podcastId)}/episodes/${encodeURIComponent(episode.id)}/download?${downloadParams.toString()}`,
  };
}

/** Audiobookshelf as the first podcast source; every call goes through the existing client. */
export function createAudiobookshelfPodcastSource(client: AudiobookshelfClient): PodcastSource {
  const sourceId = AUDIOBOOKSHELF_PODCAST_SOURCE_ID;
  return {
    sourceId,
    isAvailable: () => client.hasPodcastLibrary?.() === true,
    async list({ q, page, limit }) {
      if (!client.listPodcasts) return { items: [], hasMore: false };
      const result = await client.listPodcasts({ q, page, limit });
      return { items: result.items.map((p) => toSummary(sourceId, p)), hasMore: result.hasMore };
    },
    async recentEpisodes(limit): Promise<RecentPodcastEpisode[]> {
      if (!client.listRecentPodcastEpisodes) return [];
      const rows = await client.listRecentPodcastEpisodes(limit);
      return rows.map((row) => ({
        ...toEpisode(sourceId, row.podcastId, row.episode),
        sourceId,
        podcastId: row.podcastId,
        podcastTitle: row.podcastTitle,
        genres: row.genres,
        coverUrl: `${routeBase(sourceId, row.podcastId)}/cover`,
      }));
    },
    async get(podcastId, window): Promise<PodcastDetailPage | null> {
      if (!client.fetchPodcast) return null;
      const detail = await client.fetchPodcast(podcastId);
      if (!detail) return null;
      const slice = detail.episodes.slice(window.offset, window.offset + window.limit);
      return {
        podcast: toSummary(sourceId, detail.podcast),
        episodes: slice.map((e) => toEpisode(sourceId, podcastId, e)),
        totalEpisodes: detail.episodes.length,
        hasMore: window.offset + slice.length < detail.episodes.length,
      };
    },
    async fetchCover(podcastId) {
      return client.fetchCover(podcastId);
    },
    async fetchEpisodeDownload(podcastId, episodeId, options) {
      if (!client.fetchPodcastEpisodeDownload) return null;
      return client.fetchPodcastEpisodeDownload(podcastId, episodeId, { signal: options.signal });
    },
  };
}
