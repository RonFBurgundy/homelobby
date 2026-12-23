import {
  PodcastDetailResponseSchema,
  PodcastsResponseSchema,
  RecentPodcastEpisodesResponseSchema,
  type PodcastDetailResponse,
  type PodcastsResponse,
  type RecentPodcastEpisodesResponse,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

export interface FetchPodcastsParams {
  readonly q?: string;
  /** Zero-based page index. */
  readonly page?: number;
  readonly limit?: number;
}

export async function fetchPodcasts(
  params: FetchPodcastsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<PodcastsResponse> {
  const search = new URLSearchParams();
  if (params.q && params.q.trim().length > 0) search.set('q', params.q.trim());
  if (params.page && params.page > 0) search.set('page', String(params.page));
  if (params.limit && params.limit > 0) search.set('limit', String(params.limit));
  const qs = search.toString();
  const data = await requestJson(qs ? `/api/podcasts?${qs}` : '/api/podcasts', { method: 'GET' }, fetchImpl);
  return PodcastsResponseSchema.parse(data);
}

export interface FetchPodcastDetailParams {
  readonly offset?: number;
  readonly limit?: number;
}

export async function fetchPodcastDetail(
  sourceId: string,
  podcastId: string,
  params: FetchPodcastDetailParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<PodcastDetailResponse> {
  const search = new URLSearchParams();
  if (params.offset && params.offset > 0) search.set('offset', String(params.offset));
  if (params.limit && params.limit > 0) search.set('limit', String(params.limit));
  const qs = search.toString();
  const base = `/api/podcasts/${encodeURIComponent(sourceId)}/${encodeURIComponent(podcastId)}`;
  const data = await requestJson(qs ? `${base}?${qs}` : base, { method: 'GET' }, fetchImpl);
  return PodcastDetailResponseSchema.parse(data);
}

export async function fetchRecentPodcastEpisodes(
  limit?: number,
  fetchImpl: typeof fetch = fetch,
): Promise<RecentPodcastEpisodesResponse> {
  const search = new URLSearchParams();
  if (limit && limit > 0) search.set('limit', String(limit));
  const qs = search.toString();
  const data = await requestJson(
    qs ? `/api/podcasts/recent-episodes?${qs}` : '/api/podcasts/recent-episodes',
    { method: 'GET' },
    fetchImpl,
  );
  return RecentPodcastEpisodesResponseSchema.parse(data);
}
