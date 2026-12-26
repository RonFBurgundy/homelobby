import {
  CreateMediaRequestResponseSchema,
  MediaBackendInfoSchema,
  MediaRequestOptionsSchema,
  SeerrDiscoverResponseSchema,
  SeerrGenresResponseSchema,
  SeerrHomeResponseSchema,
  SeerrIssuesListResponseSchema,
  SeerrNetworkMediaResponseSchema,
  SeerrNetworksResponseSchema,
  SeerrStudioMediaResponseSchema,
  SeerrStudiosResponseSchema,
  RecommendationsResponseSchema,
  SeerrWatchlistResponseSchema,
  SeerrCollectionSchema,
  SeerrMediaDetailSchema,
  SeerrPersonDetailSchema,
  SeerrRequestRecordSchema,
  SeerrRequestsListResponseSchema,
  type CreateMediaRequest,
  type CreateMediaRequestResponse,
  type MediaBackendInfo,
  type MediaRequestOptions,
  type MediaRequestType,
  type RequestListScope,
  type SeerrDiscoverResponse,
  type SeerrGenresResponse,
  type SeerrHomeResponse,
  type SeerrIssuesListResponse,
  type SeerrNetworkMediaResponse,
  type SeerrNetworksResponse,
  type SeerrStudioMediaResponse,
  type SeerrStudiosResponse,
  type RecommendationsResponse,
  type SeerrWatchlistAdd,
  type SeerrWatchlistResponse,
  type SeerrCollection,
  type SeerrMediaDetail,
  type SeerrPersonDetail,
  type SeerrRequestRecord,
  type SeerrRequestsListResponse,
} from '@homelobby/shared';
import { mutationHeaders, requestJson, requestVoid } from './http';

export interface FetchSeerrHomeOptions {
  readonly fresh?: boolean;
}

export async function fetchMediaBackendInfo(
  fetchImpl: typeof fetch = fetch,
): Promise<MediaBackendInfo> {
  const data = await requestJson('/api/requests/media/backend', { method: 'GET' }, fetchImpl);
  return MediaBackendInfoSchema.parse(data);
}

export interface FetchMediaRequestOptionsParams {
  readonly mediaType: MediaRequestType;
  readonly tmdbId: number;
  readonly serverId?: number;
  readonly is4k?: boolean;
}

export async function fetchMediaRequestOptions(
  params: FetchMediaRequestOptionsParams,
  fetchImpl: typeof fetch = fetch,
): Promise<MediaRequestOptions> {
  const searchParams = new URLSearchParams({
    mediaType: params.mediaType,
    tmdbId: String(params.tmdbId),
  });
  if (params.serverId !== undefined) {
    searchParams.set('serverId', String(params.serverId));
  }
  if (params.is4k !== undefined) {
    searchParams.set('is4k', params.is4k ? 'true' : 'false');
  }
  const data = await requestJson(
    `/api/requests/media/request-options?${searchParams.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MediaRequestOptionsSchema.parse(data);
}

export async function fetchSeerrHome(
  options?: FetchSeerrHomeOptions | typeof fetch,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrHomeResponse> {
  const resolvedFetch = typeof options === 'function' ? options : fetchImpl;
  const fresh = typeof options === 'function' ? false : Boolean(options?.fresh);
  const init: RequestInit = fresh
    ? { method: 'GET', headers: { 'Cache-Control': 'no-cache' } }
    : { method: 'GET' };
  const data = await requestJson('/api/requests/media/home', init, resolvedFetch);
  return SeerrHomeResponseSchema.parse(data);
}

export async function fetchSeerrMediaDetail(
  mediaType: MediaRequestType,
  id: number,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrMediaDetail> {
  const data = await requestJson(
    `/api/requests/media/detail/${mediaType}/${id}`,
    { method: 'GET' },
    fetchImpl,
  );
  return SeerrMediaDetailSchema.parse(data);
}

export interface FetchSeerrRequestsParams {
  readonly filter?: string;
  readonly take?: number;
  readonly skip?: number;
  readonly scope?: RequestListScope;
}

export async function fetchSeerrRequests(
  params: FetchSeerrRequestsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrRequestsListResponse> {
  const searchParams = new URLSearchParams();
  if (params.filter && params.filter.trim().length > 0 && params.filter.trim() !== 'all') {
    searchParams.set('filter', params.filter.trim());
  }
  if (params.take !== undefined && params.take > 0) {
    searchParams.set('take', String(params.take));
  }
  if (params.skip !== undefined && params.skip > 0) {
    searchParams.set('skip', String(params.skip));
  }
  if (params.scope) {
    searchParams.set('scope', params.scope);
  }
  const qs = searchParams.toString();
  const url = qs.length > 0 ? `/api/requests/media/requests?${qs}` : '/api/requests/media/requests';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return SeerrRequestsListResponseSchema.parse(data);
}

export async function submitSeerrMediaRequest(
  input: CreateMediaRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CreateMediaRequestResponse> {
  const data = await requestJson(
    '/api/requests/media',
    {
      method: 'POST',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return CreateMediaRequestResponseSchema.parse(data);
}

export async function cancelSeerrRequest(
  requestId: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/media/requests/${requestId}`,
    {
      method: 'DELETE',
      headers: mutationHeaders(csrfToken, false),
    },
    fetchImpl,
  );
}

export async function updateSeerrRequestSeasons(
  requestId: number,
  seasons: readonly number[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrRequestRecord> {
  const data = await requestJson(
    `/api/requests/media/requests/${requestId}/seasons`,
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify({ seasons }),
    },
    fetchImpl,
  );
  return SeerrRequestRecordSchema.parse(data);
}

export async function fetchSeerrGenres(
  mediaType: MediaRequestType,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrGenresResponse> {
  const data = await requestJson(
    `/api/requests/media/genres/${mediaType}`,
    { method: 'GET' },
    fetchImpl,
  );
  return SeerrGenresResponseSchema.parse(data);
}

export async function fetchSeerrGenreDiscover(
  mediaType: MediaRequestType,
  genreId: number,
  page = 1,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrDiscoverResponse> {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const data = await requestJson(
    `/api/requests/media/genre/${mediaType}/${genreId}?page=${safePage}`,
    { method: 'GET' },
    fetchImpl,
  );
  return SeerrDiscoverResponseSchema.parse(data);
}

export async function fetchSeerrNetworks(
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrNetworksResponse> {
  const data = await requestJson('/api/requests/media/networks', { method: 'GET' }, fetchImpl);
  return SeerrNetworksResponseSchema.parse(data);
}

export async function fetchSeerrNetworkDiscover(
  networkId: number,
  page = 1,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrNetworkMediaResponse> {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const data = await requestJson(
    `/api/requests/media/network/${networkId}?page=${safePage}`,
    { method: 'GET' },
    fetchImpl,
  );
  return SeerrNetworkMediaResponseSchema.parse(data);
}

export async function fetchSeerrStudios(
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrStudiosResponse> {
  const data = await requestJson('/api/requests/media/studios', { method: 'GET' }, fetchImpl);
  return SeerrStudiosResponseSchema.parse(data);
}

export async function fetchSeerrStudioDiscover(
  studioId: number,
  page = 1,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrStudioMediaResponse> {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const data = await requestJson(
    `/api/requests/media/studio/${studioId}?page=${safePage}`,
    { method: 'GET' },
    fetchImpl,
  );
  return SeerrStudioMediaResponseSchema.parse(data);
}

export async function fetchSeerrMyIssues(
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrIssuesListResponse> {
  const data = await requestJson('/api/requests/media/issues', { method: 'GET' }, fetchImpl);
  return SeerrIssuesListResponseSchema.parse(data);
}

export async function fetchSeerrWatchlist(
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrWatchlistResponse> {
  const data = await requestJson('/api/requests/media/watchlist', { method: 'GET' }, fetchImpl);
  return SeerrWatchlistResponseSchema.parse(data);
}

export async function fetchRecommendations(
  fetchImpl: typeof fetch = fetch,
): Promise<RecommendationsResponse> {
  const data = await requestJson('/api/discover/recommendations', { method: 'GET' }, fetchImpl);
  return RecommendationsResponseSchema.parse(data);
}

export async function fetchSeerrPerson(
  id: number,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrPersonDetail> {
  const data = await requestJson(
    `/api/requests/media/person/${id}`,
    { method: 'GET' },
    fetchImpl,
  );
  return SeerrPersonDetailSchema.parse(data);
}

export async function fetchSeerrCollection(
  id: number,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrCollection> {
  const data = await requestJson(
    `/api/requests/media/collection/${id}`,
    { method: 'GET' },
    fetchImpl,
  );
  return SeerrCollectionSchema.parse(data);
}

/** Adds a title to the viewer's watchlist on the active media backend (needs `capabilities.watchlist`). */
export async function addToSeerrWatchlist(
  input: SeerrWatchlistAdd,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/requests/media/watchlist',
    {
      method: 'POST',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
}

/** Removes a title (by TMDB id) from the viewer's watchlist on the active media backend. */
export async function removeFromSeerrWatchlist(
  tmdbId: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/media/watchlist/${tmdbId}`,
    {
      method: 'DELETE',
      headers: mutationHeaders(csrfToken, false),
    },
    fetchImpl,
  );
}
