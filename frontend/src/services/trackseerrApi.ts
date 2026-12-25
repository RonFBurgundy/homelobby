import {
  BookSearchResponseSchema,
  CreateMusicBatchResponseSchema,
  MusicAccountResponseSchema,
  MusicArtistProfileSchema,
  MusicDetailResponseSchema,
  MusicForMeResponseSchema,
  MusicForMeRowPageSchema,
  MusicLayoutResponseSchema,
  MusicPlaylistSchema,
  MusicPlaylistTracksResponseSchema,
  MusicPlaylistsResponseSchema,
  MusicRequestsListResponseSchema,
  MusicUnifiedSearchResponseSchema,
  PlexPlaylistItemsResponseSchema,
  PlexPlaylistsResponseSchema,
  ShelfmarkStatusResponseSchema,
  TrackseerrConcertsResponseSchema,
  TrackseerrIssueItemSchema,
  TrackseerrIssuesResponseSchema,
  TrackseerrStoreLinksResponseSchema,
  type BookSearchResponse,
  type BookSearchSort,
  type CreateMusicBatchResponse,
  type CreateMusicPlaylistRequest,
  type CreateMusicRequest,
  type CreateTrackseerrIssue,
  type MusicAccountResponse,
  type MusicArtistProfile,
  type MusicDetailResponse,
  type MusicForMeResponse,
  type MusicForMeRowPage,
  type MusicLayoutResponse,
  type MusicPlaylist,
  type MusicPlaylistTracksResponse,
  type MusicPlaylistsResponse,
  type MusicRequestsListResponse,
  type MusicUnifiedSearchResponse,
  type PlexPlaylistItemsResponse,
  type PlexPlaylistsResponse,
  type ShelfmarkStatusResponse,
  type TrackseerrConcertsResponse,
  type TrackseerrIssueItem,
  type TrackseerrIssuesResponse,
  type TrackseerrStoreLinksResponse,
  type UpdateMusicLayoutRequest,
} from '@homelobby/shared';
import { ApiError, postMusicRequest } from './api';
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_MESSAGE, detectFeatureDisabled } from './featureGate';

async function extractError(response: Response): Promise<{ message: string; code: string | null }> {
  let message: string | null = null;
  let code: string | null = null;
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null) {
      if ('error' in body && typeof body.error === 'string' && body.error.trim().length > 0) {
        message = body.error;
      }
      if ('code' in body && typeof body.code === 'string' && body.code.length > 0) {
        code = body.code;
      }
    }
  } catch {
    // Non-JSON or empty error body; fall back to HTTP status.
  }

  return {
    message:
      message ??
      (response.statusText.trim().length > 0
        ? `${response.status} ${response.statusText}`
        : `HTTP ${response.status}`),
    code,
  };
}

export async function requestJson(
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
    const { message, code } = await extractError(response);
    throw new ApiError(message, response.status, code);
  }

  return (await response.json()) as unknown;
}

export async function requestVoid(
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
    const { message, code } = await extractError(response);
    throw new ApiError(message, response.status, code);
  }
}

export async function fetchMusicForMe(
  fetchImpl: typeof fetch = fetch,
): Promise<MusicForMeResponse> {
  const data = await requestJson('/api/requests/music/for-me', { method: 'GET' }, fetchImpl);
  return MusicForMeResponseSchema.parse(data);
}

export async function fetchMusicForMeRowPage(
  key: string,
  offset: number,
  limit: number,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicForMeRowPage> {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  const data = await requestJson(
    `/api/requests/music/for-me/rows/${encodeURIComponent(key)}?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicForMeRowPageSchema.parse(data);
}

export async function searchMusicUnified(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicUnifiedSearchResponse> {
  const params = new URLSearchParams({ q: query.trim() });
  const data = await requestJson(
    `/api/requests/music/search?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicUnifiedSearchResponseSchema.parse(data);
}

export async function fetchMusicLayout(
  fetchImpl: typeof fetch = fetch,
): Promise<MusicLayoutResponse> {
  const data = await requestJson('/api/requests/music/for-me/layout', { method: 'GET' }, fetchImpl);
  return MusicLayoutResponseSchema.parse(data);
}

export async function updateMusicLayout(
  input: UpdateMusicLayoutRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicLayoutResponse> {
  const data = await requestJson(
    '/api/requests/music/for-me/layout',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return MusicLayoutResponseSchema.parse(data);
}

export async function refreshMusicForMe(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/requests/music/for-me/refresh',
    {
      method: 'POST',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function fetchMusicDetail(
  kind: 'album' | 'artist',
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicDetailResponse> {
  const data = await requestJson(
    `/api/requests/music/detail/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicDetailResponseSchema.parse(data);
}

/** Which artist to profile: exactly one of the catalogue id or the library artist id. */
export type MusicArtistProfileTarget =
  | { readonly discoveryId: string }
  | { readonly libraryArtistId: string };

export async function fetchMusicArtistProfile(
  target: MusicArtistProfileTarget,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicArtistProfile> {
  const params = new URLSearchParams();
  if ('discoveryId' in target) params.set('discoveryId', target.discoveryId);
  else params.set('libraryArtistId', target.libraryArtistId);
  const data = await requestJson(
    `/api/requests/music/artist-profile?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicArtistProfileSchema.parse(data);
}

export interface FetchMusicRequestsParams {
  readonly page?: number;
  readonly pageSize?: number;
}

export async function fetchMusicRequests(
  params: FetchMusicRequestsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<MusicRequestsListResponse> {
  const searchParams = new URLSearchParams();
  if (params.page !== undefined) searchParams.set('page', String(params.page));
  if (params.pageSize !== undefined) searchParams.set('pageSize', String(params.pageSize));
  const qs = searchParams.toString();
  const data = await requestJson(
    qs.length > 0 ? `/api/requests/music/requests?${qs}` : '/api/requests/music/requests',
    { method: 'GET' },
    fetchImpl,
  );
  return MusicRequestsListResponseSchema.parse(data);
}

export async function deleteMusicRequest(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/music/requests/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function fetchMusicPlaylists(
  fetchImpl: typeof fetch = fetch,
): Promise<MusicPlaylistsResponse> {
  const data = await requestJson('/api/requests/music/playlists', { method: 'GET' }, fetchImpl);
  return MusicPlaylistsResponseSchema.parse(data);
}

export async function fetchPlexPlaylists(
  fetchImpl: typeof fetch = fetch,
): Promise<PlexPlaylistsResponse> {
  const data = await requestJson('/api/requests/music/plex-playlists', { method: 'GET' }, fetchImpl);
  return PlexPlaylistsResponseSchema.parse(data);
}

export async function fetchPlexPlaylistItems(
  ratingKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PlexPlaylistItemsResponse> {
  const data = await requestJson(
    `/api/requests/music/plex-playlists/${encodeURIComponent(ratingKey)}/items`,
    { method: 'GET' },
    fetchImpl,
  );
  return PlexPlaylistItemsResponseSchema.parse(data);
}

export function describeBatchResult(requested: number, skipped: number): string {
  const base = `Requested ${requested} ${requested === 1 ? 'track' : 'tracks'}`;
  return skipped > 0 ? `${base}, ${skipped} skipped (already requested or over quota)` : base;
}

export async function postMusicBatchRequest(
  items: readonly CreateMusicRequest[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CreateMusicBatchResponse> {
  const data = await requestJson(
    '/api/requests/music/requests/batch',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ requests: items }),
    },
    fetchImpl,
  );
  return CreateMusicBatchResponseSchema.parse(data);
}

export async function createMusicPlaylist(
  input: CreateMusicPlaylistRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ playlist: MusicPlaylist }> {
  const data = await requestJson(
    '/api/requests/music/playlists',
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
  if (typeof data !== 'object' || data === null || !('playlist' in data)) {
    throw new ApiError('Invalid playlist response', 502);
  }
  return { playlist: MusicPlaylistSchema.parse(data.playlist) };
}

export async function toggleMusicPlaylistEnabled(
  playlistId: string,
  enabled: boolean,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/music/playlists/${encodeURIComponent(playlistId)}/enabled`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ enabled }),
    },
    fetchImpl,
  );
}

export async function deleteMusicPlaylist(
  playlistId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/music/playlists/${encodeURIComponent(playlistId)}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function fetchMusicPlaylistTracks(
  playlistId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MusicPlaylistTracksResponse> {
  const data = await requestJson(
    `/api/requests/music/playlists/${encodeURIComponent(playlistId)}/tracks`,
    { method: 'GET' },
    fetchImpl,
  );
  return MusicPlaylistTracksResponseSchema.parse(data);
}

export type PlaylistTrackRequestOutcome =
  | { readonly status: 'requested' }
  | {
      readonly status: 'conflict';
      /** Server message, e.g. "already available or already requested". */
      readonly message: string;
      /** Fresh track states, or null when the refresh itself failed. */
      readonly refreshed: MusicPlaylistTracksResponse | null;
      readonly refreshError: string | null;
    };

/**
 * Request one playlist track. A 409 means TrackSeerr already has it (in library, duplicate or
 * excluded): that is not an error, so the caller gets the message plus a fresh track list.
 */
export async function requestPlaylistTrack(
  input: CreateMusicRequest,
  csrfToken: string,
  playlistId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PlaylistTrackRequestOutcome> {
  try {
    await postMusicRequest(input, csrfToken, fetchImpl);
    return { status: 'requested' };
  } catch (err: unknown) {
    if (!(err instanceof ApiError) || err.status !== 409) {
      throw err;
    }
    try {
      const refreshed = await fetchMusicPlaylistTracks(playlistId, fetchImpl);
      return { status: 'conflict', message: err.message, refreshed, refreshError: null };
    } catch (refreshErr: unknown) {
      return {
        status: 'conflict',
        message: err.message,
        refreshed: null,
        refreshError:
          refreshErr instanceof Error ? refreshErr.message : 'Unable to refresh playlist tracks.',
      };
    }
  }
}

export async function fetchMusicAccount(
  fetchImpl: typeof fetch = fetch,
): Promise<MusicAccountResponse> {
  const data = await requestJson('/api/requests/music/account', { method: 'GET' }, fetchImpl);
  return MusicAccountResponseSchema.parse(data);
}

export async function searchShelfmarkBooks(
  query: string,
  sort?: BookSearchSort,
  fetchImpl: typeof fetch = fetch,
): Promise<BookSearchResponse> {
  const params = new URLSearchParams();
  if (query.trim().length > 0) {
    params.set('q', query.trim());
  }
  if (sort) {
    params.set('sort', sort);
  }
  const qs = params.toString();
  const url = qs.length > 0 ? `/api/requests/books/search?${qs}` : '/api/requests/books/search';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return BookSearchResponseSchema.parse(data);
}

export async function fetchShelfmarkStatus(
  fetchImpl: typeof fetch = fetch,
): Promise<ShelfmarkStatusResponse> {
  const data = await requestJson('/api/requests/books/shelfmark-status', { method: 'GET' }, fetchImpl);
  return ShelfmarkStatusResponseSchema.parse(data);
}

export async function fetchTrackseerrConcertsNearMe(
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrConcertsResponse> {
  const data = await requestJson('/api/requests/music/concerts/near-me', { method: 'GET' }, fetchImpl);
  return TrackseerrConcertsResponseSchema.parse(data);
}

export async function fetchTrackseerrSavedConcerts(
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrConcertsResponse> {
  const data = await requestJson('/api/requests/music/concerts/saved', { method: 'GET' }, fetchImpl);
  return TrackseerrConcertsResponseSchema.parse(data);
}

export async function fetchArtistConcerts(
  name: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrConcertsResponse> {
  const url = `/api/requests/music/concerts/artist?name=${encodeURIComponent(name)}`;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return TrackseerrConcertsResponseSchema.parse(data);
}

export async function fetchStoreLinks(
  artist: string,
  album?: string,
  fetchImpl: typeof fetch = fetch,
  options: { readonly releaseGroupMbid?: string } = {},
): Promise<TrackseerrStoreLinksResponse> {
  const params = new URLSearchParams({ artist });
  if (album !== undefined && album.length > 0) {
    params.set('album', album);
  }
  if (options.releaseGroupMbid !== undefined && options.releaseGroupMbid.length > 0) {
    params.set('releaseGroupMbid', options.releaseGroupMbid);
  }
  const data = await requestJson(
    `/api/requests/music/store-links?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return TrackseerrStoreLinksResponseSchema.parse(data);
}

/** Same-origin path of the per-show calendar file; the browser downloads it with the session cookie. */
export function showCalendarUrl(eventId: string): string {
  return `/api/requests/music/concerts/${encodeURIComponent(eventId)}/calendar.ics`;
}

export async function saveTrackseerrConcert(
  eventId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/music/concerts/saved/${encodeURIComponent(eventId)}`,
    {
      method: 'PUT',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function unsaveTrackseerrConcert(
  eventId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/music/concerts/saved/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function fetchTrackseerrIssues(
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrIssuesResponse> {
  const data = await requestJson('/api/requests/music/issues', { method: 'GET' }, fetchImpl);
  return TrackseerrIssuesResponseSchema.parse(data);
}

export async function createTrackseerrIssue(
  payload: CreateTrackseerrIssue,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrIssueItem> {
  const data = await requestJson(
    '/api/requests/music/issues',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(payload),
    },
    fetchImpl,
  );
  return TrackseerrIssueItemSchema.parse(data);
}
