import type {
  AuthUser,
  MediaBackendViewerCapabilities,
  MediaFeed,
  MediaRequestOptions,
  MediaRequestType,
  SeerrDiscoverResponse,
  SeerrNetwork,
} from '@homelobby/shared';
import type { AppConfig } from '../../config.js';
import type { AccountLinkResult, MediaRequestProvider } from '../types.js';

export interface SeerrDiscoverParams {
  readonly feed: MediaFeed;
  readonly query?: string;
  readonly page?: number;
}

export interface SeerrRequestOptionsInput {
  readonly mediaType: MediaRequestType;
  readonly tmdbId: number;
  readonly serverId?: number;
  readonly is4k?: boolean;
  readonly homeLobbyUsers?: ReadonlyArray<AuthUser>;
}

export interface SeerrClient extends MediaRequestProvider {
  ensureAccount(user: AuthUser): Promise<AccountLinkResult>;
  discover(params: SeerrDiscoverParams): Promise<SeerrDiscoverResponse>;
  getViewer4kCapabilities(user: AuthUser): Promise<MediaBackendViewerCapabilities>;
  getRequestOptions(user: AuthUser, input: SeerrRequestOptionsInput): Promise<MediaRequestOptions>;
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

export class SeerrStudioNotAllowedError extends Error {
  constructor(id: number) {
    super(`Studio ${id} is not an allowed discover studio`);
    this.name = 'SeerrStudioNotAllowedError';
  }
}

export class SeerrNetworkNotAllowedError extends Error {
  constructor(id: number) {
    super(`Network ${id} is not an allowed discover network`);
    this.name = 'SeerrNetworkNotAllowedError';
  }
}

export interface RawSeerrSeasonStatus {
  readonly seasonNumber?: number;
  readonly status?: number;
}

export interface RawSeerrMediaInfo {
  readonly id?: number;
  readonly status?: number;
  readonly status4k?: number;
  readonly seasons?: RawSeerrSeasonStatus[];
  /** Only on a single title's payload; the entries carry no `media` of their own. */
  readonly requests?: RawSeerrRequestItem[];
}

export interface RawSeerrResult {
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

export interface RawSeerrGenre {
  readonly id?: number;
  readonly name?: string;
}

export interface RawSeerrSeason {
  readonly seasonNumber?: number;
  readonly name?: string;
  readonly episodeCount?: number;
  readonly airDate?: string | null;
}

export interface RawSeerrCastEntry {
  readonly id?: number;
  readonly name?: string;
  readonly character?: string | null;
  readonly profilePath?: string | null;
}

export interface RawSeerrRelatedVideo {
  readonly site?: string;
  readonly type?: string;
  readonly key?: string;
}

export interface RawSeerrKeyword {
  readonly id?: number;
  readonly name?: string;
}

export interface RawSeerrDetailPayload {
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
  readonly keywords?:
    | RawSeerrKeyword[]
    | { readonly results?: RawSeerrKeyword[]; readonly keywords?: RawSeerrKeyword[] }
    | null;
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

export interface RawSeerrPersonPayload {
  readonly id?: number;
  readonly name?: string;
  readonly biography?: string | null;
  readonly birthday?: string | null;
  readonly deathday?: string | null;
  readonly placeOfBirth?: string | null;
  readonly profilePath?: string | null;
  readonly knownForDepartment?: string | null;
}

export interface RawSeerrCreditEntry extends RawSeerrResult {
  readonly popularity?: number;
  readonly character?: string | null;
}

export interface RawSeerrCrewEntry extends RawSeerrCreditEntry {
  readonly job?: string;
  readonly department?: string;
}

export interface RawSeerrCombinedCredits {
  readonly cast?: RawSeerrCreditEntry[];
  readonly crew?: RawSeerrCrewEntry[];
}

export interface RawSeerrSearchPerson {
  readonly id?: number;
  readonly mediaType?: string;
  readonly name?: string;
  readonly profilePath?: string | null;
  readonly knownForDepartment?: string | null;
  readonly knownFor?: RawSeerrResult[];
}

export interface RawSeerrCollectionPayload {
  readonly id?: number;
  readonly name?: string;
  readonly overview?: string | null;
  readonly posterPath?: string | null;
  readonly backdropPath?: string | null;
  readonly parts?: RawSeerrResult[];
}

export interface RawSeerrNetworkPayload {
  readonly id?: number;
  readonly name?: string;
  readonly logoPath?: string | null;
}

export interface RawSeerrDiscoverPayload {
  readonly network?: RawSeerrNetworkPayload;
  readonly studio?: RawSeerrNetworkPayload;
  readonly page?: number;
  readonly totalPages?: number;
  readonly results?: RawSeerrResult[];
}

export interface RawSeerrUser {
  readonly id?: number;
  readonly plexId?: number | string | null;
  readonly plexUsername?: string | null;
  readonly jellyfinUserId?: string | null;
  readonly username?: string | null;
  readonly displayName?: string | null;
  readonly email?: string | null;
  readonly permissions?: number;
}

export interface RawSeerrArrServer {
  readonly id?: number;
  readonly is4k?: boolean;
}

/**
 * Shape returned by Seerr `GET /api/v1/service/radarr` and `GET /api/v1/service/sonarr`.
 * Source: `seerr-team/seerr` (`server/routes/service.ts`).
 */
export interface RawSeerrServiceServer {
  readonly id?: number;
  readonly name?: string;
  readonly is4k?: boolean;
  readonly isDefault?: boolean;
  readonly activeDirectory?: string | null;
  readonly activeProfileId?: number | null;
  readonly activeAnimeProfileId?: number | null;
  readonly activeAnimeDirectory?: string | null;
  readonly activeLanguageProfileId?: number | null;
  readonly activeAnimeLanguageProfileId?: number | null;
  readonly activeTags?: number[] | null;
  readonly activeAnimeTags?: number[] | null;
}

export interface RawSeerrServiceProfile {
  readonly id?: number;
  readonly name?: string;
}

export interface RawSeerrServiceRootFolder {
  readonly id?: number;
  readonly path?: string;
  readonly freeSpace?: number | null;
  readonly totalSpace?: number | null;
}

export interface RawSeerrServiceTag {
  readonly id?: number;
  readonly label?: string;
}

/**
 * Shape returned by Seerr `GET /api/v1/service/radarr/:id` and `GET /api/v1/service/sonarr/:id`.
 * Source: `seerr-team/seerr` (`server/routes/service.ts`).
 */
export interface RawSeerrServiceDetails {
  readonly server?: RawSeerrServiceServer | null;
  readonly profiles?: RawSeerrServiceProfile[] | null;
  readonly rootFolders?: RawSeerrServiceRootFolder[] | null;
  readonly languageProfiles?: RawSeerrServiceProfile[] | null;
  readonly tags?: RawSeerrServiceTag[] | null;
}

export interface RawSeerrRequestMedia {
  readonly tmdbId?: number;
  readonly mediaType?: string;
  readonly status?: number;
  /** Availability of the 4K target; a 4K request is judged by this one. */
  readonly status4k?: number;
  readonly title?: string;
  readonly name?: string;
  readonly posterPath?: string | null;
  readonly releaseDate?: string;
  readonly firstAirDate?: string;
}

export interface RawSeerrRequestSeason {
  readonly seasonNumber?: number;
}

export interface RawSeerrRequestItem {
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

export interface RawSeerrRequestsPayload {
  readonly pageInfo?: {
    readonly results?: number;
  };
  readonly results?: RawSeerrRequestItem[];
}

export interface RawSeerrIssueMedia {
  readonly id?: number;
  readonly tmdbId?: number;
  readonly mediaType?: string;
  readonly title?: string;
  readonly name?: string;
}

export interface RawSeerrIssueItem {
  readonly id?: number;
  readonly issueType?: number;
  readonly status?: number;
  readonly message?: string;
  readonly problemSeason?: number | null;
  readonly problemEpisode?: number | null;
  readonly createdAt?: string;
  readonly createdBy?: RawSeerrUser | null;
  readonly media?: RawSeerrIssueMedia | null;
}

export interface RawSeerrWatchlistItem {
  readonly id?: number;
  readonly ratingKey?: string;
  readonly title?: string;
  readonly mediaType?: string;
  readonly tmdbId?: number;
}

export interface RawSeerrWatchlistPage {
  readonly page?: number;
  readonly totalPages?: number;
  readonly totalResults?: number;
  readonly results?: RawSeerrWatchlistItem[];
}

export interface RawSeerrIssueComment {
  readonly id?: number;
  readonly message?: string;
  readonly createdAt?: string;
  readonly user?: RawSeerrUser | null;
}

export interface RawSeerrIssueDetail extends RawSeerrIssueItem {
  readonly comments?: RawSeerrIssueComment[];
}

export interface RawSeerrIssuesPayload {
  readonly pageInfo?: { readonly pages?: number | null } | null;
  readonly results?: RawSeerrIssueItem[];
}

export interface EntityListCache {
  readonly atMs: number;
  readonly ttlMs: number;
  readonly value: ReadonlyArray<SeerrNetwork>;
}

export interface RawSeerrMainSettings {
  readonly email?: string | null;
}

export interface RawSeerrQuotaBucket {
  readonly days?: number | null;
  readonly limit?: number | null;
  readonly used?: number | null;
  readonly remaining?: number | null;
  readonly restricted?: boolean | null;
}

export interface RawSeerrQuotaResponse {
  readonly movie?: RawSeerrQuotaBucket | null;
  readonly tv?: RawSeerrQuotaBucket | null;
}

export interface RawSeerrRequestPage {
  readonly pageInfo?: { readonly results?: number | null } | null;
}

export interface RawSeerrNotificationSettings {
  readonly emailEnabled?: boolean;
  readonly discordEnabled?: boolean;
  readonly discordId?: string | null;
  readonly discordIds?: string | null;
  readonly telegramEnabled?: boolean;
  readonly webPushEnabled?: boolean;
  readonly notificationTypes?: Record<string, unknown> | null;
  readonly [key: string]: unknown;
}
