import {
  type AuthUser,
  type CreateMediaRequest,
  type CreateMediaRequestResponse,
  type CreateSeerrIssueRequest,
  type IssueComment,
  type IssueThreadResponse,
  type MediaAvailabilityStatus,
  type MediaFeed,
  type MediaRequestType,
  type SeerrCastMember,
  type SeerrDiscoverResponse,
  type SeerrDiscoverRow,
  type SeerrGenre,
  type SeerrGenresResponse,
  type SeerrNetwork,
  type SeerrNetworkMediaResponse,
  type SeerrStudio,
  type SeerrStudioMediaResponse,
  type SeerrDiscoverPrefs,
  type SeerrHomeResponse,
  type SeerrIssueRecord,
  type SeerrIssuesListResponse,
  type SeerrIssueType,
  type SeerrCollection,
  type SeerrMediaDetail,
  type SeerrPersonDetail,
  type SeerrMediaItem,
  type QuotaBucket,
  type SeerrRequestRecord,
  type SeerrRequestStatus,
  type SeerrRequestsListResponse,
  type SeerrSeasonInfo,
  type SeerrWatchlistResponse,
  type SeerrUserNotificationSettings,
  type SeerrUserQuotaSummary,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { validateServiceUrl } from '../security/ssrf.js';
import type {
  AccountLinkResult,
  MediaRequestProvider,
  SeerrRecommendation,
  SeerrWatchedRequest,
} from './types.js';

const SEERR_TIMEOUT_MS = 10_000;
const USER_CACHE_TTL_MS = 5 * 60 * 1000;
const DETAIL_CACHE_TTL_MS = 10 * 60 * 1000;
const DETAIL_CACHE_MAX = 200;
const PERSON_CREDITS_CAP = 40;
const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w342';
const TMDB_NETWORK_LOGO_BASE =
  'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)';
const TMDB_STUDIO_LOGO_BASE = TMDB_NETWORK_LOGO_BASE;
const NETWORKS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NETWORKS_FAILURE_TTL_MS = 5 * 60 * 1000;
const TMDB_BACKDROP_BASE = 'https://image.tmdb.org/t/p/w780';
const TMDB_PROFILE_BASE = 'https://image.tmdb.org/t/p/w185';
const YOUTUBE_KEY_REGEX = /^[a-zA-Z0-9_-]{6,20}$/;

export interface SeerrDiscoverParams {
  readonly feed: MediaFeed;
  readonly query?: string;
  readonly page?: number;
}

export interface SeerrClient extends MediaRequestProvider {
  ensureAccount(user: AuthUser): Promise<AccountLinkResult>;
  discover(params: SeerrDiscoverParams): Promise<SeerrDiscoverResponse>;
}

export interface CreateSeerrClientOptions {
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: SeerrLogger;
}

export interface SeerrLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export class SeerrHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface RawSeerrSeasonStatus {
  readonly seasonNumber?: number;
  readonly status?: number;
}

interface RawSeerrMediaInfo {
  readonly id?: number;
  readonly status?: number;
  readonly status4k?: number;
  readonly seasons?: RawSeerrSeasonStatus[];
}

interface RawSeerrResult {
  readonly id?: number;
  readonly mediaType?: string;
  readonly title?: string;
  readonly name?: string;
  readonly overview?: string;
  readonly releaseDate?: string;
  readonly firstAirDate?: string;
  readonly posterPath?: string | null;
  readonly backdropPath?: string | null;
  readonly voteAverage?: number;
  readonly popularity?: number;
  readonly mediaInfo?: RawSeerrMediaInfo | null;
}

interface RawSeerrGenre {
  readonly id?: number;
  readonly name?: string;
}

interface RawSeerrSeason {
  readonly seasonNumber?: number;
  readonly name?: string;
  readonly episodeCount?: number;
  readonly airDate?: string | null;
}

interface RawSeerrCastEntry {
  readonly id?: number;
  readonly name?: string;
  readonly character?: string | null;
  readonly profilePath?: string | null;
}

interface RawSeerrRelatedVideo {
  readonly site?: string;
  readonly type?: string;
  readonly key?: string;
}

interface RawSeerrDetailPayload {
  readonly id?: number;
  readonly title?: string;
  readonly name?: string;
  readonly tagline?: string | null;
  readonly overview?: string;
  readonly releaseDate?: string;
  readonly firstAirDate?: string;
  readonly runtime?: number | null;
  readonly voteAverage?: number;
  readonly posterPath?: string | null;
  readonly backdropPath?: string | null;
  readonly genres?: RawSeerrGenre[];
  readonly status?: string;
  readonly seasons?: RawSeerrSeason[];
  readonly mediaInfo?: RawSeerrMediaInfo | null;
  readonly credits?: {
    readonly cast?: RawSeerrCastEntry[];
  } | null;
  readonly relatedVideos?: RawSeerrRelatedVideo[];
  readonly collection?: {
    readonly id?: number;
    readonly name?: string;
  } | null;
}

interface RawSeerrPersonPayload {
  readonly id?: number;
  readonly name?: string;
  readonly biography?: string | null;
  readonly birthday?: string | null;
  readonly deathday?: string | null;
  readonly placeOfBirth?: string | null;
  readonly profilePath?: string | null;
  readonly knownForDepartment?: string | null;
}

interface RawSeerrCreditEntry extends RawSeerrResult {
  readonly popularity?: number;
}

interface RawSeerrCombinedCredits {
  readonly cast?: RawSeerrCreditEntry[];
}

interface RawSeerrCollectionPayload {
  readonly id?: number;
  readonly name?: string;
  readonly overview?: string | null;
  readonly posterPath?: string | null;
  readonly backdropPath?: string | null;
  readonly parts?: RawSeerrResult[];
}

interface RawSeerrNetworkPayload {
  readonly id?: number;
  readonly name?: string;
  readonly logoPath?: string | null;
}

interface RawSeerrDiscoverPayload {
  readonly network?: RawSeerrNetworkPayload;
  readonly studio?: RawSeerrNetworkPayload;
  readonly page?: number;
  readonly totalPages?: number;
  readonly results?: RawSeerrResult[];
}

interface RawSeerrUser {
  readonly id?: number;
  readonly plexId?: number | string | null;
  readonly plexUsername?: string | null;
  readonly jellyfinUserId?: string | null;
  readonly username?: string | null;
  readonly displayName?: string | null;
  readonly email?: string | null;
}

interface RawSeerrRequestMedia {
  readonly tmdbId?: number;
  readonly mediaType?: string;
  readonly status?: number;
  readonly title?: string;
  readonly name?: string;
  readonly posterPath?: string | null;
  readonly releaseDate?: string;
  readonly firstAirDate?: string;
}

interface RawSeerrRequestSeason {
  readonly seasonNumber?: number;
}

interface RawSeerrRequestItem {
  readonly id?: number;
  readonly status?: number;
  readonly is4k?: boolean;
  readonly serverId?: number | null;
  readonly profileId?: number | null;
  readonly rootFolder?: string | null;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly media?: RawSeerrRequestMedia | null;
  readonly seasons?: Array<number | RawSeerrRequestSeason>;
  readonly requestedBy?: RawSeerrUser | null;
}

interface RawSeerrRequestsPayload {
  readonly pageInfo?: {
    readonly results?: number;
  };
  readonly results?: RawSeerrRequestItem[];
}

interface RawSeerrIssueMedia {
  readonly id?: number;
  readonly tmdbId?: number;
  readonly mediaType?: string;
  readonly title?: string;
  readonly name?: string;
}

interface RawSeerrIssueItem {
  readonly id?: number;
  readonly issueType?: number;
  readonly status?: number;
  readonly message?: string;
  readonly createdAt?: string;
  readonly createdBy?: RawSeerrUser | null;
  readonly media?: RawSeerrIssueMedia | null;
}

interface RawSeerrWatchlistItem {
  readonly id?: number;
  readonly ratingKey?: string;
  readonly title?: string;
  readonly mediaType?: string;
  readonly tmdbId?: number;
}

interface RawSeerrWatchlistPage {
  readonly page?: number;
  readonly totalPages?: number;
  readonly totalResults?: number;
  readonly results?: RawSeerrWatchlistItem[];
}

interface RawSeerrIssueComment {
  readonly id?: number;
  readonly message?: string;
  readonly createdAt?: string;
  readonly user?: RawSeerrUser | null;
}

interface RawSeerrIssueDetail extends RawSeerrIssueItem {
  readonly comments?: RawSeerrIssueComment[];
}

interface RawSeerrIssuesPayload {
  readonly pageInfo?: { readonly pages?: number | null } | null;
  readonly results?: RawSeerrIssueItem[];
}

function mapSeerrStatus(code: number | undefined): MediaAvailabilityStatus {
  switch (code) {
    case 2:
      return 'pending';
    case 3:
      return 'processing';
    case 4:
      return 'partially_available';
    case 5:
      return 'available';
    default:
      return 'unknown';
  }
}

function mapSeerrRequestStatus(code: number | undefined): SeerrRequestStatus {
  switch (code) {
    case 1:
      return 'pending';
    case 2:
      return 'approved';
    case 3:
      return 'declined';
    case 4:
      return 'failed';
    case 5:
      return 'completed';
    default:
      return 'pending';
  }
}

function mapSeerrIssueTypeToCode(issueType: SeerrIssueType): number {
  switch (issueType) {
    case 'video':
      return 1;
    case 'audio':
      return 2;
    case 'subtitle':
      return 3;
    case 'other':
      return 4;
  }
}

function mapSeerrIssueCodeToType(code: number | undefined): SeerrIssueType {
  switch (code) {
    case 1:
      return 'video';
    case 2:
      return 'audio';
    case 3:
      return 'subtitle';
    default:
      return 'other';
  }
}

export const DISCOVER_STUDIOS: ReadonlyArray<{ readonly id: number; readonly title: string }> = [
  { id: 420, title: 'Marvel Studios' },
  { id: 3, title: 'Pixar' },
  { id: 41077, title: 'A24' },
  { id: 2, title: 'Walt Disney Pictures' },
  { id: 6125, title: 'Walt Disney Animation Studios' },
  { id: 1, title: 'Lucasfilm Ltd.' },
  { id: 174, title: 'Warner Bros. Pictures' },
  { id: 12, title: 'New Line Cinema' },
  { id: 33, title: 'Universal Pictures' },
  { id: 6704, title: 'Illumination' },
  { id: 4, title: 'Paramount Pictures' },
  { id: 5, title: 'Columbia Pictures' },
  { id: 25, title: '20th Century Studios' },
  { id: 21, title: 'Metro-Goldwyn-Mayer' },
  { id: 1632, title: 'Lionsgate' },
  { id: 521, title: 'DreamWorks Animation' },
  { id: 923, title: 'Legendary Pictures' },
  { id: 3172, title: 'Blumhouse Productions' },
  { id: 10342, title: 'Studio Ghibli' },
  { id: 10146, title: 'Focus Features' },
  { id: 90733, title: 'Neon' },
];

export function isDiscoverStudioId(id: number): boolean {
  return DISCOVER_STUDIOS.some((s) => s.id === id);
}

export class SeerrStudioNotAllowedError extends Error {
  constructor(id: number) {
    super(`Studio ${id} is not an allowed discover studio`);
    this.name = 'SeerrStudioNotAllowedError';
  }
}

export const DISCOVER_NETWORKS: ReadonlyArray<{ readonly id: number; readonly title: string }> = [
  { id: 213, title: 'Netflix' },
  { id: 2739, title: 'Disney+' },
  { id: 1024, title: 'Prime Video' },
  { id: 2552, title: 'Apple TV+' },
  { id: 453, title: 'Hulu' },
  { id: 49, title: 'HBO' },
  { id: 3186, title: 'Max' },
  { id: 3353, title: 'Peacock' },
  { id: 4330, title: 'Paramount+' },
  { id: 174, title: 'AMC' },
  { id: 88, title: 'FX' },
  { id: 67, title: 'Showtime' },
  { id: 318, title: 'Starz' },
  { id: 80, title: 'Adult Swim' },
  { id: 56, title: 'Cartoon Network' },
  { id: 6, title: 'NBC' },
  { id: 2, title: 'ABC' },
  { id: 16, title: 'CBS' },
  { id: 19, title: 'FOX' },
  { id: 4, title: 'BBC One' },
];

export function isDiscoverNetworkId(id: number): boolean {
  return DISCOVER_NETWORKS.some((n) => n.id === id);
}

export class SeerrNetworkNotAllowedError extends Error {
  constructor(id: number) {
    super(`Network ${id} is not an allowed discover network`);
    this.name = 'SeerrNetworkNotAllowedError';
  }
}

interface EntityListCache {
  readonly atMs: number;
  readonly ttlMs: number;
  readonly value: ReadonlyArray<SeerrNetwork>;
}

function normalizeMediaItems(
  rawResults: RawSeerrResult[],
  fallbackType: MediaRequestType | null,
): SeerrMediaItem[] {
  const results: SeerrMediaItem[] = [];
  for (const item of rawResults) {
    const mediaType: MediaRequestType | null =
      item.mediaType === 'movie' || item.mediaType === 'tv' ? item.mediaType : fallbackType;
    const title = (item.title ?? item.name ?? '').trim();
    if (!mediaType || !item.id || item.id <= 0 || title.length === 0) {
      continue;
    }

    results.push({
      id: item.id,
      mediaType,
      title,
      overview: typeof item.overview === 'string' ? item.overview.trim() : '',
      releaseDate:
        (typeof item.releaseDate === 'string' && item.releaseDate) ||
        (typeof item.firstAirDate === 'string' && item.firstAirDate) ||
        null,
      posterUrl: resolveTmdbImageUrl(item.posterPath, TMDB_POSTER_BASE),
      backdropUrl: resolveTmdbImageUrl(item.backdropPath, TMDB_BACKDROP_BASE),
      voteAverage:
        typeof item.voteAverage === 'number' && Number.isFinite(item.voteAverage)
          ? Math.round(item.voteAverage * 10) / 10
          : null,
      status: mapSeerrStatus(item.mediaInfo?.status),
    });
  }
  return results;
}

function resolveTmdbImageUrl(
  imagePath: string | null | undefined,
  baseUrl: string,
): string | null {
  if (!imagePath || typeof imagePath !== 'string') {
    return null;
  }
  const trimmed = imagePath.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `${baseUrl}${trimmed}`;
  }
  return null;
}

export function createSeerrClient(options: CreateSeerrClientOptions): SeerrClient {
  const { config } = options;
  const logWarn = (obj: Record<string, unknown>, msg: string): void => {
    if (options.logger) {
      options.logger.warn(obj, msg);
    } else {
      console.warn(JSON.stringify({ level: 'warn', msg, ...obj }));
    }
  };
  const fetchImpl = options.fetchImpl ?? fetch;

  const trimmedUrl = config.seerrUrl.trim();
  const apiKey = config.seerrApiKey.trim();
  const isConfigured = trimmedUrl.length > 0 && apiKey.length > 0;

  const personCache = new Map<number, { readonly atMs: number; readonly value: SeerrPersonDetail }>();
  const collectionCache = new Map<number, { readonly atMs: number; readonly value: SeerrCollection }>();
  let networksCache: EntityListCache | null = null;
  let studiosCache: EntityListCache | null = null;
  let cachedUsers: RawSeerrUser[] | null = null;
  let cachedUsersAtMs = 0;

  function resolveValidatedUrl(pathname: string, searchParams?: Record<string, string>): URL {
    const baseValidation = validateServiceUrl(trimmedUrl);
    if (!baseValidation.ok || !baseValidation.url) {
      throw new Error(`Invalid SEERR_URL: ${baseValidation.reason ?? 'blocked'}`);
    }
    const base = baseValidation.url.toString().replace(/\/+$/, '');
    const target = new URL(`${base}${pathname}`);
    if (searchParams) {
      const qs = Object.entries(searchParams)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&');
      if (qs.length > 0) {
        target.search = qs;
      }
    }
    const finalValidation = validateServiceUrl(target.toString());
    if (!finalValidation.ok || !finalValidation.url) {
      throw new Error(`Blocked Seerr request URL: ${finalValidation.reason ?? 'blocked'}`);
    }
    return finalValidation.url;
  }

  async function requestJson<T>(
    pathname: string,
    init: {
      readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      readonly searchParams?: Record<string, string>;
      readonly body?: unknown;
      readonly asUserId?: number;
    } = {},
  ): Promise<T> {
    const url = resolveValidatedUrl(pathname, init.searchParams);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Api-Key': apiKey,
    };
    if (init.asUserId !== undefined) {
      headers['X-API-User'] = String(init.asUserId);
    }
    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(init.body);
    }

    const response = await fetchImpl(url.toString(), {
      method: init.method ?? 'GET',
      headers,
      body: serializedBody,
      redirect: 'manual',
      signal: AbortSignal.timeout(SEERR_TIMEOUT_MS),
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errPayload = (await response.json()) as { message?: string; error?: string };
        if (typeof errPayload.message === 'string' && errPayload.message.length > 0) {
          detail = errPayload.message;
        } else if (typeof errPayload.error === 'string' && errPayload.error.length > 0) {
          detail = errPayload.error;
        }
      } catch {
        // Ignore parse failures on error body
      }
      throw new SeerrHttpError(response.status, `Seerr API error: ${detail}`);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  /**
   * The media-server user id from a `jellyfin:<ServerId>:<UserId>` or `emby:<ServerId>:<UserId>` subject,
   * normalised; else null. Seerr keeps both Jellyfin and Emby user ids in `jellyfinUserId`.
   */
  function jellyfinUserIdOf(user: AuthUser): string | null {
    if ((user.authProvider !== 'jellyfin' && user.authProvider !== 'emby') || !user.subject) {
      return null;
    }
    const id = user.subject.split(':')[2];
    return id ? id.replace(/-/g, '').toLowerCase() : null;
  }

  function findMatchingSeerrUserId(
    users: ReadonlyArray<RawSeerrUser>,
    user: AuthUser,
  ): number | undefined {
    const matchByPlexId = users.find(
      (entry) =>
        entry.plexId !== undefined &&
        entry.plexId !== null &&
        String(entry.plexId) === user.plexUserId,
    );
    if (matchByPlexId?.id) {
      return matchByPlexId.id;
    }

    const jellyfinUserId = jellyfinUserIdOf(user);
    if (jellyfinUserId !== null) {
      const matchByJellyfinId = users.find(
        (entry) =>
          typeof entry.jellyfinUserId === 'string' &&
          entry.jellyfinUserId.replace(/-/g, '').toLowerCase() === jellyfinUserId,
      );
      if (matchByJellyfinId?.id) {
        return matchByJellyfinId.id;
      }
    }

    if (user.email && user.emailVerified === true) {
      const lowerEmail = user.email.toLowerCase();
      const matchByEmail = users.find(
        (entry) => typeof entry.email === 'string' && entry.email.toLowerCase() === lowerEmail,
      );
      if (matchByEmail?.id) {
        return matchByEmail.id;
      }
    }

    // A Plex username must never claim a Seerr account for someone who signed in elsewhere.
    if (user.plexUserId === null) {
      return undefined;
    }
    const lowerName = user.username.toLowerCase();
    const matchByUsername = users.find(
      (entry) =>
        typeof entry.plexUsername === 'string' && entry.plexUsername.toLowerCase() === lowerName,
    );
    return matchByUsername?.id;
  }

  async function loadSeerrUsers(forceRefresh: boolean): Promise<ReadonlyArray<RawSeerrUser> | null> {
    const now = Date.now();
    if (!forceRefresh && cachedUsers && now - cachedUsersAtMs <= USER_CACHE_TTL_MS) {
      return cachedUsers;
    }
    try {
      const payload = await requestJson<{ results?: RawSeerrUser[] }>('/api/v1/user', {
        searchParams: { take: '1000' },
      });
      cachedUsers = Array.isArray(payload.results) ? payload.results : [];
      cachedUsersAtMs = now;
      return cachedUsers;
    } catch (error) {
      logWarn(
        { error: error instanceof Error ? error.message : String(error) },
        'Failed to load Seerr users',
      );
      return null;
    }
  }

  async function resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined> {
    const wasFresh = cachedUsers === null || Date.now() - cachedUsersAtMs > USER_CACHE_TTL_MS;
    const users = await loadSeerrUsers(false);
    if (!users) {
      return undefined;
    }

    const initialMatch = findMatchingSeerrUserId(users, user);
    if (initialMatch !== undefined) {
      return initialMatch;
    }

    // If the cache wasn't just fetched, force-refresh once in case the user was recently added.
    if (!wasFresh) {
      const refreshed = await loadSeerrUsers(true);
      if (refreshed) {
        const refreshedMatch = findMatchingSeerrUserId(refreshed, user);
        if (refreshedMatch !== undefined) {
          return refreshedMatch;
        }
      }
    }

    // Auto-import verified Plex server members into Seerr on demand so requests/issues
    // are attributed to the actual user instead of falling back to the admin API key owner.
    if (opts?.autoImport === true) {
      return importFromPlex(user);
    }

    return undefined;
  }

  async function importFromPlex(user: AuthUser): Promise<number | undefined> {
    const plexUserId = user.plexUserId;
    if (!plexUserId || plexUserId.trim().length === 0) {
      return undefined;
    }
    try {
      const imported = await requestJson<RawSeerrUser[] | { results?: RawSeerrUser[] }>(
        '/api/v1/user/import-from-plex',
        {
          method: 'POST',
          body: { plexIds: [plexUserId] },
        },
      );
      cachedUsers = null;
      cachedUsersAtMs = 0;

      const importedList = Array.isArray(imported)
        ? imported
        : Array.isArray(imported?.results)
          ? imported.results
          : [];
      const importedMatch = findMatchingSeerrUserId(importedList, user);
      if (importedMatch !== undefined) {
        return importedMatch;
      }

      const reloaded = await loadSeerrUsers(true);
      if (reloaded) {
        return findMatchingSeerrUserId(reloaded, user);
      }
    } catch (error) {
      logWarn(
        {
          plexUserId,
          error: error instanceof Error ? error.message : String(error),
        },
        'Seerr import-from-plex failed',
      );
    }
    return undefined;
  }

  function seerrIdentity(seerrUserId: number): NonNullable<AccountLinkResult['identity']> {
    const raw = cachedUsers?.find((entry) => entry.id === seerrUserId);
    const username = raw?.plexUsername ?? raw?.username ?? raw?.displayName ?? undefined;
    const email = raw?.email ?? undefined;
    return {
      externalId: String(seerrUserId),
      ...(username ? { username } : {}),
      ...(email ? { email } : {}),
    };
  }

  async function ensureAccount(user: AuthUser): Promise<AccountLinkResult> {
    if (!isConfigured) {
      return { service: 'seerr', status: 'unavailable' };
    }
    try {
      const existing = await resolveSeerrUserId(user);
      if (existing !== undefined) {
        return { service: 'seerr', status: 'linked', identity: seerrIdentity(existing) };
      }
      const imported = await importFromPlex(user);
      if (imported !== undefined) {
        return { service: 'seerr', status: 'created', identity: seerrIdentity(imported) };
      }
      return {
        service: 'seerr',
        status: 'failed',
        detail: 'Seerr did not return the imported user',
      };
    } catch (error) {
      return {
        service: 'seerr',
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function discover(params: SeerrDiscoverParams): Promise<SeerrDiscoverResponse> {
    const query = (params.query ?? '').trim();
    const page = params.page && params.page > 0 ? params.page : 1;

    if (!isConfigured) {
      return {
        configured: false,
        feed: params.feed,
        query,
        page: 1,
        totalPages: 0,
        results: [],
      };
    }

    let pathname: string;
    const searchParams: Record<string, string> = { page: String(page) };
    let fallbackType: MediaRequestType | null = null;

    if (query.length > 0) {
      pathname = '/api/v1/search';
      searchParams['query'] = query;
    } else if (params.feed === 'movies') {
      pathname = '/api/v1/discover/movies';
      fallbackType = 'movie';
    } else if (params.feed === 'upcoming_movies') {
      pathname = '/api/v1/discover/movies/upcoming';
      fallbackType = 'movie';
    } else if (params.feed === 'tv') {
      pathname = '/api/v1/discover/tv';
      fallbackType = 'tv';
    } else if (params.feed === 'upcoming_tv') {
      pathname = '/api/v1/discover/tv/upcoming';
      fallbackType = 'tv';
    } else {
      pathname = '/api/v1/discover/trending';
    }

    const payload = await requestJson<RawSeerrDiscoverPayload>(pathname, { searchParams });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    const results = normalizeMediaItems(rawResults, fallbackType);

    return {
      configured: true,
      feed: params.feed,
      query,
      page: typeof payload.page === 'number' && payload.page > 0 ? payload.page : page,
      totalPages:
        typeof payload.totalPages === 'number' && payload.totalPages >= 0 ? payload.totalPages : 1,
      results,
    };
  }

  async function discoverHome(): Promise<SeerrHomeResponse> {
    if (!isConfigured) {
      return { configured: false, rows: [] };
    }

    const rowDefs: ReadonlyArray<{
      readonly key: string;
      readonly title: string;
      readonly feed: MediaFeed;
    }> = [
      { key: 'trending', title: 'Trending', feed: 'trending' },
      { key: 'movies', title: 'Popular Movies', feed: 'movies' },
      { key: 'upcoming_movies', title: 'Upcoming Movies', feed: 'upcoming_movies' },
      { key: 'tv', title: 'Popular TV', feed: 'tv' },
      { key: 'upcoming_tv', title: 'Upcoming TV', feed: 'upcoming_tv' },
    ];

    const settled = await Promise.allSettled(
      rowDefs.map((def) => discover({ feed: def.feed, page: 1 })),
    );

    const rows: SeerrDiscoverRow[] = [];
    for (let i = 0; i < rowDefs.length; i++) {
      const def = rowDefs[i];
      const result = settled[i];
      if (!def || !result || result.status !== 'fulfilled') {
        continue;
      }
      if (result.value.results.length > 0) {
        rows.push({
          key: def.key,
          title: def.title,
          feed: def.feed,
          items: result.value.results,
        });
      }
    }

    const extraDefs: ReadonlyArray<{
      readonly key: string;
      readonly title: string;
      readonly load: () => Promise<SeerrMediaItem[]>;
    }> = [
      { key: 'recently_added', title: 'Recently Added', load: loadRecentlyAdded },
    ];
    const extraSettled = await Promise.allSettled(extraDefs.map((def) => def.load()));
    for (let i = 0; i < extraDefs.length; i++) {
      const def = extraDefs[i];
      const result = extraSettled[i];
      if (!def || !result) {
        continue;
      }
      if (result.status === 'rejected') {
        const reason: unknown = result.reason;
        logWarn(
          { row: def.key, err: reason instanceof Error ? reason.message : 'Unknown error' },
          'Seerr extra discover row failed',
        );
        continue;
      }
      if (result.value.length > 0) {
        rows.push({ key: def.key, title: def.title, feed: 'trending', items: result.value });
      }
    }

    return { configured: true, rows };
  }

  async function loadRecentlyAdded(): Promise<SeerrMediaItem[]> {
    const payload = await requestJson<{ results?: RawSeerrWatchlistItem[] }>('/api/v1/media', {
      searchParams: { filter: 'allavailable', take: '20', sort: 'mediaAdded' },
    });
    const raw = Array.isArray(payload.results) ? payload.results : [];
    const entries: { mediaType: MediaRequestType; tmdbId: number }[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      const mediaType = entry.mediaType;
      const tmdbId = entry.tmdbId;
      if (
        (mediaType !== 'movie' && mediaType !== 'tv') ||
        typeof tmdbId !== 'number' ||
        !Number.isInteger(tmdbId) ||
        tmdbId <= 0
      ) {
        continue;
      }
      const key = `${mediaType}:${tmdbId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      entries.push({ mediaType, tmdbId });
    }

    const items: (SeerrMediaItem | undefined)[] = new Array<SeerrMediaItem | undefined>(
      entries.length,
    );
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < entries.length) {
        const index = cursor;
        cursor += 1;
        const entry = entries[index];
        if (!entry) {
          continue;
        }
        try {
          const detail = await fetchMediaDetail(entry.mediaType, entry.tmdbId, false);
          if (detail) {
            items[index] = {
              id: entry.tmdbId,
              mediaType: entry.mediaType,
              title: detail.title,
              overview: detail.overview,
              releaseDate: detail.releaseDate,
              posterUrl: detail.posterUrl,
              backdropUrl: detail.backdropUrl,
              voteAverage: detail.voteAverage,
              status: detail.status,
            };
          }
        } catch (err) {
          logWarn(
            {
              mediaType: entry.mediaType,
              tmdbId: entry.tmdbId,
              err: err instanceof Error ? err.message : 'Unknown error',
            },
            'Seerr recently added detail lookup failed',
          );
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, entries.length) }, () => worker()));
    return items.filter((item): item is SeerrMediaItem => item !== undefined);
  }

  async function listRecommendations(
    mediaType: MediaRequestType,
    tmdbId: number,
  ): Promise<SeerrRecommendation[]> {
    if (!isConfigured) {
      return [];
    }
    const payload = await requestJson<RawSeerrDiscoverPayload>(
      `/api/v1/${mediaType}/${tmdbId}/recommendations`,
      { searchParams: { page: '1' } },
    );
    const raw = Array.isArray(payload.results) ? payload.results : [];
    const items = normalizeMediaItems(raw, mediaType);
    const popularityById = new Map<number, number>();
    for (const entry of raw) {
      if (typeof entry.id === 'number' && typeof entry.popularity === 'number' && Number.isFinite(entry.popularity)) {
        popularityById.set(entry.id, entry.popularity);
      }
    }
    return items.map((item) => ({ item, popularity: popularityById.get(item.id) ?? 0 }));
  }

  async function fetchMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
    includeExtras: boolean,
  ): Promise<SeerrMediaDetail | null> {
    if (!isConfigured) {
      return null;
    }

    const detailPromise = requestJson<RawSeerrDetailPayload>(`/api/v1/${mediaType}/${mediaId}`);
    const recPromise = includeExtras
      ? requestJson<RawSeerrDiscoverPayload>(`/api/v1/${mediaType}/${mediaId}/recommendations`, {
          searchParams: { page: '1' },
        })
      : Promise.resolve<RawSeerrDiscoverPayload | null>(null);

    const [detailResult, recResult] = await Promise.allSettled([detailPromise, recPromise]);

    if (detailResult.status === 'rejected') {
      const err: unknown = detailResult.reason;
      if (err instanceof SeerrHttpError && err.status === 404) {
        return null;
      }
      throw err;
    }
    const payload = detailResult.value;

    const resolvedId =
      typeof payload.id === 'number' && Number.isInteger(payload.id) && payload.id > 0
        ? payload.id
        : mediaId;
    const rawTitle = (payload.title ?? payload.name ?? '').trim();
    const title =
      rawTitle.length > 0
        ? rawTitle
        : `${mediaType === 'movie' ? 'Movie' : 'TV'} #${resolvedId}`;

    const seasonStatusByNumber = new Map<number, number | undefined>();
    if (Array.isArray(payload.mediaInfo?.seasons)) {
      for (const entry of payload.mediaInfo.seasons) {
        if (typeof entry.seasonNumber === 'number') {
          seasonStatusByNumber.set(entry.seasonNumber, entry.status);
        }
      }
    }

    const seasons: SeerrSeasonInfo[] = [];
    if (mediaType === 'tv' && Array.isArray(payload.seasons)) {
      for (const s of payload.seasons) {
        if (
          typeof s.seasonNumber !== 'number' ||
          !Number.isInteger(s.seasonNumber) ||
          s.seasonNumber <= 0
        ) {
          continue;
        }
        const sName =
          typeof s.name === 'string' && s.name.trim().length > 0
            ? s.name.trim()
            : `Season ${s.seasonNumber}`;
        const episodeCount =
          typeof s.episodeCount === 'number' &&
          Number.isInteger(s.episodeCount) &&
          s.episodeCount >= 0
            ? s.episodeCount
            : 0;
        seasons.push({
          seasonNumber: s.seasonNumber,
          name: sName,
          episodeCount,
          airDate: typeof s.airDate === 'string' && s.airDate.length > 0 ? s.airDate : null,
          status: mapSeerrStatus(seasonStatusByNumber.get(s.seasonNumber)),
        });
      }
    }

    const genres = Array.isArray(payload.genres)
      ? payload.genres
          .map((g) => (typeof g.name === 'string' ? g.name.trim() : ''))
          .filter((name) => name.length > 0)
      : [];

    const mediaDbId =
      typeof payload.mediaInfo?.id === 'number' &&
      Number.isInteger(payload.mediaInfo.id) &&
      payload.mediaInfo.id > 0
        ? payload.mediaInfo.id
        : null;

    const cast: SeerrCastMember[] = [];
    if (Array.isArray(payload.credits?.cast)) {
      for (const member of payload.credits.cast) {
        if (cast.length >= 10) {
          break;
        }
        const name = typeof member.name === 'string' ? member.name.trim() : '';
        if (
          typeof member.id !== 'number' ||
          !Number.isInteger(member.id) ||
          member.id <= 0 ||
          name.length === 0
        ) {
          continue;
        }
        cast.push({
          id: member.id,
          name,
          character:
            typeof member.character === 'string' && member.character.trim().length > 0
              ? member.character.trim()
              : null,
          profileUrl: resolveTmdbImageUrl(member.profilePath, TMDB_PROFILE_BASE),
        });
      }
    }

    let trailerUrl: string | null = null;
    if (Array.isArray(payload.relatedVideos)) {
      const youtubeVideos = payload.relatedVideos.filter(
        (v): v is RawSeerrRelatedVideo & { readonly key: string } =>
          v.site === 'YouTube' && typeof v.key === 'string' && YOUTUBE_KEY_REGEX.test(v.key),
      );
      const preferred =
        youtubeVideos.find((v) => v.type === 'Trailer') ?? youtubeVideos[0];
      if (preferred) {
        trailerUrl = `https://www.youtube.com/watch?v=${preferred.key}`;
      }
    }

    const recommendations: SeerrMediaItem[] =
      recResult.status === 'fulfilled' &&
      recResult.value !== null &&
      Array.isArray(recResult.value.results)
        ? normalizeMediaItems(recResult.value.results, mediaType).slice(0, 12)
        : [];

    return {
      id: resolvedId,
      mediaType,
      title,
      tagline:
        typeof payload.tagline === 'string' && payload.tagline.trim().length > 0
          ? payload.tagline.trim()
          : null,
      overview: typeof payload.overview === 'string' ? payload.overview.trim() : '',
      releaseDate:
        (typeof payload.releaseDate === 'string' && payload.releaseDate) ||
        (typeof payload.firstAirDate === 'string' && payload.firstAirDate) ||
        null,
      runtime:
        typeof payload.runtime === 'number' &&
        Number.isInteger(payload.runtime) &&
        payload.runtime > 0
          ? payload.runtime
          : null,
      voteAverage:
        typeof payload.voteAverage === 'number' && Number.isFinite(payload.voteAverage)
          ? Math.round(payload.voteAverage * 10) / 10
          : null,
      posterUrl: resolveTmdbImageUrl(payload.posterPath, TMDB_POSTER_BASE),
      backdropUrl: resolveTmdbImageUrl(payload.backdropPath, TMDB_BACKDROP_BASE),
      genres,
      status: mapSeerrStatus(payload.mediaInfo?.status),
      status4k: mapSeerrStatus(payload.mediaInfo?.status4k),
      releaseStatus:
        typeof payload.status === 'string' && payload.status.trim().length > 0
          ? payload.status.trim()
          : null,
      seasons,
      mediaDbId,
      trailerUrl,
      cast,
      recommendations,
      collection:
        typeof payload.collection?.id === 'number' &&
        Number.isInteger(payload.collection.id) &&
        payload.collection.id > 0 &&
        typeof payload.collection.name === 'string' &&
        payload.collection.name.trim().length > 0
          ? { id: payload.collection.id, name: payload.collection.name.trim() }
          : null,
    };
  }

  function nullableText(value: string | null | undefined): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
  }

  async function getPersonDetail(personId: number): Promise<SeerrPersonDetail | null> {
    if (!isConfigured) {
      return null;
    }
    const cached = personCache.get(personId);
    if (cached && Date.now() - cached.atMs <= DETAIL_CACHE_TTL_MS) {
      return cached.value;
    }

    let person: RawSeerrPersonPayload;
    let credits: RawSeerrCombinedCredits;
    try {
      [person, credits] = await Promise.all([
        requestJson<RawSeerrPersonPayload>(`/api/v1/person/${personId}`),
        requestJson<RawSeerrCombinedCredits>(`/api/v1/person/${personId}/combined_credits`),
      ]);
    } catch (err) {
      if (err instanceof SeerrHttpError && err.status === 404) {
        return null;
      }
      throw err;
    }

    const name = (person.name ?? '').trim();
    if (name.length === 0) {
      return null;
    }

    const seen = new Set<string>();
    const unique: RawSeerrCreditEntry[] = [];
    for (const entry of Array.isArray(credits.cast) ? credits.cast : []) {
      if (
        (entry.mediaType !== 'movie' && entry.mediaType !== 'tv') ||
        typeof entry.id !== 'number'
      ) {
        continue;
      }
      const key = `${entry.mediaType}:${entry.id}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      unique.push(entry);
    }
    const dateOf = (entry: RawSeerrCreditEntry): string =>
      entry.releaseDate || entry.firstAirDate || '';
    unique.sort((a, b) => {
      const byPopularity = (b.popularity ?? 0) - (a.popularity ?? 0);
      if (byPopularity !== 0) {
        return byPopularity;
      }
      const byVote = (b.voteAverage ?? 0) - (a.voteAverage ?? 0);
      if (byVote !== 0) {
        return byVote;
      }
      return dateOf(b).localeCompare(dateOf(a));
    });

    const result: SeerrPersonDetail = {
      id: typeof person.id === 'number' && person.id > 0 ? person.id : personId,
      name,
      biography: typeof person.biography === 'string' ? person.biography.trim() : '',
      birthday: nullableText(person.birthday),
      deathday: nullableText(person.deathday),
      placeOfBirth: nullableText(person.placeOfBirth),
      knownForDepartment: nullableText(person.knownForDepartment),
      profileUrl: resolveTmdbImageUrl(person.profilePath, TMDB_PROFILE_BASE),
      credits: normalizeMediaItems(unique.slice(0, PERSON_CREDITS_CAP), null),
    };
    setCached(personCache, personId, result);
    return result;
  }

  async function getCollection(collectionId: number): Promise<SeerrCollection | null> {
    if (!isConfigured) {
      return null;
    }
    const cached = collectionCache.get(collectionId);
    if (cached && Date.now() - cached.atMs <= DETAIL_CACHE_TTL_MS) {
      return cached.value;
    }

    let payload: RawSeerrCollectionPayload;
    try {
      payload = await requestJson<RawSeerrCollectionPayload>(
        `/api/v1/collection/${collectionId}`,
      );
    } catch (err) {
      if (err instanceof SeerrHttpError && err.status === 404) {
        return null;
      }
      throw err;
    }

    const name = (payload.name ?? '').trim();
    if (name.length === 0) {
      return null;
    }
    const parts = normalizeMediaItems(
      Array.isArray(payload.parts) ? payload.parts : [],
      'movie',
    ).sort((a, b) => {
      // Undated parts sort last.
      if (!a.releaseDate && !b.releaseDate) return 0;
      if (!a.releaseDate) return 1;
      if (!b.releaseDate) return -1;
      return a.releaseDate.localeCompare(b.releaseDate);
    });

    const result: SeerrCollection = {
      id: typeof payload.id === 'number' && payload.id > 0 ? payload.id : collectionId,
      name,
      overview: typeof payload.overview === 'string' ? payload.overview.trim() : '',
      posterUrl: resolveTmdbImageUrl(payload.posterPath, TMDB_POSTER_BASE),
      backdropUrl: resolveTmdbImageUrl(payload.backdropPath, TMDB_BACKDROP_BASE),
      parts,
    };
    setCached(collectionCache, collectionId, result);
    return result;
  }

  function setCached<V>(
    cache: Map<number, { readonly atMs: number; readonly value: V }>,
    key: number,
    value: V,
  ): void {
    if (cache.size >= DETAIL_CACHE_MAX && !cache.has(key)) {
      const oldest = cache.keys().next();
      if (!oldest.done) {
        cache.delete(oldest.value);
      }
    }
    cache.set(key, { atMs: Date.now(), value });
  }

  async function getMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
  ): Promise<SeerrMediaDetail | null> {
    return fetchMediaDetail(mediaType, mediaId, true);
  }

  async function createRequest(
    user: AuthUser,
    input: CreateMediaRequest,
  ): Promise<CreateMediaRequestResponse> {
    if (!isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const seerrUserId = await resolveSeerrUserId(user, { autoImport: true });
    if (seerrUserId === undefined) {
      throw new SeerrHttpError(
        422,
        'Unable to resolve or import Plex user in Seerr; refusing to submit request as admin',
      );
    }
    const body: Record<string, unknown> = {
      mediaType: input.mediaType,
      mediaId: input.mediaId,
      ...(input.mediaType === 'tv' ? { seasons: input.seasons ?? 'all' } : {}),
      ...(input.is4k ? { is4k: true } : {}),
      userId: seerrUserId,
    };

    const created = await requestJson<{ id?: number; status?: number }>('/api/v1/request', {
      method: 'POST',
      body,
    });

    return {
      ok: true,
      requestId: typeof created.id === 'number' ? created.id : null,
      status: created.status === 2 ? 'processing' : 'pending',
    };
  }

  function mapRawRequestItem(
    item: RawSeerrRequestItem,
    detail: SeerrMediaDetail | null,
  ): SeerrRequestRecord | null {
    if (!item.id || item.id <= 0 || !item.media) {
      return null;
    }
    const mediaType: MediaRequestType | null =
      item.media.mediaType === 'movie' || item.media.mediaType === 'tv'
        ? item.media.mediaType
        : null;
    const mediaId = item.media.tmdbId;
    if (!mediaType || !mediaId || mediaId <= 0) {
      return null;
    }
    const inlineTitle = (item.media.title ?? item.media.name ?? '').trim();
    const title =
      inlineTitle.length > 0
        ? inlineTitle
        : detail?.title ?? `${mediaType === 'movie' ? 'Movie' : 'TV'} #${mediaId}`;

    const posterUrl =
      resolveTmdbImageUrl(item.media.posterPath, TMDB_POSTER_BASE) ?? detail?.posterUrl ?? null;

    const releaseDate =
      (typeof item.media.releaseDate === 'string' && item.media.releaseDate) ||
      (typeof item.media.firstAirDate === 'string' && item.media.firstAirDate) ||
      detail?.releaseDate ||
      null;

    const seasons = Array.isArray(item.seasons)
      ? item.seasons
          .map((s) => (typeof s === 'number' ? s : s.seasonNumber))
          .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
      : [];

    const requestedBy =
      (typeof item.requestedBy?.displayName === 'string' &&
        item.requestedBy.displayName.trim()) ||
      (typeof item.requestedBy?.plexUsername === 'string' &&
        item.requestedBy.plexUsername.trim()) ||
      (typeof item.requestedBy?.username === 'string' && item.requestedBy.username.trim()) ||
      (typeof item.requestedBy?.email === 'string' && item.requestedBy.email.trim()) ||
      null;

    return {
      id: item.id,
      mediaType,
      mediaId,
      title,
      posterUrl,
      releaseDate,
      status: mapSeerrRequestStatus(item.status),
      mediaStatus: mapSeerrStatus(item.media.status),
      is4k: Boolean(item.is4k),
      seasons,
      requestedBy,
      createdAt:
        typeof item.createdAt === 'string' && item.createdAt.length > 0
          ? item.createdAt
          : new Date().toISOString(),
    };
  }

  async function listRequestsForWatch(take: number): Promise<SeerrWatchedRequest[]> {
    if (!isConfigured) {
      return [];
    }
    const payload = await requestJson<RawSeerrRequestsPayload>('/api/v1/request', {
      searchParams: {
        take: String(Math.min(Math.max(take, 1), 100)),
        skip: '0',
        sort: 'modified',
      },
    });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    const detailCache = new Map<string, Promise<SeerrMediaDetail | null>>();
    const out: SeerrWatchedRequest[] = [];
    for (const item of rawResults) {
      if (!item || !item.id || item.id <= 0 || !item.media) {
        continue;
      }
      const mediaType: MediaRequestType | null =
        item.media.mediaType === 'movie' || item.media.mediaType === 'tv'
          ? item.media.mediaType
          : null;
      const mediaId = item.media.tmdbId;
      if (!mediaType || !mediaId || mediaId <= 0) {
        continue;
      }
      const hasInlineTitle = (item.media.title ?? item.media.name ?? '').trim().length > 0;
      const fallbackTitle = `${mediaType === 'movie' ? 'Movie' : 'Show'} #${mediaId}`;
      const resolveTitle = async (): Promise<string> => {
        const key = `${mediaType}:${mediaId}`;
        let pending = detailCache.get(key);
        if (!pending) {
          pending = fetchMediaDetail(mediaType, mediaId, false).catch(() => null);
          detailCache.set(key, pending);
        }
        const detail = await pending;
        return detail?.title?.trim() || fallbackTitle;
      };
      const mapped = mapRawRequestItem(item, null);
      if (!mapped) {
        continue;
      }
      const user = item.requestedBy;
      const text = (v: string | null | undefined): string | null => {
        const t = typeof v === 'string' ? v.trim() : '';
        return t.length > 0 ? t : null;
      };
      out.push({
        requestId: mapped.id,
        title: hasInlineTitle ? mapped.title : null,
        ...(hasInlineTitle ? {} : { resolveTitle }),
        status: mapped.status,
        mediaStatus: mapped.mediaStatus,
        seerrUserId: typeof user?.id === 'number' ? user.id : null,
        plexId: user?.plexId !== undefined && user.plexId !== null ? String(user.plexId) : null,
        username: text(user?.plexUsername) ?? text(user?.username) ?? text(user?.displayName),
        email: text(user?.email),
        updatedAt:
          (typeof item.updatedAt === 'string' && item.updatedAt) || mapped.createdAt,
      });
    }
    return out;
  }

  async function listRequests(
    user: AuthUser,
    params: {
      readonly filter?: string;
      readonly take?: number;
      readonly skip?: number;
      readonly allUsers?: boolean;
    } = {},
  ): Promise<SeerrRequestsListResponse> {
    const adminSeerrUrl = user.role === 'admin' && trimmedUrl.length > 0 ? trimmedUrl : null;

    if (!isConfigured) {
      return {
        configured: false,
        scope: 'mine',
        totalResults: 0,
        requests: [],
        hasMore: false,
        seerrUrl: adminSeerrUrl,
      };
    }

    const take = Math.min(Math.max(params.take ?? 20, 1), 100);
    const skip = Math.max(params.skip ?? 0, 0);
    const searchParams: Record<string, string> = {
      take: String(take),
      skip: String(skip),
      sort: 'added',
    };
    if (params.filter && params.filter.trim().length > 0) {
      searchParams['filter'] = params.filter.trim();
    }

    const pathname = '/api/v1/request';
    if (params.allUsers !== true) {
      const seerrUserId = await resolveSeerrUserId(user);
      if (seerrUserId === undefined) {
        return {
          configured: true,
          scope: 'mine',
          totalResults: 0,
          requests: [],
          hasMore: false,
          seerrUrl: adminSeerrUrl,
        };
      }
      searchParams['requestedBy'] = String(seerrUserId);
    }

    const payload = await requestJson<RawSeerrRequestsPayload>(pathname, { searchParams });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];

    const detailCache = new Map<string, Promise<SeerrMediaDetail | null>>();
    const fetchDetailDeduped = (
      mediaType: MediaRequestType,
      mediaId: number,
    ): Promise<SeerrMediaDetail | null> => {
      const key = `${mediaType}:${mediaId}`;
      const existing = detailCache.get(key);
      if (existing) {
        return existing;
      }
      const promise = fetchMediaDetail(mediaType, mediaId, false).catch(() => null);
      detailCache.set(key, promise);
      return promise;
    };

    const enrichmentTargets: Array<{
      readonly index: number;
      readonly mediaType: MediaRequestType;
      readonly mediaId: number;
    }> = [];

    for (let i = 0; i < rawResults.length; i++) {
      const item = rawResults[i];
      if (!item || !item.id || item.id <= 0 || !item.media) {
        continue;
      }
      const mediaType: MediaRequestType | null =
        item.media.mediaType === 'movie' || item.media.mediaType === 'tv'
          ? item.media.mediaType
          : null;
      const mediaId = item.media.tmdbId;
      if (!mediaType || !mediaId || mediaId <= 0) {
        continue;
      }
      const rawTitle = (item.media.title ?? item.media.name ?? '').trim();
      const hasPoster =
        typeof item.media.posterPath === 'string' && item.media.posterPath.trim().length > 0;
      if (rawTitle.length === 0 || !hasPoster) {
        enrichmentTargets.push({ index: i, mediaType, mediaId });
      }
    }

    const enrichedByIndex = new Map<number, SeerrMediaDetail | null>();
    if (enrichmentTargets.length > 0) {
      const settled = await Promise.allSettled(
        enrichmentTargets.map((t) => fetchDetailDeduped(t.mediaType, t.mediaId)),
      );
      for (let i = 0; i < enrichmentTargets.length; i++) {
        const target = enrichmentTargets[i];
        const result = settled[i];
        if (target && result && result.status === 'fulfilled') {
          enrichedByIndex.set(target.index, result.value);
        }
      }
    }

    const requests: SeerrRequestRecord[] = [];
    for (let i = 0; i < rawResults.length; i++) {
      const item = rawResults[i];
      if (!item || !item.id || item.id <= 0 || !item.media) {
        continue;
      }
      const mapped = mapRawRequestItem(item, enrichedByIndex.get(i) ?? null);
      if (mapped) {
        requests.push(mapped);
      }
    }

    const totalResults =
      typeof payload.pageInfo?.results === 'number' && payload.pageInfo.results >= 0
        ? payload.pageInfo.results
        : requests.length;

    return {
      configured: true,
      scope: 'mine',
      totalResults,
      requests,
      hasMore: rawResults.length > 0 && skip + rawResults.length < totalResults,
      seerrUrl: adminSeerrUrl,
    };
  }

  type OwnPendingCheck =
    | {
        readonly verdict: 'ok';
        readonly existing: RawSeerrRequestItem;
        readonly seerrUserId: number | undefined;
      }
    | { readonly verdict: 'not_owned' | 'not_pending' };

  async function checkOwnPendingRequest(
    user: AuthUser,
    requestId: number,
  ): Promise<OwnPendingCheck> {
    const existing = await requestJson<RawSeerrRequestItem>(`/api/v1/request/${requestId}`);
    const seerrUserId = await resolveSeerrUserId(user);
    const ownerPlexId = existing.requestedBy?.plexId;
    const matchesPlexId =
      ownerPlexId !== undefined &&
      ownerPlexId !== null &&
      String(ownerPlexId) === user.plexUserId;
    const matchesSeerrId =
      seerrUserId !== undefined && existing.requestedBy?.id === seerrUserId;

    if (!matchesPlexId && !matchesSeerrId) {
      return { verdict: 'not_owned' };
    }
    if (existing.status !== 1) {
      return { verdict: 'not_pending' };
    }
    return { verdict: 'ok', existing, seerrUserId };
  }

  async function assertOwnPendingRequest(
    user: AuthUser,
    requestId: number,
  ): Promise<{ readonly existing: RawSeerrRequestItem; readonly seerrUserId: number | undefined }> {
    const check = await checkOwnPendingRequest(user, requestId);
    if (check.verdict !== 'ok') {
      if (check.verdict === 'not_owned') {
        throw new SeerrHttpError(404, 'Request not found');
      }
      throw new SeerrHttpError(409, 'Only pending requests can be changed');
    }
    return { existing: check.existing, seerrUserId: check.seerrUserId };
  }

  async function deleteRequest(user: AuthUser, requestId: number): Promise<{ readonly ok: true }> {
    if (!isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const check = await checkOwnPendingRequest(user, requestId);
    if (check.verdict !== 'ok') {
      throw new Error('Not allowed to cancel this request');
    }

    await requestJson<unknown>(`/api/v1/request/${requestId}`, {
      method: 'DELETE',
    });

    return { ok: true };
  }

  async function updateRequestSeasons(
    user: AuthUser,
    requestId: number,
    seasons: ReadonlyArray<number>,
  ): Promise<SeerrRequestRecord> {
    if (!isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const { existing, seerrUserId } = await assertOwnPendingRequest(user, requestId);
    if (existing.media?.mediaType !== 'tv') {
      throw new SeerrHttpError(400, 'Only TV requests have seasons');
    }
    if (seerrUserId === undefined) {
      throw new SeerrHttpError(404, 'Request not found');
    }
    const normalized = Array.from(
      new Set(seasons.filter((n) => Number.isInteger(n) && n > 0)),
    ).sort((a, b) => a - b);
    if (normalized.length === 0) {
      throw new SeerrHttpError(400, 'At least one season is required');
    }

    const body: Record<string, unknown> = {
      mediaType: 'tv',
      seasons: normalized,
      is4k: Boolean(existing.is4k),
      ...(typeof existing.serverId === 'number' ? { serverId: existing.serverId } : {}),
      ...(typeof existing.profileId === 'number' ? { profileId: existing.profileId } : {}),
      ...(typeof existing.rootFolder === 'string' ? { rootFolder: existing.rootFolder } : {}),
    };

    const updated = await requestJson<RawSeerrRequestItem>(`/api/v1/request/${requestId}`, {
      method: 'PUT',
      body,
      asUserId: seerrUserId,
    });

    const merged: RawSeerrRequestItem = {
      ...existing,
      ...updated,
      media: { ...existing.media, ...(updated.media ?? {}) },
      requestedBy: updated.requestedBy ?? existing.requestedBy,
    };
    const mapped = mapRawRequestItem(merged, null);
    if (!mapped) {
      throw new SeerrHttpError(502, 'Seerr returned an unreadable request');
    }
    return mapped;
  }

  interface EntityKind {
    readonly label: 'network' | 'studio';
    readonly defs: ReadonlyArray<{ readonly id: number; readonly title: string }>;
    readonly metaPath: string;
    readonly discoverPath: string;
    readonly logoBase: string;
    readonly mediaType: MediaRequestType;
  }

  const NETWORK_KIND: EntityKind = {
    label: 'network',
    defs: DISCOVER_NETWORKS,
    metaPath: '/api/v1/network',
    discoverPath: '/api/v1/discover/tv/network',
    logoBase: TMDB_NETWORK_LOGO_BASE,
    mediaType: 'tv',
  };

  const STUDIO_KIND: EntityKind = {
    label: 'studio',
    defs: DISCOVER_STUDIOS,
    metaPath: '/api/v1/studio',
    discoverPath: '/api/v1/discover/movies/studio',
    logoBase: TMDB_STUDIO_LOGO_BASE,
    mediaType: 'movie',
  };

  async function loadEntityList(
    kind: EntityKind,
    cache: EntityListCache | null,
  ): Promise<EntityListCache> {
    const now = Date.now();
    if (cache && now - cache.atMs < cache.ttlMs) {
      return cache;
    }
    const settled = await Promise.allSettled(
      kind.defs.map((d) => requestJson<RawSeerrNetworkPayload>(`${kind.metaPath}/${d.id}`)),
    );
    let anyFailed = false;
    const entities: SeerrNetwork[] = [];
    for (let i = 0; i < kind.defs.length; i++) {
      const def = kind.defs[i];
      const result = settled[i];
      if (!def || !result) {
        continue;
      }
      if (result.status === 'rejected') {
        anyFailed = true;
        const reason: unknown = result.reason;
        logWarn(
          { [kind.label]: def.id, err: reason instanceof Error ? reason.message : 'Unknown error' },
          `Seerr ${kind.label} lookup failed`,
        );
        entities.push({ id: def.id, name: def.title, logoUrl: null });
        continue;
      }
      const name = typeof result.value.name === 'string' ? result.value.name.trim() : '';
      entities.push({
        id: def.id,
        name: name.length > 0 ? name : def.title,
        logoUrl: resolveTmdbImageUrl(result.value.logoPath, kind.logoBase),
      });
    }
    return {
      atMs: now,
      ttlMs: anyFailed ? NETWORKS_FAILURE_TTL_MS : NETWORKS_CACHE_TTL_MS,
      value: entities,
    };
  }

  async function loadNetworks(): Promise<ReadonlyArray<SeerrNetwork>> {
    networksCache = await loadEntityList(NETWORK_KIND, networksCache);
    return networksCache.value;
  }

  async function loadStudios(): Promise<ReadonlyArray<SeerrStudio>> {
    studiosCache = await loadEntityList(STUDIO_KIND, studiosCache);
    return studiosCache.value;
  }

  async function discoverEntity(
    kind: EntityKind,
    id: number,
    page: number,
    loadKnown: () => Promise<ReadonlyArray<SeerrNetwork>>,
  ): Promise<{
    readonly entity: SeerrNetwork;
    readonly page: number;
    readonly totalPages: number;
    readonly results: SeerrMediaItem[];
  }> {
    const safePage = Number.isInteger(page) && page > 0 ? page : 1;
    const payload = await requestJson<RawSeerrDiscoverPayload>(`${kind.discoverPath}/${id}`, {
      searchParams: { page: String(safePage) },
    });
    const known = (await loadKnown()).find((e) => e.id === id);
    const fallbackName =
      kind.defs.find((d) => d.id === id)?.title ?? `${kind.label === 'studio' ? 'Studio' : 'Network'} ${id}`;
    let entity: SeerrNetwork = known ?? { id, name: fallbackName, logoUrl: null };
    const raw = kind.label === 'studio' ? payload.studio : payload.network;
    if (raw) {
      const name = typeof raw.name === 'string' ? raw.name.trim() : '';
      const logoUrl = resolveTmdbImageUrl(raw.logoPath, kind.logoBase);
      entity = {
        id,
        name: name.length > 0 ? name : entity.name,
        logoUrl: logoUrl ?? entity.logoUrl,
      };
    }
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    return {
      entity,
      page: typeof payload.page === 'number' && payload.page > 0 ? payload.page : safePage,
      totalPages:
        typeof payload.totalPages === 'number' && payload.totalPages >= 0 ? payload.totalPages : 1,
      results: normalizeMediaItems(rawResults, kind.mediaType),
    };
  }

  async function listNetworks(): Promise<SeerrNetwork[]> {
    if (!isConfigured) {
      return [];
    }
    return [...(await loadNetworks())];
  }

  async function discoverNetwork(id: number, page: number): Promise<SeerrNetworkMediaResponse> {
    if (!isDiscoverNetworkId(id)) {
      throw new SeerrNetworkNotAllowedError(id);
    }
    const { entity, ...rest } = await discoverEntity(NETWORK_KIND, id, page, loadNetworks);
    return { network: entity, ...rest };
  }

  async function listStudios(): Promise<SeerrStudio[]> {
    if (!isConfigured) {
      return [];
    }
    return [...(await loadStudios())];
  }

  async function discoverStudio(id: number, page: number): Promise<SeerrStudioMediaResponse> {
    if (!isDiscoverStudioId(id)) {
      throw new SeerrStudioNotAllowedError(id);
    }
    const { entity, ...rest } = await discoverEntity(STUDIO_KIND, id, page, loadStudios);
    return { studio: entity, ...rest };
  }

  async function listGenres(mediaType: MediaRequestType): Promise<SeerrGenresResponse> {
    if (!isConfigured) {
      return { configured: false, mediaType, genres: [] };
    }

    const payload = await requestJson<RawSeerrGenre[]>(`/api/v1/genres/${mediaType}`);
    const rawGenres = Array.isArray(payload) ? payload : [];
    const genres: SeerrGenre[] = [];
    for (const entry of rawGenres) {
      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      if (
        typeof entry.id !== 'number' ||
        !Number.isInteger(entry.id) ||
        entry.id <= 0 ||
        name.length === 0
      ) {
        continue;
      }
      genres.push({ id: entry.id, name });
    }

    return { configured: true, mediaType, genres };
  }

  async function discoverByGenre(
    mediaType: MediaRequestType,
    genreId: number,
    page?: number,
  ): Promise<SeerrDiscoverResponse> {
    const safePage = page && page > 0 ? page : 1;
    const feed: MediaFeed = mediaType === 'movie' ? 'movies' : 'tv';

    if (!isConfigured) {
      return {
        configured: false,
        feed,
        query: '',
        page: 1,
        totalPages: 0,
        results: [],
      };
    }

    const pathname = `/api/v1/discover/${mediaType === 'movie' ? 'movies' : 'tv'}/genre/${genreId}`;
    const payload = await requestJson<RawSeerrDiscoverPayload>(pathname, {
      searchParams: { page: String(safePage) },
    });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    const results = normalizeMediaItems(rawResults, mediaType);

    return {
      configured: true,
      feed,
      query: '',
      page: typeof payload.page === 'number' && payload.page > 0 ? payload.page : safePage,
      totalPages:
        typeof payload.totalPages === 'number' && payload.totalPages >= 0 ? payload.totalPages : 1,
      results,
    };
  }

  async function listWatchlist(user: AuthUser): Promise<SeerrWatchlistResponse> {
    if (!isConfigured) {
      return { configured: false, items: [], totalResults: 0 };
    }

    const seerrUserId = await resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return { configured: true, items: [], totalResults: 0 };
    }

    const firstPage = await requestJson<RawSeerrWatchlistPage>('/api/v1/discover/watchlist', {
      searchParams: { page: '1' },
      asUserId: seerrUserId,
    });
    const rawEntries: RawSeerrWatchlistItem[] = Array.isArray(firstPage.results)
      ? [...firstPage.results]
      : [];
    if (typeof firstPage.totalPages === 'number' && firstPage.totalPages >= 2) {
      const secondPage = await requestJson<RawSeerrWatchlistPage>('/api/v1/discover/watchlist', {
        searchParams: { page: '2' },
        asUserId: seerrUserId,
      });
      if (Array.isArray(secondPage.results)) {
        rawEntries.push(...secondPage.results);
      }
    }

    const maxItems = 30;
    const seen = new Set<string>();
    const entries: { mediaType: MediaRequestType; tmdbId: number; title: string }[] = [];
    for (const entry of rawEntries) {
      if (entries.length >= maxItems) {
        break;
      }
      const mediaType = entry.mediaType;
      const tmdbId = entry.tmdbId;
      if (
        (mediaType !== 'movie' && mediaType !== 'tv') ||
        typeof tmdbId !== 'number' ||
        !Number.isInteger(tmdbId) ||
        tmdbId <= 0
      ) {
        continue;
      }
      const key = `${mediaType}:${tmdbId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const rawTitle = (entry.title ?? '').trim();
      entries.push({
        mediaType,
        tmdbId,
        title: rawTitle.length > 0 ? rawTitle : `${mediaType === 'movie' ? 'Movie' : 'TV'} #${tmdbId}`,
      });
    }

    const items: (SeerrMediaItem | undefined)[] = new Array<SeerrMediaItem | undefined>(
      entries.length,
    );
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < entries.length) {
        const index = cursor;
        cursor += 1;
        const entry = entries[index];
        if (!entry) {
          continue;
        }
        let detail: SeerrMediaDetail | null = null;
        try {
          detail = await fetchMediaDetail(entry.mediaType, entry.tmdbId, false);
        } catch (err) {
          logWarn(
            {
              mediaType: entry.mediaType,
              tmdbId: entry.tmdbId,
              err: err instanceof Error ? err.message : 'Unknown error',
            },
            'Seerr watchlist detail lookup failed',
          );
        }
        if (detail) {
          items[index] = {
            id: entry.tmdbId,
            mediaType: entry.mediaType,
            title: detail.title,
            overview: detail.overview,
            releaseDate: detail.releaseDate,
            posterUrl: detail.posterUrl,
            backdropUrl: detail.backdropUrl,
            voteAverage: detail.voteAverage,
            status: detail.status,
          };
        } else {
          items[index] = {
            id: entry.tmdbId,
            mediaType: entry.mediaType,
            title: entry.title,
            overview: '',
            releaseDate: null,
            posterUrl: null,
            voteAverage: null,
            status: 'unknown',
          };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, entries.length) }, () => worker()));

    return {
      configured: true,
      items: items.filter((item): item is SeerrMediaItem => item !== undefined),
      totalResults:
        typeof firstPage.totalResults === 'number' && firstPage.totalResults >= 0
          ? Math.floor(firstPage.totalResults)
          : entries.length,
    };
  }

  const ISSUE_LIST_CACHE_TTL_MS = 30_000;
  const issueListCache = new Map<
    string,
    { readonly expiresAt: number; readonly value: SeerrIssuesListResponse }
  >();

  async function listMyIssues(
    user: AuthUser,
    opts?: { readonly allUsers?: boolean },
  ): Promise<SeerrIssuesListResponse> {
    if (!isConfigured) {
      return { configured: false, issues: [] };
    }

    const allUsers = opts?.allUsers === true && user.role === 'admin';
    const cacheKey = allUsers ? 'all' : `user:${user.id}`;
    const cached = issueListCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const seerrUserId = allUsers ? 0 : await resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return { configured: true, issues: [] };
    }

    const pageSize = 100;
    const maxPages = 10;
    const rawResults: RawSeerrIssueItem[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const payload = await requestJson<RawSeerrIssuesPayload>('/api/v1/issue', {
        searchParams: {
          take: String(pageSize),
          skip: String(page * pageSize),
          sort: 'added',
          filter: 'all',
        },
      });
      const pageResults = Array.isArray(payload.results) ? payload.results : [];
      rawResults.push(...pageResults);
      const totalPages = payload.pageInfo?.pages;
      const lastByInfo = typeof totalPages === 'number' && page + 1 >= totalPages;
      if (pageResults.length < pageSize || lastByInfo) {
        break;
      }
      if (page + 1 === maxPages) {
        logWarn({ seerrUserId, pages: maxPages }, 'Seerr issue listing truncated');
      }
    }

    const issues: SeerrIssueRecord[] = [];
    for (const item of rawResults) {
      if (typeof item.id !== 'number' || !Number.isInteger(item.id) || item.id <= 0) {
        continue;
      }
      const creatorId = item.createdBy?.id;
      const creatorPlexId = item.createdBy?.plexId;
      const matchesSeerrId = creatorId === seerrUserId;
      const matchesPlexId =
        creatorPlexId !== undefined &&
        creatorPlexId !== null &&
        String(creatorPlexId) === user.plexUserId;
      if (!allUsers && !matchesSeerrId && !matchesPlexId) {
        continue;
      }

      const mediaType: MediaRequestType | null =
        item.media?.mediaType === 'movie' || item.media?.mediaType === 'tv'
          ? item.media.mediaType
          : null;
      const mediaId =
        typeof item.media?.tmdbId === 'number' &&
        Number.isInteger(item.media.tmdbId) &&
        item.media.tmdbId > 0
          ? item.media.tmdbId
          : null;
      const rawTitle = (item.media?.title ?? item.media?.name ?? '').trim();
      const mediaTitle =
        rawTitle.length > 0 ? rawTitle : mediaId !== null ? `Media #${mediaId}` : 'Unknown';

      issues.push({
        id: item.id,
        issueType: mapSeerrIssueCodeToType(item.issueType),
        status: item.status === 2 ? 'resolved' : 'open',
        message: typeof item.message === 'string' ? item.message : '',
        mediaType,
        mediaId,
        mediaTitle,
        createdAt:
          typeof item.createdAt === 'string' && item.createdAt.length > 0
            ? item.createdAt
            : new Date().toISOString(),
        ...(allUsers
          ? {
              reportedBy:
                (
                  item.createdBy?.displayName ??
                  item.createdBy?.username ??
                  item.createdBy?.plexUsername ??
                  ''
                ).trim() || null,
            }
          : {}),
      });
    }

    const value: SeerrIssuesListResponse = { configured: true, issues };
    issueListCache.set(cacheKey, { expiresAt: Date.now() + ISSUE_LIST_CACHE_TTL_MS, value });
    return value;
  }

  /** Ownership-checked fetch. `adminSeesAll` lets admins read/comment on any issue; status changes never pass it. */
  async function fetchOwnedIssue(
    user: AuthUser,
    issueId: number,
    opts: { readonly adminSeesAll?: boolean } = {},
  ): Promise<{
    readonly seerrUserId: number;
    readonly issue: RawSeerrIssueDetail;
  }> {
    if (!isConfigured) {
      throw new Error('Seerr is not configured');
    }
    const seerrUserId = await resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      throw new SeerrHttpError(404, 'Issue not found');
    }
    const issue = await requestJson<RawSeerrIssueDetail>(`/api/v1/issue/${issueId}`, {
      asUserId: seerrUserId,
    });
    const creatorPlexId = issue.createdBy?.plexId;
    const matchesSeerrId = issue.createdBy?.id === seerrUserId;
    const matchesPlexId =
      creatorPlexId !== undefined &&
      creatorPlexId !== null &&
      String(creatorPlexId) === user.plexUserId;
    const adminAccess = opts.adminSeesAll === true && user.role === 'admin';
    if (!matchesSeerrId && !matchesPlexId && !adminAccess) {
      throw new SeerrHttpError(404, 'Issue not found');
    }
    return { seerrUserId, issue };
  }

  function mapSeerrComment(raw: RawSeerrIssueComment, seerrUserId: number): IssueComment {
    const mine = raw.user?.id === seerrUserId;
    return {
      id: String(raw.id ?? ''),
      body: typeof raw.message === 'string' ? raw.message : '',
      authorName: raw.user?.displayName ?? raw.user?.plexUsername ?? raw.user?.username ?? null,
      isStaff: !mine,
      mine,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    };
  }

  function mapSeerrThread(
    issueId: number,
    issue: RawSeerrIssueDetail,
    seerrUserId: number,
  ): IssueThreadResponse {
    const resolved = issue.status === 2;
    const comments = (Array.isArray(issue.comments) ? issue.comments : [])
      .map((c) => mapSeerrComment(c, seerrUserId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return {
      issueId: String(issueId),
      status: resolved ? 'resolved' : 'open',
      comments,
      canReopen: resolved,
      canClose: !resolved,
    };
  }

  async function getIssueThread(user: AuthUser, issueId: number): Promise<IssueThreadResponse> {
    const { seerrUserId, issue } = await fetchOwnedIssue(user, issueId, { adminSeesAll: true });
    return mapSeerrThread(issueId, issue, seerrUserId);
  }

  async function addIssueComment(
    user: AuthUser,
    issueId: number,
    body: string,
  ): Promise<IssueComment> {
    const { seerrUserId } = await fetchOwnedIssue(user, issueId, { adminSeesAll: true });
    await requestJson<unknown>(`/api/v1/issue/${issueId}/comment`, {
      method: 'POST',
      body: { message: body },
      asUserId: seerrUserId,
    });
    issueListCache.clear();
    const refreshed = await fetchOwnedIssue(user, issueId, { adminSeesAll: true });
    const thread = mapSeerrThread(issueId, refreshed.issue, refreshed.seerrUserId);
    const persisted = [...thread.comments].reverse().find((c) => c.mine && c.body === body);
    if (!persisted) {
      throw new SeerrHttpError(502, 'Seerr did not return the new comment');
    }
    return persisted;
  }

  async function setIssueStatus(
    user: AuthUser,
    issueId: number,
    status: 'open' | 'resolved',
  ): Promise<IssueThreadResponse> {
    const { seerrUserId } = await fetchOwnedIssue(user, issueId);
    await requestJson<unknown>(`/api/v1/issue/${issueId}/${status}`, {
      method: 'POST',
      asUserId: seerrUserId,
    });
    issueListCache.clear();
    return getIssueThread(user, issueId);
  }

  async function createIssue(
    user: AuthUser,
    input: CreateSeerrIssueRequest,
  ): Promise<{ readonly ok: true; readonly issueId: number | null }> {
    if (!isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const code = mapSeerrIssueTypeToCode(input.issueType);
    const seerrUserId = await resolveSeerrUserId(user, { autoImport: true });
    if (seerrUserId === undefined) {
      throw new SeerrHttpError(
        422,
        'Unable to resolve or import Plex user in Seerr; refusing to submit issue as admin',
      );
    }
    const body: Record<string, unknown> = {
      issueType: code,
      message: input.message,
      mediaId: input.mediaDbId,
      ...(input.problemSeason !== undefined ? { problemSeason: input.problemSeason } : {}),
      ...(input.problemEpisode !== undefined ? { problemEpisode: input.problemEpisode } : {}),
      userId: seerrUserId,
    };

    const created = await requestJson<{ id?: number }>('/api/v1/issue', {
      method: 'POST',
      body,
    });
    issueListCache.clear();

    return {
      ok: true,
      issueId:
        typeof created?.id === 'number' && Number.isInteger(created.id) && created.id > 0
          ? created.id
          : null,
    };
  }

interface RawSeerrMainSettings {
  readonly email?: string | null;
}

interface RawSeerrQuotaBucket {
  readonly days?: number | null;
  readonly limit?: number | null;
  readonly used?: number | null;
  readonly remaining?: number | null;
  readonly restricted?: boolean | null;
}

interface RawSeerrQuotaResponse {
  readonly movie?: RawSeerrQuotaBucket | null;
  readonly tv?: RawSeerrQuotaBucket | null;
}

interface RawSeerrRequestPage {
  readonly pageInfo?: { readonly results?: number | null } | null;
}

interface RawSeerrNotificationSettings {
  readonly emailEnabled?: boolean;
  readonly discordEnabled?: boolean;
  readonly discordId?: string | null;
  readonly discordIds?: string | null;
  readonly telegramEnabled?: boolean;
  readonly webPushEnabled?: boolean;
  readonly notificationTypes?: Record<string, unknown> | null;
  readonly [key: string]: unknown;
}

function normalizeNotificationTypes(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      result[key] = val;
    }
  }
  return result;
}

function normalizeSeerrNotificationSettings(
  raw: RawSeerrNotificationSettings | null | undefined,
): SeerrUserNotificationSettings {
  const discordIds =
    typeof raw?.discordIds === 'string'
      ? raw.discordIds
      : typeof raw?.discordId === 'string'
        ? raw.discordId
        : null;
  return {
    emailEnabled: Boolean(raw?.emailEnabled),
    discordEnabled: Boolean(raw?.discordEnabled),
    discordIds,
    telegramEnabled: Boolean(raw?.telegramEnabled),
    webPushEnabled: Boolean(raw?.webPushEnabled),
    notificationTypes: normalizeNotificationTypes(raw?.notificationTypes),
  };
}

function toNullableNonNegInt(val: unknown): number | null {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 ? val : null;
}

function normalizeQuotaBucket(raw: RawSeerrQuotaBucket | null | undefined): QuotaBucket {
  const rawLimit = toNullableNonNegInt(raw?.limit);
  const limit = rawLimit === null || rawLimit === 0 ? null : rawLimit;
  const used = toNullableNonNegInt(raw?.used) ?? 0;
  return {
    limit,
    days: toNullableNonNegInt(raw?.days),
    used,
    remaining: limit === null ? null : (toNullableNonNegInt(raw?.remaining) ?? Math.max(limit - used, 0)),
    restricted: limit !== null && raw?.restricted === true,
  };
}

  async function getUserQuotaAndNotifications(user: AuthUser): Promise<{
    readonly quota: SeerrUserQuotaSummary | null;
    readonly notifications: SeerrUserNotificationSettings | null;
  }> {
    if (!isConfigured) {
      return { quota: null, notifications: null };
    }

    const seerrUserId = await resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return { quota: null, notifications: null };
    }

    const [mainRes, quotaRes, requestsRes, notifRes] = await Promise.allSettled([
      requestJson<RawSeerrMainSettings>(`/api/v1/user/${seerrUserId}/settings/main`),
      requestJson<RawSeerrQuotaResponse>(`/api/v1/user/${seerrUserId}/quota`),
      requestJson<RawSeerrRequestPage>(`/api/v1/user/${seerrUserId}/requests`, {
        searchParams: { take: '1', skip: '0' },
      }),
      requestJson<RawSeerrNotificationSettings>(
        `/api/v1/user/${seerrUserId}/settings/notifications`,
      ),
    ]);

    const settled: ReadonlyArray<readonly [string, PromiseSettledResult<unknown>]> = [
      ['settings/main', mainRes],
      ['quota', quotaRes],
      ['requests', requestsRes],
      ['settings/notifications', notifRes],
    ];
    for (const [endpoint, result] of settled) {
      if (result.status === 'rejected') {
        logWarn(
          {
            seerrUserId,
            endpoint,
            error: result.reason instanceof Error ? result.reason.message : String(result.reason),
          },
          'Seerr user endpoint request failed',
        );
      }
    }

    let requestCount = 0;
    if (requestsRes.status === 'fulfilled') {
      const total = toNullableNonNegInt(requestsRes.value?.pageInfo?.results);
      if (total === null) {
        logWarn({ seerrUserId }, 'Seerr requests page had no valid pageInfo.results');
      } else {
        requestCount = total;
      }
    }

    const quota: SeerrUserQuotaSummary | null =
      quotaRes.status === 'fulfilled'
        ? {
            seerrUserId,
            email:
              mainRes.status === 'fulfilled' && typeof mainRes.value?.email === 'string'
                ? mainRes.value.email
                : null,
            requestCount,
            movie: normalizeQuotaBucket(quotaRes.value?.movie),
            tv: normalizeQuotaBucket(quotaRes.value?.tv),
          }
        : null;

    const notifications: SeerrUserNotificationSettings | null =
      notifRes.status === 'fulfilled' ? normalizeSeerrNotificationSettings(notifRes.value) : null;

    return { quota, notifications };
  }

  async function updateUserNotifications(
    user: AuthUser,
    patch: Partial<SeerrUserNotificationSettings>,
  ): Promise<SeerrUserNotificationSettings> {
    if (!isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const seerrUserId = await resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      throw new Error('Seerr user not found');
    }

    const current = await requestJson<RawSeerrNotificationSettings>(
      `/api/v1/user/${seerrUserId}/settings/notifications`,
    );
    const currentNormalized = normalizeSeerrNotificationSettings(current);

    const merged: SeerrUserNotificationSettings = {
      emailEnabled: patch.emailEnabled ?? currentNormalized.emailEnabled,
      discordEnabled: patch.discordEnabled ?? currentNormalized.discordEnabled,
      discordIds: patch.discordIds !== undefined ? patch.discordIds : currentNormalized.discordIds,
      telegramEnabled: patch.telegramEnabled ?? currentNormalized.telegramEnabled,
      webPushEnabled: patch.webPushEnabled ?? currentNormalized.webPushEnabled,
      notificationTypes:
        patch.notificationTypes !== undefined
          ? { ...currentNormalized.notificationTypes, ...patch.notificationTypes }
          : currentNormalized.notificationTypes,
    };

    const payload: Record<string, unknown> = {
      ...current,
      emailEnabled: merged.emailEnabled,
      discordEnabled: merged.discordEnabled,
      discordId: merged.discordIds,
      discordIds: merged.discordIds,
      telegramEnabled: merged.telegramEnabled,
      webPushEnabled: merged.webPushEnabled,
      notificationTypes: merged.notificationTypes,
    };

    const updated = await requestJson<RawSeerrNotificationSettings>(
      `/api/v1/user/${seerrUserId}/settings/notifications`,
      {
        method: 'POST',
        body: payload,
      },
    );

    return updated ? normalizeSeerrNotificationSettings(updated) : merged;
  }

  function normalizeDiscoverValue(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  function normalizeDiscoverPrefs(raw: Record<string, unknown>): SeerrDiscoverPrefs {
    return {
      region: normalizeDiscoverValue(raw['region']),
      originalLanguage: normalizeDiscoverValue(raw['originalLanguage']),
    };
  }

  async function getDiscoverPrefs(user: AuthUser): Promise<SeerrDiscoverPrefs | null> {
    if (!isConfigured) {
      return null;
    }
    const seerrUserId = await resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return null;
    }
    const current = await requestJson<Record<string, unknown>>(
      `/api/v1/user/${seerrUserId}/settings/main`,
      { asUserId: seerrUserId },
    );
    return normalizeDiscoverPrefs(current);
  }

  async function updateDiscoverPrefs(
    user: AuthUser,
    patch: Partial<SeerrDiscoverPrefs>,
  ): Promise<SeerrDiscoverPrefs | null> {
    if (!isConfigured) {
      return null;
    }
    const seerrUserId = await resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return null;
    }
    const current = await requestJson<Record<string, unknown>>(
      `/api/v1/user/${seerrUserId}/settings/main`,
      { asUserId: seerrUserId },
    );
    const payload: Record<string, unknown> = { ...current };
    if (patch.region !== undefined) {
      payload['region'] = patch.region?.trim() || '';
    }
    if (patch.originalLanguage !== undefined) {
      payload['originalLanguage'] = patch.originalLanguage?.trim() || '';
    }
    const updated = await requestJson<Record<string, unknown> | null>(
      `/api/v1/user/${seerrUserId}/settings/main`,
      { method: 'POST', body: payload, asUserId: seerrUserId },
    );
    return normalizeDiscoverPrefs(updated ?? payload);
  }

  return {
    isConfigured,
    getDiscoverPrefs,
    updateDiscoverPrefs,
    discover,
    discoverHome,
    getMediaDetail,
    listRecommendations,
    getPersonDetail,
    getCollection,
    createRequest,
    listRequests,
    listRequestsForWatch,
    deleteRequest,
    updateRequestSeasons,
    listGenres,
    listNetworks,
    discoverNetwork,
    listStudios,
    discoverStudio,
    discoverByGenre,
    listMyIssues,
    listWatchlist,
    ensureAccount,
    createIssue,
    getIssueThread,
    addIssueComment,
    setIssueStatus,
    getUserQuotaAndNotifications,
    updateUserNotifications,
  };
}
