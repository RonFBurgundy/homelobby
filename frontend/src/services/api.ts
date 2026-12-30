import {
  ActivityFeedResponseSchema,
  AdminActivityUsersResponseSchema,
  AdminServiceItemSchema,
  AdminServicesListResponseSchema,
  AudiobooksResponseSchema,
  AuthCompleteResponseSchema,
  AuthMeResponseSchema,
  AuthProvidersResponseSchema,
  AuthStartResponseSchema,
  BookActivityResponseSchema,
  BookBookmarkSchema,
  BookDetailResponseSchema,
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
  SetupOverviewResponseSchema,
  StatusOverviewResponseSchema,
  UpgradeGoalSchema,
  UpgradesOverviewResponseSchema,
  UserSetupResponseSchema,
  UserStatsFooterResponseSchema,
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
  type ActivityFeedResponse,
  type ActivityKind,
  type AdminActivityUser,
  type AdminServiceItem,
  type AudiobookSort,
  type AudiobooksResponse,
  type AuthCompleteResponse,
  type AuthMeResponse,
  type AuthProvidersResponse,
  type AuthStartResponse,
  type BookActivityResponse,
  type BookBookmark,
  type BookDetailResponse,
  type BookRequestKind,
  type BookDiscoverResponse,
  type BookFeed,
  type BookFormat,
  type BookRequestRecord,
  type BookRequestsListResponse,
  type BookSearchResponse,
  type BooksListResponse,
  type CreateBookRequest,
  type RequestListScope,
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
  type UpdateEreaderDeviceRequest,
  type FeaturesResponse,
  type SetupOverviewResponse,
  type UserSetupResponse,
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
import { ApiError, mutationHeaders, requestJson, requestVoid } from './http';
export { ApiError } from './http';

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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken, false),
    },
    fetchImpl,
  );
  return StatusOverviewResponseSchema.parse(data);
}

export type StatsTarget = { readonly userId: number } | null;

export type ActivityScope =
  | { readonly kind: 'me' }
  | { readonly kind: 'server' }
  | { readonly kind: 'user'; readonly userId: number };

export async function fetchStatsFor(
  target: StatsTarget,
  refresh = false,
  fetchImpl: typeof fetch = fetch,
): Promise<UserStatsResponse> {
  const baseUrl = target === null ? '/api/stats/me' : `/api/admin/stats/users/${target.userId}`;
  const url = refresh ? `${baseUrl}?refresh=1` : baseUrl;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return UserStatsResponseSchema.parse(data);
}

export async function fetchMyStats(
  refresh = false,
  fetchImpl: typeof fetch = fetch,
): Promise<UserStatsResponse> {
  return fetchStatsFor(null, refresh, fetchImpl);
}

export async function fetchFooterStats(fetchImpl: typeof fetch = fetch): Promise<UserStat[]> {
  const data = await requestJson('/api/stats/footer', { method: 'GET' }, fetchImpl);
  return UserStatsFooterResponseSchema.parse(data).stats;
}

export async function fetchStatHighlightsFor(
  target: StatsTarget,
  fetchImpl: typeof fetch = fetch,
): Promise<UserStat[]> {
  const url =
    target === null ? '/api/stats/footer' : `/api/admin/stats/users/${target.userId}/summary`;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return UserStatsFooterResponseSchema.parse(data).stats;
}

export async function fetchWatchHistoryFor(
  target: StatsTarget,
  start: number,
  length: number,
  fetchImpl: typeof fetch = fetch,
): Promise<WatchHistoryResponse> {
  const baseUrl =
    target === null
      ? '/api/stats/me/history'
      : `/api/admin/stats/users/${target.userId}/history`;
  const url = `${baseUrl}?start=${start}&length=${length}`;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return WatchHistoryResponseSchema.parse(data);
}

export async function fetchMyWatchHistory(
  start: number,
  length: number,
  fetchImpl: typeof fetch = fetch,
): Promise<WatchHistoryResponse> {
  return fetchWatchHistoryFor(null, start, length, fetchImpl);
}

export async function fetchActivity(
  scope: ActivityScope,
  filters: {
    readonly kinds?: readonly ActivityKind[];
    readonly services?: readonly string[];
    readonly limit?: number;
  } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<ActivityFeedResponse> {
  const params = new URLSearchParams();
  if (scope.kind === 'user') {
    params.set('userId', String(scope.userId));
  }
  if (filters.kinds !== undefined && filters.kinds.length > 0) {
    params.set('kinds', filters.kinds.join(','));
  }
  if (filters.services !== undefined && filters.services.length > 0) {
    params.set('services', filters.services.join(','));
  }
  if (filters.limit !== undefined) {
    params.set('limit', String(filters.limit));
  }
  const basePath = scope.kind === 'me' ? '/api/activity/me' : '/api/admin/activity';
  const query = params.toString();
  const url = query.length > 0 ? `${basePath}?${query}` : basePath;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return ActivityFeedResponseSchema.parse(data);
}

export async function fetchActivityUsers(
  fetchImpl: typeof fetch = fetch,
): Promise<AdminActivityUser[]> {
  const data = await requestJson('/api/admin/activity/users', { method: 'GET' }, fetchImpl);
  return AdminActivityUsersResponseSchema.parse(data).users;
}

export async function fetchSetup(
  scope: ActivityScope,
  fetchImpl: typeof fetch = fetch,
): Promise<UserSetupResponse> {
  if (scope.kind === 'server') {
    throw new Error('fetchSetup requires a user or me scope');
  }
  const url =
    scope.kind === 'me'
      ? '/api/activity/me/setup'
      : `/api/admin/activity/setup?userId=${encodeURIComponent(String(scope.userId))}`;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return UserSetupResponseSchema.parse(data);
}

export async function fetchSetupOverview(
  fetchImpl: typeof fetch = fetch,
): Promise<SetupOverviewResponse> {
  const data = await requestJson('/api/admin/activity/setup', { method: 'GET' }, fetchImpl);
  return SetupOverviewResponseSchema.parse(data);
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken, false),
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
  readonly fresh?: boolean;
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
  const init: RequestInit = params.fresh
    ? { method: 'GET', headers: { 'Cache-Control': 'no-cache' } }
    : { method: 'GET' };
  const data = await requestJson(url, init, fetchImpl);
  return BooksListResponseSchema.parse(data);
}

export type BookCoverSize = 'thumb' | 'full';

export function getBookCoverUrl(bookId: number, size: BookCoverSize = 'full'): string {
  return size === 'thumb'
    ? `/api/books/${bookId}/cover?size=thumb`
    : `/api/books/${bookId}/cover`;
}

const BOOK_COVER_PATH_RE = /^(\/api\/books\/\d+\/cover)(?:\?(.*))?$/;

/** Applies `?size=` only to `/api/books/:id/cover` URLs; other cover URLs pass through unchanged. */
export function withBookCoverSize(
  coverUrl: string | null | undefined,
  size: BookCoverSize = 'thumb',
): string | null {
  if (!coverUrl) {
    return null;
  }
  const match = BOOK_COVER_PATH_RE.exec(coverUrl);
  if (!match || !match[1]) {
    return coverUrl;
  }
  const params = new URLSearchParams(match[2] ?? '');
  if (size === 'thumb') {
    params.set('size', 'thumb');
  } else {
    params.delete('size');
  }
  const qs = params.toString();
  return qs.length > 0 ? `${match[1]}?${qs}` : match[1];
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  if (typeof data !== 'object' || data === null || !('device' in data)) {
    throw new ApiError('Invalid e-reader device response payload', 502);
  }
  return EreaderDeviceSchema.parse(data.device);
}

export async function updateEreaderDevice(
  id: number,
  input: UpdateEreaderDeviceRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<EreaderSettingsResponse> {
  const data = await requestJson(
    `/api/books/ereaders/${id}`,
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return EreaderSettingsResponseSchema.parse(data);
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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken),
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

/** The viewer's own open request for one format of a catalogue book. */
export async function fetchBookDetail(
  externalId: string,
  kind: BookRequestKind,
  fetchImpl: typeof fetch = fetch,
): Promise<BookDetailResponse> {
  const params = new URLSearchParams({ externalId, kind });
  const data = await requestJson(
    `/api/requests/books/detail?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return BookDetailResponseSchema.parse(data);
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
  readonly scope?: RequestListScope;
}

export async function fetchBookRequests(
  params: FetchBookRequestsParams = {},
  fetchImpl: typeof fetch = fetch,
): Promise<BookRequestsListResponse> {
  const searchParams = new URLSearchParams();
  if (params.limit !== undefined) searchParams.set('limit', String(params.limit));
  if (params.offset !== undefined) searchParams.set('offset', String(params.offset));
  if (params.scope) searchParams.set('scope', params.scope);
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken, false),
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
      headers: mutationHeaders(csrfToken),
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
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return extractLocalMediaIssuePayload(data);
}
