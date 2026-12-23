import {
  AdminServiceItemSchema,
  AdminServicesListResponseSchema,
  AudiobooksResponseSchema,
  AuthCompleteResponseSchema,
  AuthMeResponseSchema,
  AuthProvidersResponseSchema,
  AuthStartResponseSchema,
  BookActivityResponseSchema,
  BookBookmarkSchema,
  BookDiscoverResponseSchema,
  BookRequestRecordSchema,
  BookRequestsListResponseSchema,
  BookSearchResponseSchema,
  BooksListResponseSchema,
  CreateMediaRequestResponseSchema,
  CreateMusicRequestResponseSchema,
  DonationLinkSchema,
  EnvServiceSyncResponseSchema,
  EreaderDeviceSchema,
  EreaderSettingsResponseSchema,
  FeaturesResponseSchema,
  HealthResponseSchema,
  LocalMediaIssueRecordSchema,
  LocalMediaIssuesResponseSchema,
  MusicDiscoverResponseSchema,
  PlexPinPollResponseSchema,
  PlexPinStartResponseSchema,
  SeerrDiscoverResponseSchema,
  SendBookToEreaderResponseSchema,
  ServicesListResponseSchema,
  StatusOverviewResponseSchema,
  UpgradeGoalSchema,
  UpgradesOverviewResponseSchema,
  UserStatsFooterResponseSchema,
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
  type AdminServiceItem,
  type AudiobookSort,
  type AudiobooksResponse,
  type AuthCompleteResponse,
  type AuthMeResponse,
  type AuthProvidersResponse,
  type AuthStartResponse,
  type BookActivityResponse,
  type BookBookmark,
  type BookDiscoverResponse,
  type BookFeed,
  type BookFormat,
  type BookRequestRecord,
  type BookRequestsListResponse,
  type BookSearchResponse,
  type BooksListResponse,
  type CreateBookRequest,
  type CreateDonationLinkRequest,
  type CreateEreaderDeviceRequest,
  type CreateLocalMediaIssueRequest,
  type CreateMediaRequest,
  type CreateMediaRequestResponse,
  type CreateMusicRequest,
  type CreateMusicRequestResponse,
  type CreateServiceRequest,
  type CreateUpgradeGoalRequest,
  type DonationLink,
  type EnvServiceSyncResponse,
  type EreaderDevice,
  type EreaderSettingsResponse,
  type FeaturesResponse,
  type HealthResponse,
  type LocalMediaIssueRecord,
  type LocalMediaIssuesResponse,
  type MediaFeed,
  type MusicDiscoverResponse,
  type MusicFeed,
  type MusicItemType,
  type PlexPinPollResponse,
  type PlexPinStartResponse,
  type SeerrDiscoverResponse,
  type SendBookToEreaderRequest,
  type SendBookToEreaderResponse,
  type ServiceItem,
  type StatusOverviewResponse,
  type UpdateDonationLinkRequest,
  type UpdateLocalMediaIssueRequest,
  type UpdateServiceRequest,
  type UpdateUpgradeGoalRequest,
  type UpgradeGoal,
  type UpgradesOverviewResponse,
  type UpsertBookBookmarkRequest,
  type UserStat,
  type UserStatsResponse,
  type WatchHistoryResponse,
} from '@homelobby/shared';
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_MESSAGE, detectFeatureDisabled } from './featureGate';

export class ApiError extends Error {
  readonly status: number;
  /** Machine-readable `code` from the error response body, when the server sent one. */
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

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

export async function fetchHealth(fetchImpl: typeof fetch = fetch): Promise<HealthResponse> {
  const data = await requestJson('/api/health', { method: 'GET' }, fetchImpl);
  return HealthResponseSchema.parse(data);
}

export async function fetchFeatures(fetchImpl: typeof fetch = fetch): Promise<FeaturesResponse> {
  const data = await requestJson('/api/features', { method: 'GET' }, fetchImpl);
  return FeaturesResponseSchema.parse(data);
}

export async function fetchAuthMe(fetchImpl: typeof fetch = fetch): Promise<AuthMeResponse> {
  const data = await requestJson('/api/auth/me', { method: 'GET' }, fetchImpl);
  return AuthMeResponseSchema.parse(data);
}

export async function startPlexPin(
  optionsOrFetch?: typeof fetch | { readonly forwardUrl?: string },
  fetchImplArg: typeof fetch = fetch,
): Promise<PlexPinStartResponse> {
  const isFetchFn = typeof optionsOrFetch === 'function';
  const fetchImpl = isFetchFn ? optionsOrFetch : fetchImplArg;
  const forwardUrl = !isFetchFn ? optionsOrFetch?.forwardUrl : undefined;

  const init: RequestInit = forwardUrl
    ? {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ forwardUrl }),
      }
    : { method: 'POST' };

  const data = await requestJson('/api/auth/plex/pin', init, fetchImpl);
  return PlexPinStartResponseSchema.parse(data);
}

export async function pollPlexPin(
  pinId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<PlexPinPollResponse> {
  const data = await requestJson(
    '/api/auth/plex/poll',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ pinId }),
    },
    fetchImpl,
  );
  return PlexPinPollResponseSchema.parse(data);
}

function encodeProvider(provider: string): string {
  return encodeURIComponent(provider);
}

export async function fetchAuthProviders(
  fetchImpl: typeof fetch = fetch,
): Promise<AuthProvidersResponse> {
  const data = await requestJson('/api/auth/providers', { method: 'GET' }, fetchImpl);
  return AuthProvidersResponseSchema.parse(data);
}

export async function startAuth(
  provider: string,
  options: { readonly forwardUrl?: string } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<AuthStartResponse> {
  const data = await requestJson(
    `/api/auth/${encodeProvider(provider)}/start`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options.forwardUrl ? { forwardUrl: options.forwardUrl } : {}),
    },
    fetchImpl,
  );
  return AuthStartResponseSchema.parse(data);
}

export async function completeAuth(
  provider: string,
  clientRef: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AuthCompleteResponse> {
  const data = await requestJson(
    `/api/auth/${encodeProvider(provider)}/complete`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRef }),
    },
    fetchImpl,
  );
  return AuthCompleteResponseSchema.parse(data);
}

export async function signInWithCredentials(
  provider: string,
  username: string,
  password: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AuthCompleteResponse> {
  const data = await requestJson(
    `/api/auth/${encodeProvider(provider)}/credentials`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    },
    fetchImpl,
  );
  return AuthCompleteResponseSchema.parse(data);
}

export async function postLogout(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/auth/logout',
    {
      method: 'POST',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function postLogoutAll(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/auth/logout-all',
    {
      method: 'POST',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

function extractServicePayload(data: unknown): AdminServiceItem {
  if (typeof data !== 'object' || data === null || !('service' in data)) {
    throw new ApiError('Invalid service response payload', 502);
  }
  return AdminServiceItemSchema.parse(data.service);
}

export async function fetchServices(fetchImpl: typeof fetch = fetch): Promise<ServiceItem[]> {
  const data = await requestJson('/api/services', { method: 'GET' }, fetchImpl);
  return ServicesListResponseSchema.parse(data).services;
}

export async function fetchAdminServices(
  fetchImpl: typeof fetch = fetch,
): Promise<AdminServiceItem[]> {
  const data = await requestJson('/api/admin/services', { method: 'GET' }, fetchImpl);
  return AdminServicesListResponseSchema.parse(data).services;
}

export async function createAdminService(
  input: CreateServiceRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminServiceItem> {
  const data = await requestJson(
    '/api/admin/services',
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
  return extractServicePayload(data);
}

export async function updateAdminService(
  id: number,
  input: UpdateServiceRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminServiceItem> {
  const data = await requestJson(
    `/api/admin/services/${id}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return extractServicePayload(data);
}

export async function deleteAdminService(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/admin/services/${id}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function syncAdminServicesFromEnv(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<EnvServiceSyncResponse> {
  const data = await requestJson(
    '/api/admin/services/sync-env',
    {
      method: 'POST',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
  return EnvServiceSyncResponseSchema.parse(data);
}

export async function fetchStatusOverview(
  fetchImpl: typeof fetch = fetch,
): Promise<StatusOverviewResponse> {
  const data = await requestJson('/api/status', { method: 'GET' }, fetchImpl);
  return StatusOverviewResponseSchema.parse(data);
}

export async function postAdminStatusRefresh(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<StatusOverviewResponse> {
  const data = await requestJson(
    '/api/admin/status/refresh',
    {
      method: 'POST',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
  return StatusOverviewResponseSchema.parse(data);
}

export async function fetchMyStats(
  refresh = false,
  fetchImpl: typeof fetch = fetch,
): Promise<UserStatsResponse> {
  const url = refresh ? '/api/stats/me?refresh=1' : '/api/stats/me';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return UserStatsResponseSchema.parse(data);
}

export async function fetchFooterStats(fetchImpl: typeof fetch = fetch): Promise<UserStat[]> {
  const data = await requestJson('/api/stats/footer', { method: 'GET' }, fetchImpl);
  return UserStatsFooterResponseSchema.parse(data).stats;
}

export async function fetchMyWatchHistory(
  start: number,
  length: number,
  fetchImpl: typeof fetch = fetch,
): Promise<WatchHistoryResponse> {
  const url = `/api/stats/me/history?start=${start}&length=${length}`;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return WatchHistoryResponseSchema.parse(data);
}

function extractGoalPayload(data: unknown): UpgradeGoal {
  if (typeof data !== 'object' || data === null || !('goal' in data)) {
    throw new ApiError('Invalid upgrade goal response payload', 502);
  }
  return UpgradeGoalSchema.parse(data.goal);
}

function extractDonationLinkPayload(data: unknown): DonationLink {
  if (typeof data !== 'object' || data === null || !('donationLink' in data)) {
    throw new ApiError('Invalid donation link response payload', 502);
  }
  return DonationLinkSchema.parse(data.donationLink);
}

export async function fetchUpgradesOverview(
  fetchImpl: typeof fetch = fetch,
): Promise<UpgradesOverviewResponse> {
  const data = await requestJson('/api/upgrades', { method: 'GET' }, fetchImpl);
  return UpgradesOverviewResponseSchema.parse(data);
}

export async function fetchAdminUpgrades(
  fetchImpl: typeof fetch = fetch,
): Promise<UpgradesOverviewResponse> {
  const data = await requestJson('/api/admin/upgrades', { method: 'GET' }, fetchImpl);
  return UpgradesOverviewResponseSchema.parse(data);
}

export async function createAdminUpgradeGoal(
  input: CreateUpgradeGoalRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpgradeGoal> {
  const data = await requestJson(
    '/api/admin/upgrades/goals',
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
  return extractGoalPayload(data);
}

export async function updateAdminUpgradeGoal(
  id: number,
  input: UpdateUpgradeGoalRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpgradeGoal> {
  const data = await requestJson(
    `/api/admin/upgrades/goals/${id}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return extractGoalPayload(data);
}

export async function deleteAdminUpgradeGoal(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/admin/upgrades/goals/${id}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function createAdminDonationLink(
  input: CreateDonationLinkRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DonationLink> {
  const data = await requestJson(
    '/api/admin/upgrades/donations',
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
  return extractDonationLinkPayload(data);
}

export async function updateAdminDonationLink(
  id: number,
  input: UpdateDonationLinkRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DonationLink> {
  const data = await requestJson(
    `/api/admin/upgrades/donations/${id}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return extractDonationLinkPayload(data);
}

export async function deleteAdminDonationLink(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/admin/upgrades/donations/${id}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export interface FetchAudiobooksParams {
  readonly q?: string;
  readonly sort?: AudiobookSort;
  readonly limit?: number;
}

export async function fetchAudiobooks(
  params: FetchAudiobooksParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<AudiobooksResponse> {
  const searchParams = new URLSearchParams();
  if (params.q && params.q.trim().length > 0) {
    searchParams.set('q', params.q.trim());
  }
  if (params.sort) {
    searchParams.set('sort', params.sort);
  }
  if (params.limit && params.limit > 0) {
    searchParams.set('limit', String(params.limit));
  }
  const qs = searchParams.toString();
  const url = qs.length > 0 ? `/api/audiobooks?${qs}` : '/api/audiobooks';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return AudiobooksResponseSchema.parse(data);
}

export interface FetchBooksParams {
  readonly feed?: BookFeed;
  readonly query?: string;
  readonly offset?: number;
}

export async function fetchBooks(
  params: FetchBooksParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<BooksListResponse> {
  const searchParams = new URLSearchParams();
  if (params.feed) {
    searchParams.set('feed', params.feed);
  }
  if (params.query && params.query.trim().length > 0) {
    searchParams.set('q', params.query.trim());
  }
  if (params.offset && params.offset > 0) {
    searchParams.set('offset', String(params.offset));
  }
  const qs = searchParams.toString();
  const url = qs.length > 0 ? `/api/books?${qs}` : '/api/books';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return BooksListResponseSchema.parse(data);
}

export function getBookCoverUrl(bookId: number): string {
  return `/api/books/${bookId}/cover`;
}

export function getBookDownloadUrl(
  bookId: number,
  format: BookFormat,
  meta?: { readonly title?: string; readonly authors?: readonly string[] },
): string {
  const params = new URLSearchParams();
  if (meta?.title) {
    params.set('title', meta.title);
  }
  if (meta?.authors && meta.authors.length > 0) {
    params.set('authors', meta.authors.join(', '));
  }
  const qs = params.toString();
  return qs.length > 0
    ? `/api/books/${bookId}/download/${format}?${qs}`
    : `/api/books/${bookId}/download/${format}`;
}

export async function fetchBookActivity(
  fetchImpl: typeof fetch = fetch,
): Promise<BookActivityResponse> {
  const data = await requestJson('/api/books/activity', { method: 'GET' }, fetchImpl);
  return BookActivityResponseSchema.parse(data);
}

export async function saveBookBookmark(
  input: UpsertBookBookmarkRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BookBookmark> {
  const data = await requestJson(
    '/api/books/bookmarks',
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
  if (typeof data !== 'object' || data === null || !('bookmark' in data)) {
    throw new ApiError('Invalid book bookmark response payload', 502);
  }
  return BookBookmarkSchema.parse(data.bookmark);
}

export async function deleteBookBookmark(
  bookId: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/books/bookmarks/${bookId}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function fetchEreaderSettings(
  fetchImpl: typeof fetch = fetch,
): Promise<EreaderSettingsResponse> {
  const data = await requestJson('/api/books/ereaders', { method: 'GET' }, fetchImpl);
  return EreaderSettingsResponseSchema.parse(data);
}

export async function createEreaderDevice(
  input: CreateEreaderDeviceRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<EreaderDevice> {
  const data = await requestJson(
    '/api/books/ereaders',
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
  if (typeof data !== 'object' || data === null || !('device' in data)) {
    throw new ApiError('Invalid e-reader device response payload', 502);
  }
  return EreaderDeviceSchema.parse(data.device);
}

export async function deleteEreaderDevice(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/books/ereaders/${id}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function sendBookToEreader(
  bookId: number,
  input: SendBookToEreaderRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SendBookToEreaderResponse> {
  const data = await requestJson(
    `/api/books/${bookId}/send`,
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
  return SendBookToEreaderResponseSchema.parse(data);
}

export interface FetchMediaRequestsParams {
  readonly feed?: MediaFeed;
  readonly query?: string;
  readonly page?: number;
}

export async function fetchMediaDiscover(
  params: FetchMediaRequestsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrDiscoverResponse> {
  const searchParams = new URLSearchParams();
  if (params.feed) {
    searchParams.set('feed', params.feed);
  }
  if (params.query && params.query.trim().length > 0) {
    searchParams.set('q', params.query.trim());
  }
  if (params.page && params.page > 1) {
    searchParams.set('page', String(params.page));
  }
  const qs = searchParams.toString();
  const url = qs.length > 0 ? `/api/requests/media?${qs}` : '/api/requests/media';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return SeerrDiscoverResponseSchema.parse(data);
}

export async function postMediaRequest(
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

export interface FetchMusicRequestsParams {
  readonly feed?: MusicFeed;
  readonly query?: string;
  readonly type?: MusicItemType;
}

export async function fetchMusicDiscover(
  params: FetchMusicRequestsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<MusicDiscoverResponse> {
  const searchParams = new URLSearchParams();
  if (params.feed) {
    searchParams.set('feed', params.feed);
  }
  if (params.query && params.query.trim().length > 0) {
    searchParams.set('q', params.query.trim());
  }
  if (params.type) {
    searchParams.set('type', params.type);
  }
  const qs = searchParams.toString();
  const url = qs.length > 0 ? `/api/requests/music?${qs}` : '/api/requests/music';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return MusicDiscoverResponseSchema.parse(data);
}

export async function postMusicRequest(
  input: CreateMusicRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CreateMusicRequestResponse> {
  const data = await requestJson(
    '/api/requests/music',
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
  return CreateMusicRequestResponseSchema.parse(data);
}

export async function fetchBookDiscover(
  fetchImpl: typeof fetch = fetch,
): Promise<BookDiscoverResponse> {
  const data = await requestJson('/api/requests/books/discover', { method: 'GET' }, fetchImpl);
  return BookDiscoverResponseSchema.parse(data);
}

export async function searchRequestableBooks(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BookSearchResponse> {
  const params = new URLSearchParams();
  if (query.trim().length > 0) {
    params.set('q', query.trim());
  }
  const qs = params.toString();
  const url = qs.length > 0 ? `/api/requests/books/search?${qs}` : '/api/requests/books/search';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return BookSearchResponseSchema.parse(data);
}

export interface FetchBookRequestsParams {
  readonly limit?: number;
  readonly offset?: number;
}

export async function fetchBookRequests(
  params: FetchBookRequestsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<BookRequestsListResponse> {
  const searchParams = new URLSearchParams();
  if (params.limit !== undefined) searchParams.set('limit', String(params.limit));
  if (params.offset !== undefined) searchParams.set('offset', String(params.offset));
  const qs = searchParams.toString();
  const data = await requestJson(
    qs.length > 0 ? `/api/requests/books?${qs}` : '/api/requests/books',
    { method: 'GET' },
    fetchImpl,
  );
  return BookRequestsListResponseSchema.parse(data);
}

export async function postBookRequest(
  input: CreateBookRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BookRequestRecord> {
  const data = await requestJson(
    '/api/requests/books',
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
  if (typeof data !== 'object' || data === null || !('request' in data)) {
    throw new ApiError('Invalid book request response payload', 502);
  }
  return BookRequestRecordSchema.parse(data.request);
}

export async function deleteBookRequestById(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/requests/books/${id}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

function extractLocalMediaIssuePayload(data: unknown): LocalMediaIssueRecord {
  if (typeof data !== 'object' || data === null || !('issue' in data)) {
    throw new ApiError('Invalid local media issue response payload', 502);
  }
  return LocalMediaIssueRecordSchema.parse(data.issue);
}

export async function fetchLocalMediaIssues(
  fetchImpl: typeof fetch = fetch,
): Promise<LocalMediaIssuesResponse> {
  const data = await requestJson('/api/requests/books/issues', { method: 'GET' }, fetchImpl);
  return LocalMediaIssuesResponseSchema.parse(data);
}

export async function createLocalMediaIssue(
  input: CreateLocalMediaIssueRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalMediaIssueRecord> {
  const data = await requestJson(
    '/api/requests/books/issues',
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
  return extractLocalMediaIssuePayload(data);
}

export async function updateLocalMediaIssue(
  id: number,
  input: UpdateLocalMediaIssueRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalMediaIssueRecord> {
  const data = await requestJson(
    `/api/admin/requests/books/issues/${id}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return extractLocalMediaIssuePayload(data);
}
