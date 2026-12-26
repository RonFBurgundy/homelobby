import type {
  AuthUser,
  CreateMediaRequest,
  CreateMediaRequestResponse,
  MediaBackendCapabilities,
  MediaBackendViewerCapabilities,
  MediaRequestOptions,
  MediaRequestType,
  SeerrDiscoverResponse,
  SeerrHomeResponse,
  SeerrMediaDetail,
  SeerrRequestRecord,
  SeerrRequestsListResponse,
  MediaFeed,
} from '@homelobby/shared';

export interface MediaBackendDiscoverParams {
  readonly feed: MediaFeed;
  readonly query?: string;
  readonly page?: number;
}

/**
 * A refusal the requesting user can act on (not linked, already requested, not allowed to cancel).
 * Routes answer it with `status` and `message` verbatim, so the message must be safe to show.
 */
export class MediaBackendRefusal extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'MediaBackendRefusal';
    this.status = status;
    this.code = code;
  }
}

/**
 * A service that takes movie and TV requests for Home Lobby users (Seerr, Ombi, ...). One backend is
 * active at a time: the configured one with the lowest `priority`. It serves browse, detail, request,
 * "my requests" and cancel; every configured backend still feeds the recent-requests list, the
 * availability watcher and the quotas through their own registrations.
 * Adding a backend means writing one of these and registering it from a descriptor's
 * `register.mediaBackends` hook; the routes never change.
 */
export interface MediaRequestBackend {
  /** Slug, unique across the registry. */
  readonly id: string;
  readonly label: string;
  /** Lower wins when several configured backends exist. Ties keep registration order. */
  readonly priority: number;
  readonly capabilities: Readonly<MediaBackendCapabilities>;
  /** Optional: per-viewer capabilities (e.g. 4K movie/TV eligibility). */
  viewerCapabilities?(user: AuthUser): Promise<MediaBackendViewerCapabilities>;
  /** Optional: Seerr-style advanced request options (servers, profiles, root folders, tags, anime defaults). */
  requestOptions?(
    user: AuthUser,
    input: {
      readonly mediaType: MediaRequestType;
      readonly tmdbId: number;
      readonly serverId?: number;
      readonly is4k?: boolean;
      readonly homeLobbyUsers?: ReadonlyArray<AuthUser>;
    },
  ): Promise<MediaRequestOptions>;
  isConfigured(): boolean;
  discover(params: MediaBackendDiscoverParams): Promise<SeerrDiscoverResponse>;
  discoverHome(): Promise<SeerrHomeResponse>;
  getMediaDetail(mediaType: MediaRequestType, mediaId: number): Promise<SeerrMediaDetail | null>;
  /** Throws `MediaBackendRefusal` for a refusal the user should see. */
  createRequest(user: AuthUser, input: CreateMediaRequest): Promise<CreateMediaRequestResponse>;
  listRequests(
    user: AuthUser,
    params?: {
      readonly filter?: string;
      readonly take?: number;
      readonly skip?: number;
      readonly allUsers?: boolean;
    },
  ): Promise<SeerrRequestsListResponse>;
  /** Throws `MediaBackendRefusal` when the user may not cancel it. */
  deleteRequest(user: AuthUser, requestId: number): Promise<{ readonly ok: true }>;
  /** Optional: only backends with `capabilities.editSeasons` implement this. */
  updateRequestSeasons?(
    user: AuthUser,
    requestId: number,
    seasons: ReadonlyArray<number>,
  ): Promise<SeerrRequestRecord>;
  /** Optional: only backends with `capabilities.watchlist` implement these. */
  addToWatchlist?(
    user: AuthUser,
    input: { readonly tmdbId: number; readonly mediaType: MediaRequestType },
  ): Promise<{ readonly ok: true }>;
  removeFromWatchlist?(user: AuthUser, tmdbId: number): Promise<{ readonly ok: true }>;
}

export interface MediaBackendRegistry {
  /** Throws on an invalid slug or a duplicate id. */
  register(backend: MediaRequestBackend): void;
  list(): readonly MediaRequestBackend[];
  get(id: string): MediaRequestBackend | undefined;
  /** The configured backend with the lowest priority, or undefined when none is configured. */
  active(): MediaRequestBackend | undefined;
}
