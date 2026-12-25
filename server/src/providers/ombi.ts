import { z } from 'zod';
import { UpstreamError, createUpstreamClient } from './upstreamClient.js';
import type {
  AuthUser,
  MediaAvailabilityStatus,
  MediaFeed,
  MediaRequestType,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrSeasonInfo,
} from '@homelobby/shared';

/**
 * Ombi client. One service API key (`ApiKey` header). Calls made for a Home Lobby user add the
 * `UserName` header so Ombi attributes the request, applies that user's limits and permissions, and
 * auto-approves as that user would be. Without `UserName` a call runs as Ombi's `API` admin principal;
 * only the user directory, the all-users request list and cancel use that.
 *
 * The key plus `UserName` can act as ANY Ombi user, so it is an admin-grade secret: it lives in the
 * environment, is never logged, and never leaves this file. Every response is parsed through a
 * whitelist schema (Ombi's DTOs embed user access tokens and password fields).
 */

const DEFAULT_TIMEOUT_MS = 15_000;
/** Searches hit TMDb through Ombi. */
const SEARCH_TIMEOUT_MS = 25_000;
const USER_DIRECTORY_TTL_MS = 60_000;
/** Ombi's discover endpoints page in blocks of this size. */
export const OMBI_PAGE_SIZE = 20;
const MAX_REFUSAL_LENGTH = 200;

const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w342';
const TMDB_BACKDROP_BASE = 'https://image.tmdb.org/t/p/w780';

/** A header value Ombi can receive untouched: printable ASCII, no CR/LF. */
const HEADER_SAFE = /^[\x20-\x7e]+$/;

const OptionalString = z.string().nullish();
const OptionalBool = z.boolean().nullish();

const UserSchema = z.object({
  id: z.string().min(1),
  userName: z.string().min(1),
  alias: OptionalString,
  emailAddress: OptionalString,
  userType: z.number().int().nullish(),
  providerUserId: OptionalString,
  claims: z
    .array(z.object({ value: z.string(), enabled: z.boolean() }))
    .nullish(),
});
const UserListSchema = z.array(UserSchema);

const RequestedUserSchema = z
  .object({ id: z.string().nullish(), userName: z.string().nullish() })
  .nullish();

const MovieRequestSchema = z.object({
  id: z.number().int().positive(),
  theMovieDbId: z.number().int().positive(),
  title: z.string().nullish(),
  posterPath: OptionalString,
  releaseDate: OptionalString,
  requestedDate: OptionalString,
  approved: OptionalBool,
  available: OptionalBool,
  denied: OptionalBool,
  requestedUser: RequestedUserSchema,
});
const MovieRequestListSchema = z.array(MovieRequestSchema);

const EpisodeSchema = z.object({
  episodeNumber: z.number().int().nonnegative().nullish(),
  available: OptionalBool,
});
const SeasonRequestSchema = z.object({
  seasonNumber: z.number().int().nonnegative(),
  episodes: z.array(EpisodeSchema).nullish(),
});
const ChildRequestSchema = z.object({
  id: z.number().int().positive(),
  requestedDate: OptionalString,
  approved: OptionalBool,
  available: OptionalBool,
  denied: OptionalBool,
  requestedUser: RequestedUserSchema,
  seasonRequests: z.array(SeasonRequestSchema).nullish(),
});
const TvRequestSchema = z.object({
  id: z.number().int().positive(),
  externalProviderId: z.number().int().positive(),
  title: z.string().nullish(),
  posterPath: OptionalString,
  releaseDate: OptionalString,
  childRequests: z.array(ChildRequestSchema).nullish(),
});
const TvRequestListSchema = z.array(TvRequestSchema);

const CreateResultSchema = z.object({
  result: z.boolean().nullish(),
  isError: z.boolean().nullish(),
  message: OptionalString,
  errorMessage: OptionalString,
  errorCode: OptionalString,
  requestId: z.number().int().nonnegative().nullish(),
});

const RemainingSchema = z.object({
  hasLimit: z.boolean(),
  limit: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
});

/** Movie rows from the popular/upcoming/top-rated endpoints. */
const DiscoverMovieSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  overview: OptionalString,
  releaseDate: OptionalString,
  posterPath: OptionalString,
  backdropPath: OptionalString,
  voteAverage: z.number().nullish(),
  approved: OptionalBool,
  requested: OptionalBool,
  available: OptionalBool,
});
const DiscoverMovieListSchema = z.array(DiscoverMovieSchema);

/** TV rows from the popular/trending endpoints; `rating` is a string. */
const DiscoverTvSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  overview: OptionalString,
  firstAired: OptionalString,
  posterPath: OptionalString,
  backdropPath: OptionalString,
  rating: OptionalString,
  approved: OptionalBool,
  requested: OptionalBool,
  available: OptionalBool,
  partlyAvailable: OptionalBool,
});
const DiscoverTvListSchema = z.array(DiscoverTvSchema);

/** `POST /api/v2/Search/multi/{term}` rows. `id` is the TMDb id as a string. */
const MultiSearchRowSchema = z.object({
  id: z.string().min(1),
  mediaType: z.string(),
  title: z.string().min(1),
  poster: OptionalString,
  overview: OptionalString,
});
const MultiSearchListSchema = z.array(MultiSearchRowSchema);

const MovieDetailSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  tagline: OptionalString,
  overview: OptionalString,
  releaseDate: OptionalString,
  runtime: z.number().nullish(),
  voteAverage: z.number().nullish(),
  posterPath: OptionalString,
  backdropPath: OptionalString,
  genres: z.array(z.object({ name: z.string() })).nullish(),
  status: OptionalString,
  approved: OptionalBool,
  requested: OptionalBool,
  available: OptionalBool,
});

const TvDetailSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  tagline: OptionalString,
  overview: OptionalString,
  firstAired: OptionalString,
  rating: OptionalString,
  banner: OptionalString,
  genres: z.array(z.object({ name: z.string() })).nullish(),
  status: OptionalString,
  approved: OptionalBool,
  requested: OptionalBool,
  available: OptionalBool,
  partlyAvailable: OptionalBool,
  seasonRequests: z
    .array(
      z.object({
        seasonNumber: z.number().int().nonnegative(),
        overview: OptionalString,
        episodes: z
          .array(
            z.object({
              episodeNumber: z.number().int().nonnegative(),
              airDate: OptionalString,
              available: OptionalBool,
              approved: OptionalBool,
              requested: OptionalBool,
            }),
          )
          .nullish(),
      }),
    )
    .nullish(),
});

const IssueStatusSchema = z.union([z.number().int(), z.string()]);
const IssueRowSchema = z.object({
  id: z.number().int().positive(),
  title: OptionalString,
  requestType: z.union([z.number().int(), z.string()]).nullish(),
  providerId: OptionalString,
  subject: OptionalString,
  description: OptionalString,
  issueCategoryId: z.number().int().nullish(),
  issueCategory: z.object({ value: OptionalString }).nullish(),
  status: IssueStatusSchema.nullish(),
  createdDate: OptionalString,
  userReportedId: OptionalString,
  userReported: z.object({ userName: OptionalString }).nullish(),
});
const IssueListSchema = z.array(IssueRowSchema);
const IssueCategoryListSchema = z.array(
  z.object({ id: z.number().int(), value: z.string().min(1) }),
);
const IssueCommentRowSchema = z.object({
  id: z.number().int(),
  comment: OptionalString,
  date: OptionalString,
  username: OptionalString,
  userId: OptionalString,
  adminComment: OptionalBool,
});
const IssueCommentListSchema = z.array(IssueCommentRowSchema);
const IssueCommentCreatedSchema = z
  .object({ id: z.number().int(), comment: OptionalString, date: OptionalString })
  .nullable();

export interface OmbiUser {
  readonly id: string;
  readonly userName: string;
  /** Ombi display alias; comments show `alias ?? userName`. */
  readonly alias: string | null;
  readonly email: string | null;
  /** Ombi's `UserType`: 1 local, 2 Plex, 3 Emby, 4 Emby Connect, 5 Jellyfin. */
  readonly userType: number | null;
  /** The media-server account id Ombi imported this user from (Plex or Jellyfin id). */
  readonly providerUserId: string | null;
  /** True when the Ombi user holds the `Admin` claim. */
  readonly isAdmin: boolean;
}

/** Ombi's `RequestType` enum: TvShow 0, Movie 1, Album 2. */
export type OmbiIssueMediaType = 'movie' | 'tv' | 'other';

export interface OmbiIssue {
  readonly id: number;
  readonly title: string;
  readonly mediaType: OmbiIssueMediaType;
  /** TMDb id as Ombi stores it (a string). */
  readonly providerId: string | null;
  readonly subject: string;
  readonly description: string;
  readonly categoryId: number | null;
  readonly categoryName: string | null;
  readonly status: 'open' | 'resolved';
  readonly createdAt: string;
  readonly reporterId: string | null;
  readonly reporterName: string | null;
}

export interface OmbiIssueCategory {
  readonly id: number;
  readonly value: string;
}

export interface OmbiIssueComment {
  readonly id: string;
  readonly body: string;
  readonly authorName: string | null;
  readonly isStaff: boolean;
  readonly mine: boolean;
  readonly createdAt: string;
}

export interface OmbiIssueThread {
  readonly issue: OmbiIssue;
  readonly comments: OmbiIssueComment[];
}

export interface OmbiCreateIssueInput {
  readonly mediaType: 'movie' | 'tv';
  readonly tmdbId: number;
  readonly title: string;
  readonly subject: string;
  readonly description: string;
  readonly categoryId: number;
}

export type OmbiIssueErrorCode = 'not_found' | 'not_linked';

/** A refusal the caller can show: the issue is not visible to this user, or the user has no Ombi account. */
export class OmbiIssueError extends Error {
  constructor(
    readonly code: OmbiIssueErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OmbiIssueError';
  }
}

export type OmbiUserLookup =
  | { readonly kind: 'linked'; readonly user: OmbiUser }
  | { readonly kind: 'missing' }
  /** The matching Ombi user is an administrator and the Home Lobby user is not. */
  | { readonly kind: 'admin_blocked' };

export interface OmbiRequest {
  /** Ombi's own id: the movie request id, or the TV child request id. */
  readonly id: number;
  readonly mediaType: MediaRequestType;
  readonly tmdbId: number;
  readonly title: string;
  readonly posterUrl: string | null;
  readonly releaseDate: string | null;
  readonly requestedAt: string;
  readonly ownerId: string | null;
  readonly ownerName: string | null;
  readonly approved: boolean;
  readonly available: boolean;
  readonly denied: boolean;
  /** TV only: some, not all, episodes are in. */
  readonly partlyAvailable: boolean;
  readonly seasons: readonly number[];
}

export type OmbiCreateOutcome =
  | { readonly ok: true; readonly requestId: number | null }
  | {
      readonly ok: false;
      readonly code: 'already_requested' | 'quota_exceeded' | 'rejected';
      readonly message: string;
    };

export interface OmbiQuota {
  readonly hasLimit: boolean;
  readonly limit: number;
  readonly remaining: number;
}

export interface OmbiDiscoverResult {
  readonly items: SeerrMediaItem[];
  /** True when the endpoint returned a full block, so a next page may exist. */
  readonly hasMore: boolean;
}

export interface OmbiClient {
  readonly isConfigured: boolean;
  health(): Promise<boolean>;
  /** Admin-principal call: every Ombi user. Cached for a minute. */
  listUsers(): Promise<OmbiUser[]>;
  /**
   * Maps a Home Lobby user to the Ombi user imported from the same media-server account: Plex by
   * Plex id, Jellyfin by Jellyfin id, Emby by Emby id. A name is never enough, so other sign-in methods are not linked.
   */
  lookupUser(user: AuthUser): Promise<OmbiUserLookup>;
  discover(
    userName: string | null,
    params: { readonly feed: MediaFeed; readonly query?: string; readonly page?: number },
  ): Promise<OmbiDiscoverResult>;
  getDetail(
    userName: string | null,
    mediaType: MediaRequestType,
    tmdbId: number,
  ): Promise<SeerrMediaDetail | null>;
  requestMovie(userName: string, tmdbId: number): Promise<OmbiCreateOutcome>;
  /** `'all'` or a list of season numbers. */
  requestTv(
    userName: string,
    tmdbId: number,
    seasons: 'all' | readonly number[],
  ): Promise<OmbiCreateOutcome>;
  /** Requests newest first. `userName` null lists every user's (admin principal). */
  listRequests(userName: string | null): Promise<OmbiRequest[]>;
  /** Cancels one request; always runs as the admin principal, so the caller checks ownership first. */
  deleteRequest(mediaType: MediaRequestType, id: number): Promise<void>;
  remaining(userName: string, mediaType: MediaRequestType): Promise<OmbiQuota>;
  issueCategories(): Promise<OmbiIssueCategory[]>;
  /**
   * Issues newest first. Ombi lists every user's issues whoever asks, so non-admins are filtered to the
   * issues they reported; `allUsers` only widens the list for an admin.
   */
  listIssues(user: AuthUser, opts: { readonly allUsers: boolean }): Promise<OmbiIssue[]>;
  /** Files an issue as the user's linked Ombi account; returns the new id. Throws `OmbiIssueError` if not linked. */
  createIssue(user: AuthUser, input: OmbiCreateIssueInput): Promise<number | null>;
  /** The issue and its comments; throws `OmbiIssueError('not_found')` for an issue the user may not see. */
  getIssue(user: AuthUser, id: number): Promise<OmbiIssueThread>;
  commentIssue(user: AuthUser, id: number, body: string): Promise<OmbiIssueComment>;
  setIssueStatus(user: AuthUser, id: number, status: 'open' | 'resolved'): Promise<OmbiIssueThread>;
}

/** An upstream failure. The message never carries the URL, the key or the upstream body. */
export class OmbiError extends UpstreamError {
  constructor(message: string, status: number | null = null) {
    super(message, status, 'Ombi');
    this.name = 'OmbiError';
  }
}

export const OMBI_PROBE = {
  path: '/api/v1/Identity/Users',
  headers: (values: Readonly<Record<string, string>>): Readonly<Record<string, string>> => ({
    ApiKey: values['OMBI_API_KEY'] ?? '',
  }),
} as const;

export interface CreateOmbiClientOptions {
  /** Already SSRF-validated, no trailing slash; '' means not configured. */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}

function posterUrl(path: string | null | undefined): string | null {
  return path ? `${TMDB_POSTER_BASE}${path.startsWith('/') ? path : `/${path}`}` : null;
}

function backdropUrl(path: string | null | undefined): string | null {
  return path ? `${TMDB_BACKDROP_BASE}${path.startsWith('/') ? path : `/${path}`}` : null;
}

function availability(flags: {
  readonly available?: boolean | null | undefined;
  readonly approved?: boolean | null | undefined;
  readonly requested?: boolean | null | undefined;
  readonly partlyAvailable?: boolean | null | undefined;
}): MediaAvailabilityStatus {
  if (flags.available === true) return 'available';
  if (flags.partlyAvailable === true) return 'partially_available';
  if (flags.approved === true) return 'processing';
  if (flags.requested === true) return 'pending';
  return 'unknown';
}

function dateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  const day = value.slice(0, 10);
  // Ombi uses 0001-01-01 for "no date".
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !day.startsWith('0001') ? day : null;
}

function parseRating(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function safeRefusal(message: string | null | undefined, fallback: string): string {
  const cleaned = (message ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_REFUSAL_LENGTH);
  return cleaned.length > 0 ? cleaned : fallback;
}

const OMBI_USER_TYPE_PLEX = 2;
const OMBI_USER_TYPE_EMBY = 3;
const OMBI_USER_TYPE_JELLYFIN = 5;

function normalizeProviderId(id: string): string {
  return id.replace(/-/g, '').trim().toLowerCase();
}

/**
 * The media-server account a Home Lobby user signed in with, in Ombi's terms; null for sign-in
 * methods that carry no such account (OIDC, local credentials), which are never linked.
 */
function ombiProviderIdentity(user: AuthUser): { readonly userType: number; readonly id: string } | null {
  if (user.authProvider === 'plex' && user.plexUserId) {
    return { userType: OMBI_USER_TYPE_PLEX, id: normalizeProviderId(user.plexUserId) };
  }
  if (user.authProvider === 'jellyfin' && user.subject) {
    // Subject is `jellyfin:<serverId>:<userId>`.
    const id = user.subject.split(':')[2];
    if (id) return { userType: OMBI_USER_TYPE_JELLYFIN, id: normalizeProviderId(id) };
  }
  if (user.authProvider === 'emby' && user.subject) {
    // Subject is `emby:<serverId>:<userId>`; Ombi's Emby importer stores the Emby user id as the provider id.
    const id = user.subject.split(':')[2];
    if (id) return { userType: OMBI_USER_TYPE_EMBY, id: normalizeProviderId(id) };
  }
  return null;
}

export function createOmbiClient(options: CreateOmbiClientOptions): OmbiClient {
  const { baseUrl, apiKey } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const isConfigured = baseUrl !== '' && apiKey !== '';
  let directory: { readonly at: number; readonly users: OmbiUser[] } | null = null;

  const upstream = createUpstreamClient({
    label: 'Ombi',
    baseUrl,
    isConfigured: () => isConfigured,
    authHeaders: () => OMBI_PROBE.headers({ OMBI_API_KEY: apiKey }),
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    fetchImpl,
    makeError: (message, status) => new OmbiError(message, status),
  });
  const { readJsonOrThrow: readJson } = upstream;

  async function call(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    init: {
      /** Impersonated Ombi user; omit for the admin principal. */
      readonly asUser?: string | null;
      readonly body?: unknown;
      readonly timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    const { asUser, ...rest } = init;
    if (asUser === undefined || asUser === null) return upstream.call(method, path, rest);
    if (!HEADER_SAFE.test(asUser)) {
      throw new OmbiError('Ombi user name cannot be sent as a header');
    }
    return upstream.call(method, path, { ...rest, headers: { UserName: asUser } });
  }

  function toOutcome(result: z.infer<typeof CreateResultSchema>): OmbiCreateOutcome {
    const failed = result.isError === true || result.result === false;
    if (!failed) {
      const id = result.requestId ?? 0;
      return { ok: true, requestId: id > 0 ? id : null };
    }
    const code = result.errorCode ?? '';
    const text = result.errorMessage ?? result.message ?? '';
    if (code === 'AlreadyRequested' || /already (been )?requested|already have/i.test(text)) {
      return {
        ok: false,
        code: 'already_requested',
        message: safeRefusal(text, 'This has already been requested'),
      };
    }
    if (/quota/i.test(code) || /quota|limit/i.test(text)) {
      return {
        ok: false,
        code: 'quota_exceeded',
        message: safeRefusal(text, 'You have reached your request limit'),
      };
    }
    return {
      ok: false,
      code: 'rejected',
      message: safeRefusal(text, 'Ombi did not accept this request'),
    };
  }

  const toMediaItemFromMovie = (row: z.infer<typeof DiscoverMovieSchema>): SeerrMediaItem => ({
    id: row.id,
    mediaType: 'movie',
    title: row.title,
    overview: row.overview ?? '',
    releaseDate: dateOnly(row.releaseDate),
    posterUrl: posterUrl(row.posterPath),
    backdropUrl: backdropUrl(row.backdropPath),
    voteAverage: row.voteAverage ?? null,
    status: availability(row),
  });

  const toMediaItemFromTv = (row: z.infer<typeof DiscoverTvSchema>): SeerrMediaItem => ({
    id: row.id,
    mediaType: 'tv',
    title: row.title,
    overview: row.overview ?? '',
    releaseDate: dateOnly(row.firstAired),
    posterUrl: posterUrl(row.posterPath),
    backdropUrl: backdropUrl(row.backdropPath),
    voteAverage: parseRating(row.rating),
    status: availability(row),
  });

  async function fetchBlock<T>(
    asUser: string | null,
    path: string,
    schema: z.ZodType<T[], z.ZodTypeDef, unknown>,
  ): Promise<T[]> {
    return readJson(
      await call('GET', path, { asUser, timeoutMs: SEARCH_TIMEOUT_MS }),
      schema,
    );
  }

  function interleave<T>(a: readonly T[], b: readonly T[]): T[] {
    const out: T[] = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i];
      const y = b[i];
      if (x !== undefined) out.push(x);
      if (y !== undefined) out.push(y);
    }
    return out;
  }

  async function search(
    asUser: string | null,
    query: string,
    feed: MediaFeed,
  ): Promise<SeerrMediaItem[]> {
    const response = await call('POST', `/api/v2/Search/multi/${encodeURIComponent(query)}`, {
      asUser,
      body: { movies: feed !== 'tv', tvShows: feed !== 'movies', music: false, people: false },
      timeoutMs: SEARCH_TIMEOUT_MS,
    });
    const rows = await readJson(response, MultiSearchListSchema);
    const items: SeerrMediaItem[] = [];
    for (const row of rows) {
      if (row.mediaType !== 'movie' && row.mediaType !== 'tv') continue;
      const id = Number.parseInt(row.id, 10);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      // Movie titles come back as "Title (1999)".
      const year = /\s\((\d{4})\)$/.exec(row.title);
      items.push({
        id,
        mediaType: row.mediaType,
        title: year ? row.title.slice(0, year.index) : row.title,
        overview: row.overview ?? '',
        releaseDate: year?.[1] ? `${year[1]}-01-01` : null,
        posterUrl: posterUrl(row.poster),
        backdropUrl: null,
        voteAverage: null,
        status: 'unknown',
      });
    }
    return items;
  }

  async function discover(
    asUser: string | null,
    params: { readonly feed: MediaFeed; readonly query?: string; readonly page?: number },
  ): Promise<OmbiDiscoverResult> {
    const query = (params.query ?? '').trim();
    const page = params.page && params.page > 0 ? Math.trunc(params.page) : 1;
    if (query.length > 0) {
      // Ombi's multi search is not paged.
      return { items: page === 1 ? await search(asUser, query, params.feed) : [], hasMore: false };
    }
    const block = `${(page - 1) * OMBI_PAGE_SIZE}/${OMBI_PAGE_SIZE}`;
    const movies = async (kind: 'Popular' | 'Upcoming'): Promise<SeerrMediaItem[]> =>
      (await fetchBlock(asUser, `/api/v2/Search/Movie/${kind}/${block}`, DiscoverMovieListSchema)).map(
        toMediaItemFromMovie,
      );
    const shows = async (kind: 'Popular' | 'Trending'): Promise<SeerrMediaItem[]> =>
      (await fetchBlock(asUser, `/api/v2/Search/Tv/${kind}/${block}`, DiscoverTvListSchema)).map(
        toMediaItemFromTv,
      );
    let items: SeerrMediaItem[];
    switch (params.feed) {
      case 'movies':
        items = await movies('Popular');
        break;
      case 'tv':
        items = await shows('Popular');
        break;
      case 'upcoming_movies':
        items = await movies('Upcoming');
        break;
      case 'upcoming_tv':
        // Ombi has no upcoming-shows listing.
        items = [];
        break;
      case 'trending': {
        const [m, t] = await Promise.all([movies('Popular'), shows('Trending')]);
        items = interleave(m, t);
        break;
      }
    }
    return { items, hasMore: items.length >= OMBI_PAGE_SIZE };
  }

  function seasonInfo(
    seasons: NonNullable<z.infer<typeof TvDetailSchema>['seasonRequests']>,
  ): SeerrSeasonInfo[] {
    return seasons.map((season) => {
      const episodes = season.episodes ?? [];
      const inCount = episodes.filter((e) => e.available === true).length;
      let status: MediaAvailabilityStatus = 'unknown';
      if (episodes.length > 0 && inCount === episodes.length) status = 'available';
      else if (inCount > 0) status = 'partially_available';
      else if (episodes.some((e) => e.approved === true)) status = 'processing';
      else if (episodes.some((e) => e.requested === true)) status = 'pending';
      return {
        seasonNumber: season.seasonNumber,
        name: season.seasonNumber === 0 ? 'Specials' : `Season ${season.seasonNumber}`,
        episodeCount: episodes.length,
        airDate: dateOnly(episodes[0]?.airDate),
        status,
      };
    });
  }

  async function getDetail(
    asUser: string | null,
    mediaType: MediaRequestType,
    tmdbId: number,
  ): Promise<SeerrMediaDetail | null> {
    const path =
      mediaType === 'movie' ? `/api/v2/Search/movie/${tmdbId}` : `/api/v2/Search/tv/moviedb/${tmdbId}`;
    const response = await call('GET', path, { asUser, timeoutMs: SEARCH_TIMEOUT_MS });
    if (response.status === 404) return null;
    if (mediaType === 'movie') {
      const row = await readJson(response, MovieDetailSchema);
      return {
        id: row.id,
        mediaType: 'movie',
        title: row.title,
        tagline: row.tagline || null,
        overview: row.overview ?? '',
        releaseDate: dateOnly(row.releaseDate),
        runtime: row.runtime && row.runtime > 0 ? Math.trunc(row.runtime) : null,
        voteAverage: row.voteAverage ?? null,
        posterUrl: posterUrl(row.posterPath),
        backdropUrl: backdropUrl(row.backdropPath),
        genres: (row.genres ?? []).map((g) => g.name),
        status: availability(row),
        status4k: 'unknown',
        releaseStatus: row.status ?? null,
        seasons: [],
      };
    }
    const row = await readJson(response, TvDetailSchema);
    return {
      id: row.id,
      mediaType: 'tv',
      title: row.title,
      tagline: row.tagline || null,
      overview: row.overview ?? '',
      releaseDate: dateOnly(row.firstAired),
      runtime: null,
      voteAverage: parseRating(row.rating),
      posterUrl: null,
      backdropUrl: backdropUrl(row.banner),
      genres: (row.genres ?? []).map((g) => g.name),
      status: availability(row),
      status4k: 'unknown',
      releaseStatus: row.status ?? null,
      seasons: seasonInfo(row.seasonRequests ?? []),
    };
  }

  async function listUsers(): Promise<OmbiUser[]> {
    if (directory && now() - directory.at < USER_DIRECTORY_TTL_MS) return directory.users;
    const rows = await readJson(await call('GET', OMBI_PROBE.path), UserListSchema);
    const users = rows.map(
      (row): OmbiUser => ({
        id: row.id,
        userName: row.userName,
        alias: row.alias?.trim() || null,
        email: row.emailAddress ?? null,
        userType: row.userType ?? null,
        providerUserId: row.providerUserId ?? null,
        isAdmin: (row.claims ?? []).some((c) => c.value === 'Admin' && c.enabled),
      }),
    );
    directory = { at: now(), users };
    return users;
  }

  function toMovieRequest(row: z.infer<typeof MovieRequestSchema>): OmbiRequest {
    return {
      id: row.id,
      mediaType: 'movie',
      tmdbId: row.theMovieDbId,
      title: row.title?.trim() || `Movie ${row.theMovieDbId}`,
      posterUrl: posterUrl(row.posterPath),
      releaseDate: dateOnly(row.releaseDate),
      requestedAt: row.requestedDate ?? '',
      ownerId: row.requestedUser?.id ?? null,
      ownerName: row.requestedUser?.userName ?? null,
      approved: row.approved === true,
      available: row.available === true,
      denied: row.denied === true,
      partlyAvailable: false,
      seasons: [],
    };
  }

  function toTvRequests(row: z.infer<typeof TvRequestSchema>): OmbiRequest[] {
    return (row.childRequests ?? []).map((child) => {
      const episodes = (child.seasonRequests ?? []).flatMap((s) => s.episodes ?? []);
      const inCount = episodes.filter((e) => e.available === true).length;
      const available =
        child.available === true || (episodes.length > 0 && inCount === episodes.length);
      return {
        id: child.id,
        mediaType: 'tv',
        tmdbId: row.externalProviderId,
        title: row.title?.trim() || `Show ${row.externalProviderId}`,
        posterUrl: posterUrl(row.posterPath),
        releaseDate: dateOnly(row.releaseDate),
        requestedAt: child.requestedDate ?? '',
        ownerId: child.requestedUser?.id ?? null,
        ownerName: child.requestedUser?.userName ?? null,
        approved: child.approved === true,
        available,
        denied: child.denied === true,
        partlyAvailable: !available && inCount > 0,
        seasons: (child.seasonRequests ?? []).map((s) => s.seasonNumber),
      };
    });
  }

  async function createTv(
    userName: string,
    tmdbId: number,
    seasons: 'all' | readonly number[],
  ): Promise<OmbiCreateOutcome> {
    let body: Record<string, unknown>;
    if (seasons === 'all') {
      body = { theMovieDbId: tmdbId, languageCode: 'en', requestAll: true };
    } else {
      // Ombi only creates the seasons it is given episodes for, so list each requested season's episodes.
      const detail = await readJson(
        await call('GET', `/api/v2/Search/tv/moviedb/${tmdbId}`, {
          asUser: userName,
          timeoutMs: SEARCH_TIMEOUT_MS,
        }),
        TvDetailSchema,
      );
      const wanted = new Set(seasons);
      const chosen = (detail.seasonRequests ?? [])
        .filter((s) => wanted.has(s.seasonNumber))
        .map((s) => ({
          seasonNumber: s.seasonNumber,
          episodes: (s.episodes ?? []).map((e) => ({ episodeNumber: e.episodeNumber })),
        }));
      if (chosen.length === 0) {
        return { ok: false, code: 'rejected', message: 'None of those seasons exist for this show' };
      }
      body = {
        theMovieDbId: tmdbId,
        languageCode: 'en',
        requestAll: false,
        firstSeason: false,
        latestSeason: false,
        seasons: chosen,
      };
    }
    const response = await call('POST', '/api/v2/Requests/tv', { asUser: userName, body });
    return toOutcome(await readJson(response, CreateResultSchema));
  }

  const NOT_LINKED = 'Your account is not linked to Ombi. Ask an admin to import your account into Ombi.';

  function mapIssue(row: z.infer<typeof IssueRowSchema>, names: ReadonlyMap<string, string>): OmbiIssue {
    const type = typeof row.requestType === 'string' ? row.requestType.toLowerCase() : row.requestType;
    const statusRaw = typeof row.status === 'string' ? row.status.toLowerCase() : row.status;
    return {
      id: row.id,
      title: row.title?.trim() ?? '',
      mediaType: type === 1 || type === 'movie' ? 'movie' : type === 0 || type === 'tvshow' ? 'tv' : 'other',
      providerId: row.providerId?.trim() || null,
      subject: row.subject?.trim() ?? '',
      description: row.description?.trim() ?? '',
      categoryId: row.issueCategoryId ?? null,
      categoryName: row.issueCategory?.value?.trim() || null,
      status: statusRaw === 2 || statusRaw === 'resolved' ? 'resolved' : 'open',
      createdAt: row.createdDate ?? '',
      reporterId: row.userReportedId ?? null,
      reporterName:
        row.userReported?.userName ??
        (row.userReportedId ? (names.get(row.userReportedId) ?? null) : null),
    };
  }

  const isDeleted = (row: z.infer<typeof IssueRowSchema>): boolean =>
    row.status === 3 || (typeof row.status === 'string' && row.status.toLowerCase() === 'deleted');

  async function directoryNames(): Promise<Map<string, string>> {
    return new Map((await listUsers()).map((u) => [u.id, u.userName]));
  }

  /** The Ombi account acting for `user`; null only for an admin with no linked account (admin principal). */
  async function issueActor(user: AuthUser): Promise<OmbiUser | null> {
    const lookup = await api.lookupUser(user);
    if (lookup.kind === 'linked') return lookup.user;
    if (user.role === 'admin') return null;
    throw new OmbiIssueError('not_linked', NOT_LINKED);
  }

  async function requireActor(user: AuthUser): Promise<OmbiUser> {
    const actor = await issueActor(user);
    if (actor === null) throw new OmbiIssueError('not_linked', NOT_LINKED);
    return actor;
  }

  /** Reads one issue by id; Ombi answers 204 or `null` for a missing one. */
  async function fetchIssue(id: number): Promise<z.infer<typeof IssueRowSchema> | null> {
    const response = await call('GET', `/api/v1/Issues/${id}`);
    if (response.status === 204 || response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const row = await readJson(response, IssueRowSchema.nullable());
    return row === null || isDeleted(row) ? null : row;
  }

  async function ownedIssue(
    user: AuthUser,
    actor: OmbiUser | null,
    id: number,
  ): Promise<z.infer<typeof IssueRowSchema>> {
    const row = await fetchIssue(id);
    const visible = row !== null && (user.role === 'admin' || (actor !== null && row.userReportedId === actor.id));
    if (!visible) throw new OmbiIssueError('not_found', 'Issue not found');
    return row;
  }

  async function threadOf(
    actor: OmbiUser | null,
    row: z.infer<typeof IssueRowSchema>,
  ): Promise<OmbiIssueThread> {
    const comments = await readJson(
      await call('GET', `/api/v1/Issues/${row.id}/comments`),
      IssueCommentListSchema,
    );
    const users = await listUsers();
    const names = new Map(users.map((u) => [u.id, u.userName]));
    const actorDisplay = actor ? (actor.alias ?? actor.userName).toLowerCase() : null;
    const uniqueDisplay =
      actorDisplay !== null &&
      users.filter((u) => (u.alias ?? u.userName).toLowerCase() === actorDisplay).length === 1;
    return {
      issue: mapIssue(row, names),
      comments: comments
        .map((c): OmbiIssueComment => {
          const hasUserId = typeof c.userId === 'string' && c.userId.length > 0;
          const mine =
            actor !== null &&
            (hasUserId
              ? c.userId === actor.id
              : uniqueDisplay && c.username?.toLowerCase() === actorDisplay);
          return {
            id: String(c.id),
            body: c.comment ?? '',
            authorName: c.username ?? null,
            isStaff: c.adminComment === true,
            mine,
            createdAt: c.date ?? '',
          };
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    };
  }

  const api: OmbiClient = {
    isConfigured,

    async health() {
      if (!isConfigured) return false;
      try {
        return (await call('GET', '/api/v1/Status/info')).ok;
      } catch (err) {
        if (err instanceof OmbiError) return false;
        throw err;
      }
    },

    listUsers,

    async lookupUser(user) {
      const wanted = ombiProviderIdentity(user);
      if (wanted === null) return { kind: 'missing' };
      const matches = (await listUsers()).filter(
        (u) =>
          u.userType === wanted.userType &&
          u.providerUserId !== null &&
          normalizeProviderId(u.providerUserId) === wanted.id,
      );
      // Two Ombi users claiming one media-server account is ambiguous: link neither.
      const match = matches.length === 1 ? matches[0] : undefined;
      if (!match) return { kind: 'missing' };
      if (match.isAdmin && user.role !== 'admin') return { kind: 'admin_blocked' };
      return { kind: 'linked', user: match };
    },

    discover,
    getDetail,

    async requestMovie(userName, tmdbId) {
      const response = await call('POST', '/api/v1/Request/movie', {
        asUser: userName,
        body: { theMovieDbId: tmdbId, languageCode: 'en', is4kRequest: false },
      });
      return toOutcome(await readJson(response, CreateResultSchema));
    },

    requestTv: createTv,

    async listRequests(userName) {
      const [movies, shows] = await Promise.all([
        readJson(
          await call('GET', '/api/v1/Request/movie', { asUser: userName }),
          MovieRequestListSchema,
        ),
        readJson(await call('GET', '/api/v1/Request/tv', { asUser: userName }), TvRequestListSchema),
      ]);
      // Ombi lists every user's requests whoever asks, so scope to the owner here.
      const wanted = userName?.toLowerCase() ?? null;
      const all = [...movies.map(toMovieRequest), ...shows.flatMap(toTvRequests)];
      return all
        .filter((r) => wanted === null || r.ownerName?.toLowerCase() === wanted)
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
    },

    async deleteRequest(mediaType, id) {
      const path = mediaType === 'movie' ? `/api/v1/Request/movie/${id}` : `/api/v1/Request/tv/child/${id}`;
      const response = await call('DELETE', path);
      if (!response.ok && response.status !== 404) {
        throw new OmbiError(`Ombi returned HTTP ${response.status}`, response.status);
      }
    },

    async remaining(userName, mediaType) {
      const response = await call(
        'GET',
        `/api/v1/Request/${mediaType === 'movie' ? 'movie' : 'tv'}/remaining`,
        { asUser: userName },
      );
      return readJson(response, RemainingSchema);
    },

    async issueCategories() {
      return readJson(await call('GET', '/api/v1/Issues/categories'), IssueCategoryListSchema);
    },

    async listIssues(user, opts) {
      const all = opts.allUsers && user.role === 'admin';
      let actor: OmbiUser | null = null;
      if (!all) {
        try {
          actor = await issueActor(user);
        } catch (err) {
          if (err instanceof OmbiIssueError) return [];
          throw err;
        }
      }
      const rows = await readJson(await call('GET', '/api/v1/Issues'), IssueListSchema);
      const names = await directoryNames();
      return rows
        .filter((r) => !isDeleted(r))
        .filter((r) => all || (actor !== null && r.userReportedId === actor.id))
        .map((r) => mapIssue(r, names))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async createIssue(user, input) {
      const actor = await requireActor(user);
      const response = await call('POST', '/api/v1/Issues', {
        asUser: actor.userName,
        body: {
          title: input.title,
          requestType: input.mediaType === 'movie' ? 1 : 0,
          providerId: String(input.tmdbId),
          subject: input.subject,
          description: input.description,
          issueCategoryId: input.categoryId,
          status: 0,
        },
      });
      const id = await readJson(response, z.number().int());
      return id !== null && id > 0 ? id : null;
    },

    async getIssue(user, id) {
      const actor = await issueActor(user);
      return threadOf(actor, await ownedIssue(user, actor, id));
    },

    async commentIssue(user, id, body) {
      const actor = await requireActor(user);
      await ownedIssue(user, actor, id);
      const created = await readJson(
        await call('POST', '/api/v1/Issues/comments', {
          asUser: actor.userName,
          body: { issueId: id, comment: body },
        }),
        IssueCommentCreatedSchema,
      );
      if (created === null) throw new OmbiIssueError('not_found', 'Issue not found');
      return {
        id: String(created.id),
        body: created.comment ?? body,
        authorName: actor.alias ?? actor.userName,
        isStaff: actor.isAdmin,
        mine: true,
        createdAt: created.date ?? new Date().toISOString(),
      };
    },

    async setIssueStatus(user, id, status) {
      const actor = await issueActor(user);
      const row = await ownedIssue(user, actor, id);
      const changed = await readJson(
        await call('POST', '/api/v1/Issues/status', {
          ...(actor ? { asUser: actor.userName } : {}),
          body: { issueId: id, status: status === 'resolved' ? 2 : 0 },
        }),
        z.boolean(),
      );
      if (changed !== true) throw new OmbiIssueError('not_found', 'Issue not found');
      return threadOf(actor, { ...row, status: status === 'resolved' ? 2 : 0 });
    },
  };
  return api;
}
