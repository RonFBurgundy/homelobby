import {
  CreateMediaRequestResponseSchema,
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
  type MediaRequestType,
  type SeerrDiscoverResponse,
  type SeerrGenresResponse,
  type SeerrHomeResponse,
  type SeerrIssuesListResponse,
  type SeerrNetworkMediaResponse,
  type SeerrNetworksResponse,
  type SeerrStudioMediaResponse,
  type SeerrStudiosResponse,
  type RecommendationsResponse,
  type SeerrWatchlistResponse,
  type SeerrCollection,
  type SeerrMediaDetail,
  type SeerrPersonDetail,
  type SeerrRequestRecord,
  type SeerrRequestsListResponse,
} from '@homelobby/shared';
import { ApiError } from './api';
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_MESSAGE, detectFeatureDisabled } from './featureGate';

async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string' &&
      body.error.trim().length > 0
    ) {
      return body.error;
    }
  } catch {
    // Non-JSON or empty error body; fall back to HTTP status.
  }

  return response.statusText.trim().length > 0
    ? `${response.status} ${response.statusText}`
    : `HTTP ${response.status}`;
}

async function requestJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const response = await fetchImpl(url, {
    ...init,
    credentials: 'same-origin',
  });

  if (!response.ok) {
    if (await detectFeatureDisabled(response)) {
      throw new ApiError(FEATURE_DISABLED_MESSAGE, 403, FEATURE_DISABLED_CODE);
    }
    const message = await extractErrorMessage(response);
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as unknown;
}

async function requestVoid(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchImpl(url, {
    ...init,
    credentials: 'same-origin',
  });

  if (!response.ok) {
    if (await detectFeatureDisabled(response)) {
      throw new ApiError(FEATURE_DISABLED_MESSAGE, 403, FEATURE_DISABLED_CODE);
    }
    const message = await extractErrorMessage(response);
    throw new ApiError(message, response.status);
  }
}

export async function fetchSeerrHome(
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrHomeResponse> {
  const data = await requestJson('/api/requests/media/home', { method: 'GET' }, fetchImpl);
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
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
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
      headers: {
        'X-CSRF-Token': csrfToken,
      },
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
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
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
