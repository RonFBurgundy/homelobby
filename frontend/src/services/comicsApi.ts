import {
  ComicSeriesDetailResponseSchema,
  ComicsResponseSchema,
  RecentComicsResponseSchema,
  type ComicSeriesDetailResponse,
  type ComicsResponse,
  type RecentComicsResponse,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

export interface FetchComicsParams {
  readonly q?: string;
  /** Zero-based page index. */
  readonly page?: number;
  readonly limit?: number;
  /** `<sourceId>:<libraryId>` of the one library to browse; omit for every library. */
  readonly library?: string;
}

export async function fetchComics(
  params: FetchComicsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<ComicsResponse> {
  const search = new URLSearchParams();
  if (params.q && params.q.trim().length > 0) search.set('q', params.q.trim());
  if (params.page && params.page > 0) search.set('page', String(params.page));
  if (params.limit && params.limit > 0) search.set('limit', String(params.limit));
  if (params.library) search.set('library', params.library);
  const qs = search.toString();
  const data = await requestJson(qs ? `/api/comics?${qs}` : '/api/comics', { method: 'GET' }, fetchImpl);
  return ComicsResponseSchema.parse(data);
}

export interface FetchComicSeriesParams {
  readonly offset?: number;
  readonly limit?: number;
}

export async function fetchComicSeries(
  sourceId: string,
  seriesId: string,
  params: FetchComicSeriesParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<ComicSeriesDetailResponse> {
  const search = new URLSearchParams();
  if (params.offset && params.offset > 0) search.set('offset', String(params.offset));
  if (params.limit && params.limit > 0) search.set('limit', String(params.limit));
  const qs = search.toString();
  const base = `/api/comics/${encodeURIComponent(sourceId)}/${encodeURIComponent(seriesId)}`;
  const data = await requestJson(qs ? `${base}?${qs}` : base, { method: 'GET' }, fetchImpl);
  return ComicSeriesDetailResponseSchema.parse(data);
}

export async function fetchRecentComics(
  limit?: number,
  fetchImpl: typeof fetch = fetch,
): Promise<RecentComicsResponse> {
  const search = new URLSearchParams();
  if (limit && limit > 0) search.set('limit', String(limit));
  const qs = search.toString();
  const data = await requestJson(
    qs ? `/api/comics/recent?${qs}` : '/api/comics/recent',
    { method: 'GET' },
    fetchImpl,
  );
  return RecentComicsResponseSchema.parse(data);
}
