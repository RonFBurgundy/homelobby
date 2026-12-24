import {
  AccountSummaryResponseSchema,
  ArtistSuggestionsResponseSchema,
  FavoriteArtistsResponseSchema,
  GuidesConfigResponseSchema,
  DiscoverLayoutResponseSchema,
  RecentRequestsResponseSchema,
  LocalNotificationInboxResponseSchema,
  AppriseSettingsResponseSchema,
  LocalNotificationSourcesResponseSchema,
  LocalNotificationUnreadCountResponseSchema,
  UserPreferencesSchema,
  UserWebhookItemSchema,
  UserWebhookTestResponseSchema,
  UserWebhooksResponseSchema,
  SeerrDiscoverPrefsSchema,
  SeerrUserNotificationSettingsSchema,
  TrackseerrConcertLocationSchema,
  TrackseerrNotificationChannelItemSchema,
  TrackseerrNotificationInboxResponseSchema,
  TrackseerrNotificationPrefItemSchema,
  TrackseerrPlaceSuggestionSchema,
  TrackseerrListensResponseSchema,
  TrackseerrScrobbleConfigSchema,
  type AccountSummaryResponse,
  type ArtistSuggestionsResponse,
  type FavoriteArtistsResponse,
  type GuidesConfigResponse,
  type FavoriteArtistsUpdate,
  type CreateTrackseerrNotificationChannel,
  type DiscoverLayoutResponse,
  type UpdateUserPreferencesRequest,
  type UserPreferences,
  type CreateUserWebhookRequest,
  type UserWebhookItem,
  type UserWebhookTestResponse,
  type UserWebhooksResponse,
  type DiscoverLayoutRowPref,
  type LocalNotificationInboxResponse,
  type AppriseSettingsResponse,
  type LocalNotificationSourcesResponse,
  type LocalNotificationUnreadCountResponse,
  type RecentRequestsQuery,
  type RecentRequestsResponse,
  type SeerrDiscoverPrefs,
  type SeerrUserNotificationSettings,
  type TestTrackseerrNotificationChannel,
  type TrackseerrConcertLocation,
  type TrackseerrNotificationChannelItem,
  type TrackseerrNotificationInboxResponse,
  type TrackseerrNotificationPrefItem,
  type TrackseerrPlaceSuggestion,
  type TrackseerrListensResponse,
  type TrackseerrScrobbleConfig,
  type TrackseerrScrobbleConfigUpdate,
  type UpdateTrackseerrConcertLocation,
} from '@homelobby/shared';
import { ApiError } from './api';
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_MESSAGE, detectFeatureDisabled } from './featureGate';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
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

export async function fetchAccountSummary(
  fetchImpl: typeof fetch = fetch,
): Promise<AccountSummaryResponse> {
  const data = await requestJson('/api/account/summary', { method: 'GET' }, fetchImpl);
  return AccountSummaryResponseSchema.parse(data);
}

export async function updateSeerrNotifications(
  patch: Partial<SeerrUserNotificationSettings>,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrUserNotificationSettings> {
  const data = await requestJson(
    '/api/account/seerr/notifications',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return SeerrUserNotificationSettingsSchema.parse(data);
}

export async function fetchSeerrDiscoverPrefs(
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrDiscoverPrefs> {
  const data = await requestJson('/api/account/seerr/discover-prefs', { method: 'GET' }, fetchImpl);
  return SeerrDiscoverPrefsSchema.parse(data);
}

export async function updateSeerrDiscoverPrefs(
  patch: Partial<SeerrDiscoverPrefs>,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SeerrDiscoverPrefs> {
  const data = await requestJson(
    '/api/account/seerr/discover-prefs',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return SeerrDiscoverPrefsSchema.parse(data);
}

export interface TrackseerrScrobblesResponse {
  readonly configured: boolean;
  readonly requiresUserAuth: boolean;
  readonly config: TrackseerrScrobbleConfig | null;
}

export async function fetchTrackseerrScrobbles(
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrScrobblesResponse> {
  const data = await requestJson('/api/account/trackseerr/scrobbles', { method: 'GET' }, fetchImpl);
  if (!isRecord(data)) {
    throw new ApiError('Invalid scrobble config response payload', 502);
  }
  return {
    configured: data.configured === true,
    requiresUserAuth: data.requiresUserAuth === true,
    config: data.config === null || data.config === undefined ? null : TrackseerrScrobbleConfigSchema.parse(data.config),
  };
}

export async function updateTrackseerrScrobbles(
  patch: TrackseerrScrobbleConfigUpdate,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrScrobbleConfig> {
  const data = await requestJson(
    '/api/account/trackseerr/scrobbles',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return TrackseerrScrobbleConfigSchema.parse(data);
}

export async function searchTrackseerrLocations(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrPlaceSuggestion[]> {
  const params = new URLSearchParams();
  if (query.trim().length > 0) {
    params.set('q', query.trim());
  }
  const qs = params.toString();
  const url =
    qs.length > 0
      ? `/api/account/trackseerr/location/search?${qs}`
      : '/api/account/trackseerr/location/search';
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  if (!isRecord(data) || !Array.isArray(data.items)) {
    throw new ApiError('Invalid location search response payload', 502);
  }
  return data.items.map((item) => TrackseerrPlaceSuggestionSchema.parse(item));
}

export async function updateTrackseerrLocation(
  loc: UpdateTrackseerrConcertLocation,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrConcertLocation> {
  const data = await requestJson(
    '/api/account/trackseerr/location',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(loc),
    },
    fetchImpl,
  );
  return TrackseerrConcertLocationSchema.parse(data);
}

export async function deleteTrackseerrLocation(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/account/trackseerr/location',
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function fetchTrackseerrNotificationInbox(
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrNotificationInboxResponse> {
  const data = await requestJson(
    '/api/account/trackseerr/notifications/inbox',
    { method: 'GET' },
    fetchImpl,
  );
  return TrackseerrNotificationInboxResponseSchema.parse(data);
}

export async function fetchTrackseerrUnreadCount(
  fetchImpl: typeof fetch = fetch,
): Promise<{ configured: boolean; requiresUserAuth?: boolean; unread: number }> {
  const data = await requestJson(
    '/api/account/trackseerr/notifications/unread-count',
    { method: 'GET' },
    fetchImpl,
  );
  if (
    !isRecord(data) ||
    typeof data.configured !== 'boolean' ||
    typeof data.unread !== 'number'
  ) {
    throw new ApiError('Invalid unread count response payload', 502);
  }
  return {
    configured: data.configured,
    ...(typeof data.requiresUserAuth === 'boolean'
      ? { requiresUserAuth: data.requiresUserAuth }
      : {}),
    unread: data.unread,
  };
}

export async function markTrackseerrNotificationRead(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/account/trackseerr/notifications/inbox/${encodeURIComponent(id)}/read`,
    {
      method: 'POST',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function markAllTrackseerrNotificationsRead(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/account/trackseerr/notifications/inbox/read-all',
    {
      method: 'POST',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function deleteTrackseerrNotification(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/account/trackseerr/notifications/inbox/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function fetchTrackseerrNotificationPrefs(
  fetchImpl: typeof fetch = fetch,
): Promise<{ configured: boolean; requiresUserAuth?: boolean; items: TrackseerrNotificationPrefItem[] }> {
  const data = await requestJson(
    '/api/account/trackseerr/notifications/prefs',
    { method: 'GET' },
    fetchImpl,
  );
  if (!isRecord(data) || typeof data.configured !== 'boolean') {
    throw new ApiError('Invalid notification preferences response payload', 502);
  }
  const rawList = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.prefs)
      ? data.prefs
      : [];
  return {
    configured: data.configured,
    ...(typeof data.requiresUserAuth === 'boolean'
      ? { requiresUserAuth: data.requiresUserAuth }
      : {}),
    items: rawList.map((item) => TrackseerrNotificationPrefItemSchema.parse(item)),
  };
}

export async function updateTrackseerrNotificationPrefs(
  prefs: TrackseerrNotificationPrefItem[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrNotificationPrefItem[]> {
  const data = await requestJson(
    '/api/account/trackseerr/notifications/prefs',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ prefs }),
    },
    fetchImpl,
  );
  if (Array.isArray(data)) {
    return data.map((item) => TrackseerrNotificationPrefItemSchema.parse(item));
  }
  if (!isRecord(data)) {
    throw new ApiError('Invalid notification preferences update payload', 502);
  }
  const rawList = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.prefs)
      ? data.prefs
      : null;
  return rawList
    ? rawList.map((item) => TrackseerrNotificationPrefItemSchema.parse(item))
    : prefs;
}

export async function fetchTrackseerrNotificationChannels(
  fetchImpl: typeof fetch = fetch,
): Promise<{ configured: boolean; requiresUserAuth?: boolean; items: TrackseerrNotificationChannelItem[] }> {
  const data = await requestJson(
    '/api/account/trackseerr/notifications/channels',
    { method: 'GET' },
    fetchImpl,
  );
  if (!isRecord(data) || typeof data.configured !== 'boolean') {
    throw new ApiError('Invalid notification channels response payload', 502);
  }
  const rawList = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.channels)
      ? data.channels
      : [];
  return {
    configured: data.configured,
    ...(typeof data.requiresUserAuth === 'boolean'
      ? { requiresUserAuth: data.requiresUserAuth }
      : {}),
    items: rawList.map((item) => TrackseerrNotificationChannelItemSchema.parse(item)),
  };
}

export async function createTrackseerrNotificationChannel(
  payload: CreateTrackseerrNotificationChannel,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrNotificationChannelItem> {
  const data = await requestJson(
    '/api/account/trackseerr/notifications/channels',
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
  return TrackseerrNotificationChannelItemSchema.parse(data);
}

export async function deleteTrackseerrNotificationChannel(
  id: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/account/trackseerr/notifications/channels/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': csrfToken,
      },
    },
    fetchImpl,
  );
}

export async function testTrackseerrNotificationChannel(
  payload: TestTrackseerrNotificationChannel,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message?: string }> {
  const data = await requestJson(
    '/api/account/trackseerr/notifications/channels/test',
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
  if (!isRecord(data) || typeof data.ok !== 'boolean') {
    throw new ApiError('Invalid test channel response payload', 502);
  }
  return {
    ok: data.ok,
    ...(typeof data.message === 'string' ? { message: data.message } : {}),
  };
}

export async function fetchDiscoverLayout(
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoverLayoutResponse> {
  const data = await requestJson('/api/account/discover-layout', { method: 'GET' }, fetchImpl);
  return DiscoverLayoutResponseSchema.parse(data);
}

export async function saveDiscoverLayout(
  rows: DiscoverLayoutRowPref[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoverLayoutResponse> {
  const data = await requestJson(
    '/api/account/discover-layout',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ rows }),
    },
    fetchImpl,
  );
  return DiscoverLayoutResponseSchema.parse(data);
}

export async function fetchUserPreferences(
  fetchImpl: typeof fetch = fetch,
): Promise<UserPreferences> {
  const data = await requestJson('/api/account/preferences', { method: 'GET' }, fetchImpl);
  return UserPreferencesSchema.parse(data);
}

export async function updateUserPreferences(
  patch: UpdateUserPreferencesRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UserPreferences> {
  const data = await requestJson(
    '/api/account/preferences',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return UserPreferencesSchema.parse(data);
}

export async function fetchRecentRequests(
  filter: RecentRequestsQuery = {},
  fetchImpl: typeof fetch = fetch,
): Promise<RecentRequestsResponse> {
  const params = new URLSearchParams();
  if (filter.domain) {
    params.set('domain', filter.domain);
  }
  if (filter.mediaType) {
    params.set('mediaType', filter.mediaType);
  }
  const qs = params.toString();
  const data = await requestJson(
    qs.length > 0 ? `/api/requests/recent?${qs}` : '/api/requests/recent',
    { method: 'GET' },
    fetchImpl,
  );
  return RecentRequestsResponseSchema.parse(data);
}

const MAX_SUGGESTION_SEEDS = 10;

export async function fetchMusicListens(
  page: { readonly limit: number; readonly offset: number },
  fetchImpl: typeof fetch = fetch,
): Promise<TrackseerrListensResponse> {
  const params = new URLSearchParams({
    limit: String(page.limit),
    offset: String(page.offset),
  });
  const data = await requestJson(
    `/api/account/music/listens?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return TrackseerrListensResponseSchema.parse(data);
}

export async function fetchFavoriteArtists(
  fetchImpl: typeof fetch = fetch,
): Promise<FavoriteArtistsResponse> {
  const data = await requestJson(
    '/api/account/music/favorite-artists',
    { method: 'GET' },
    fetchImpl,
  );
  return FavoriteArtistsResponseSchema.parse(data);
}

export async function saveFavoriteArtists(
  update: FavoriteArtistsUpdate,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FavoriteArtistsResponse> {
  const data = await requestJson(
    '/api/account/music/favorite-artists',
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify(update),
    },
    fetchImpl,
  );
  return FavoriteArtistsResponseSchema.parse(data);
}

export async function skipMusicOnboarding(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FavoriteArtistsResponse> {
  const data = await requestJson(
    '/api/account/music/onboarding/skip',
    {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfToken },
    },
    fetchImpl,
  );
  return FavoriteArtistsResponseSchema.parse(data);
}

export interface ArtistSuggestionsQuery {
  readonly q?: string;
  readonly seeds?: readonly string[];
}

export async function fetchArtistSuggestions(
  query: ArtistSuggestionsQuery = {},
  fetchImpl: typeof fetch = fetch,
): Promise<ArtistSuggestionsResponse> {
  const params = new URLSearchParams();
  const q = query.q?.trim();
  if (q) {
    params.set('q', q);
  }
  for (const seed of (query.seeds ?? []).slice(0, MAX_SUGGESTION_SEEDS)) {
    params.append('seed', seed);
  }
  const qs = params.toString();
  const data = await requestJson(
    `/api/account/music/favorite-artists/suggestions${qs ? `?${qs}` : ''}`,
    { method: 'GET' },
    fetchImpl,
  );
  return ArtistSuggestionsResponseSchema.parse(data);
}

export async function fetchGuidesConfig(
  fetchImpl: typeof fetch = fetch,
): Promise<GuidesConfigResponse> {
  const data = await requestJson('/api/guides/config', { method: 'GET' }, fetchImpl);
  return GuidesConfigResponseSchema.parse(data);
}

export async function fetchLocalNotificationInbox(
  limit = 50,
  before?: number,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalNotificationInboxResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (before !== undefined) params.set('before', String(before));
  const data = await requestJson(
    `/api/account/notifications/inbox?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return LocalNotificationInboxResponseSchema.parse(data);
}

export async function fetchLocalNotificationUnreadCount(
  fetchImpl: typeof fetch = fetch,
): Promise<LocalNotificationUnreadCountResponse> {
  const data = await requestJson(
    '/api/account/notifications/unread-count',
    { method: 'GET' },
    fetchImpl,
  );
  return LocalNotificationUnreadCountResponseSchema.parse(data);
}

export async function markLocalNotificationRead(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/account/notifications/inbox/${encodeURIComponent(String(id))}/read`,
    { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
}

export async function markAllLocalNotificationsRead(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/account/notifications/inbox/read-all',
    { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
}

export async function fetchLocalNotificationSources(
  fetchImpl: typeof fetch = fetch,
): Promise<LocalNotificationSourcesResponse> {
  const data = await requestJson(
    '/api/account/notifications/sources',
    { method: 'GET' },
    fetchImpl,
  );
  return LocalNotificationSourcesResponseSchema.parse(data);
}

const WEBHOOKS_URL = '/api/account/notifications/webhooks';

export async function fetchUserWebhooks(
  fetchImpl: typeof fetch = fetch,
): Promise<UserWebhooksResponse> {
  const data = await requestJson(WEBHOOKS_URL, { method: 'GET' }, fetchImpl);
  return UserWebhooksResponseSchema.parse(data);
}

export async function createUserWebhook(
  payload: CreateUserWebhookRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UserWebhookItem> {
  const data = await requestJson(
    WEBHOOKS_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(payload),
    },
    fetchImpl,
  );
  return UserWebhookItemSchema.parse(data);
}

export async function deleteUserWebhook(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `${WEBHOOKS_URL}/${encodeURIComponent(String(id))}`,
    { method: 'DELETE', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
}

export async function testUserWebhook(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UserWebhookTestResponse> {
  const data = await requestJson(
    `${WEBHOOKS_URL}/${encodeURIComponent(String(id))}/test`,
    { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
  return UserWebhookTestResponseSchema.parse(data);
}

const APPRISE_URL = '/api/account/notifications/apprise';

export async function fetchAppriseSettings(
  fetchImpl: typeof fetch = fetch,
): Promise<AppriseSettingsResponse> {
  const data = await requestJson(APPRISE_URL, { method: 'GET' }, fetchImpl);
  return AppriseSettingsResponseSchema.parse(data);
}

export async function updateAppriseTags(
  tags: readonly string[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AppriseSettingsResponse> {
  const data = await requestJson(
    APPRISE_URL,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ tags }),
    },
    fetchImpl,
  );
  return AppriseSettingsResponseSchema.parse(data);
}
