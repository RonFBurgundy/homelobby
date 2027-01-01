import type {
  MediaAvailabilityStatus,
  MediaBackendViewerCapabilities,
  MediaRequestOptions,
  SeerrRequestStatus,
  ArtistSuggestion,
  AuthUser,
  FavoriteArtistsResponse,
  FavoriteArtistsUpdate,
  FavoriteRatingStatus,
  TrackseerrAutoApprove,
  TrackseerrQuota,
  BookCollectionKind,
  BookCollectionsResponse,
  BookFeed,
  BookFormat,
  BookSearchResponse,
  BookSearchSort,
  BooksListResponse,
  CreateBookRequest,
  CreateMediaRequest,
  CreateMediaRequestResponse,
  CreateMusicPlaylistRequest,
  CreateMusicMixRequest,
  UpdateMusicMixRequest,
  MusicMix,
  MusicMixesResponse,
  MusicMixPreviewResponse,
  MusicMixGenerateResponse,
  MusicMixResultResponse,
  CreateMusicBatchResponse,
  CreateMusicRequest,
  CreateMusicRequestResponse,
  CreateSeerrIssueRequest,
  CreateTrackseerrIssue,
  IssueComment,
  IssueThreadResponse,
  MediaFeed,
  MediaRequestType,
  SeerrMediaItem,
  MusicAccountResponse,
  MusicDetailResponse,
  MusicArtistProfile,
  MusicDiscoverResponse,
  MusicFeed,
  MusicForMeResponse,
  MusicForMeRowPage,
  MusicItemType,
  MusicLayoutResponse,
  MusicPlaylist,
  MusicPlaylistsResponse,
  MusicPlaylistTracksResponse,
  PlexPlaylistItemsResponse,
  PlexPlaylistsResponse,
  MusicRequestsListResponse,
  MusicUnifiedSearchResponse,
  SeerrDiscoverResponse,
  SeerrGenresResponse,
  SeerrNetwork,
  SeerrNetworkMediaResponse,
  SeerrStudio,
  SeerrStudioMediaResponse,
  SeerrDiscoverPrefs,
  SeerrHomeResponse,
  WatchHistoryResponse,
  SeerrIssuesListResponse,
  SeerrCollection,
  SeerrMediaDetail,
  SeerrPersonDetail,
  SeerrRequestRecord,
  SeerrRequestsListResponse,
  SeerrUserNotificationSettings,
  SeerrUserQuotaSummary,
  ShelfmarkStatusResponse,
  TrackseerrConcertLocation,
  TrackseerrConcertsResponse,
  TrackseerrStoreLinksResponse,
  TasteMapWindow,
  TasteMap,
  TasteSettings,
  TasteFeedbackRequest,
  TasteFeedbackResponse,
  TasteFeedbackKind,
  DiscoverItemEventKind,
  TrackseerrIssueItem,
  TrackseerrIssuesResponse,
  TrackseerrNotificationChannelItem,
  TrackseerrNotificationInboxResponse,
  TrackseerrNotificationPrefItem,
  TrackseerrPlaceSuggestion,
  TrackseerrListensResponse,
  TrackseerrScrobbleConfig,
  TrackseerrScrobbleConfigUpdate,
  UpdateMusicLayoutRequest,
  UserStatsResponse,
} from '@homelobby/shared';
import type { SeerrViewerRequest } from './seerr/requests.js';

export type AccountLinkStatus = 'linked' | 'created' | 'missing' | 'unavailable' | 'failed';

/** Which artist to profile: the catalogue (discovery) id or the user's library artist id. */
export type MusicArtistProfileTarget =
  | { readonly discoveryId: string }
  | { readonly libraryArtistId: string };

export interface AccountLinkResult {
  readonly service: string;
  readonly status: AccountLinkStatus;
  readonly detail?: string;
  /** Upstream account this user maps to; persisted in the identity map when linked/created. */
  readonly identity?: {
    readonly externalId: string;
    readonly username?: string;
    readonly email?: string;
  };
}

export interface AccountLinker {
  readonly service: string;
  ensureAccount(user: AuthUser): Promise<AccountLinkResult>;
}

export type ProviderCapability =
  | 'book_library'
  | 'media_requests'
  | 'music_requests'
  | 'book_metadata'
  | 'book_requests'
  | 'stats';

export interface ProviderSummary {
  readonly id: string;
  readonly name: string;
  readonly capability: ProviderCapability;
  readonly configured: boolean;
}

export interface ListBooksParams {
  readonly feed: BookFeed;
  readonly query?: string;
  readonly offset?: number;
}

export type BookCoverSize = 'thumb' | 'full';
export type CalibreThumbnailStatus = 'enabled' | 'disabled' | 'unknown';

export interface BookCoverPayload {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly etag?: string;
  readonly lastModified?: string;
}

export interface BookDownloadPayload {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly filename: string;
}

export interface BookLibraryProvider {
  readonly isConfigured: boolean;
  listBooks(params: ListBooksParams): Promise<BooksListResponse>;
  fetchCover(bookId: number, size?: BookCoverSize): Promise<BookCoverPayload | null>;
  thumbnailStatus?(): CalibreThumbnailStatus;
  fetchDownload(bookId: number, format: BookFormat): Promise<BookDownloadPayload | null>;
  listCollections?(): Promise<BookCollectionsResponse>;
  listCollectionBooks?(
    kind: BookCollectionKind,
    id: string,
    offset?: number,
  ): Promise<BooksListResponse>;
}

export interface MediaDiscoverParams {
  readonly feed: MediaFeed;
  readonly query?: string;
  readonly page?: number;
}

/** Admin-scope view of one Seerr request, used by the status watcher. Never sent to clients. */
export interface SeerrWatchedRequest {
  readonly requestId: number;
  /** Null when Seerr's list omits it; call `resolveTitle` (one detail lookup) only when needed. */
  readonly title: string | null;
  readonly resolveTitle?: () => Promise<string>;
  readonly status: SeerrRequestStatus;
  readonly mediaStatus: MediaAvailabilityStatus;
  readonly seerrUserId: number | null;
  readonly plexId: string | null;
  readonly username: string | null;
  readonly email: string | null;
  readonly updatedAt: string;
}

/** One person hit returned by a media backend's people search. */
export interface MediaBackendPersonSearchHit {
  readonly id: number;
  readonly name: string;
  readonly profileUrl: string | null;
  readonly knownForDepartment: string | null;
  readonly knownFor: readonly string[];
}

export interface MediaBackendPersonCastCredit extends SeerrMediaItem {
  readonly character?: string | null;
}

export interface MediaBackendPersonCrewCredit extends SeerrMediaItem {
  readonly job: string;
  readonly jobTitle?: string | null;
}

export interface MediaBackendPersonCredits {
  readonly person: SeerrPersonDetail;
  readonly cast: ReadonlyArray<MediaBackendPersonCastCredit>;
  readonly crew: ReadonlyArray<MediaBackendPersonCrewCredit>;
}

export interface MediaRequestProvider {
  readonly isConfigured: boolean;
  ensureAccount?(user: AuthUser): Promise<AccountLinkResult>;
  getViewer4kCapabilities?(user: AuthUser): Promise<MediaBackendViewerCapabilities>;
  getRequestOptions?(
    user: AuthUser,
    input: {
      readonly mediaType: MediaRequestType;
      readonly tmdbId: number;
      readonly serverId?: number;
      readonly is4k?: boolean;
    },
  ): Promise<MediaRequestOptions>;
  discover(params: MediaDiscoverParams): Promise<SeerrDiscoverResponse>;
  discoverHome(): Promise<SeerrHomeResponse>;
  getMediaDetail(mediaType: MediaRequestType, mediaId: number): Promise<SeerrMediaDetail | null>;
  getMediaSummary?(mediaType: MediaRequestType, mediaId: number): Promise<SeerrMediaDetail | null>;
  /** Titles similar to one movie/show (page 1 of Seerr's recommendations), with popularity. */
  listRecommendations(mediaType: MediaRequestType, tmdbId: number): Promise<SeerrRecommendation[]>;
  getPersonDetail(personId: number): Promise<SeerrPersonDetail | null>;
  getPersonCredits?(personId: number): Promise<MediaBackendPersonCredits | null>;
  searchPeople?(query: string): Promise<MediaBackendPersonSearchHit[]>;
  getCollection(collectionId: number): Promise<SeerrCollection | null>;
  createRequest(
    user: AuthUser,
    input: CreateMediaRequest,
  ): Promise<CreateMediaRequestResponse>;
  listRequests(
    user: AuthUser,
    params?: {
      readonly filter?: string;
      readonly take?: number;
      readonly skip?: number;
      readonly allUsers?: boolean;
    },
  ): Promise<SeerrRequestsListResponse>;
  /** Internal (not an API shape): most recently modified requests across all users, one upstream call. */
  listRequestsForWatch(take: number): Promise<SeerrWatchedRequest[]>;
  /** The viewer's own open requests for one title. */
  listViewerRequests?(
    user: AuthUser,
    mediaType: MediaRequestType,
    mediaId: number,
  ): Promise<SeerrViewerRequest[]>;
  deleteRequest(user: AuthUser, requestId: number): Promise<{ readonly ok: true }>;
  updateRequestSeasons(
    user: AuthUser,
    requestId: number,
    seasons: ReadonlyArray<number>,
  ): Promise<SeerrRequestRecord>;
  listGenres(mediaType: MediaRequestType): Promise<SeerrGenresResponse>;
  listNetworks(): Promise<SeerrNetwork[]>;
  discoverNetwork(id: number, page: number): Promise<SeerrNetworkMediaResponse>;
  listStudios(): Promise<SeerrStudio[]>;
  discoverStudio(id: number, page: number): Promise<SeerrStudioMediaResponse>;
  discoverByGenre(
    mediaType: MediaRequestType,
    genreId: number,
    page?: number,
  ): Promise<SeerrDiscoverResponse>;
  /** `allUsers` is honoured for admins only; everyone else always gets their own issues. */
  listMyIssues(user: AuthUser, opts?: { readonly allUsers?: boolean }): Promise<SeerrIssuesListResponse>;
  listWatchlistEntries(
    user: AuthUser,
  ): Promise<
    readonly {
      readonly mediaType: MediaRequestType;
      readonly tmdbId: number;
      readonly title: string;
    }[]
  >;
  createIssue(
    user: AuthUser,
    input: CreateSeerrIssueRequest,
  ): Promise<{ readonly ok: true; readonly issueId: number | null }>;
  getIssueThread(user: AuthUser, issueId: number): Promise<IssueThreadResponse>;
  addIssueComment(user: AuthUser, issueId: number, body: string): Promise<IssueComment>;
  setIssueStatus(
    user: AuthUser,
    issueId: number,
    status: 'open' | 'resolved',
  ): Promise<IssueThreadResponse>;
  getUserQuotaAndNotifications(user: AuthUser): Promise<{
    readonly quota: SeerrUserQuotaSummary | null;
    readonly notifications: SeerrUserNotificationSettings | null;
  }>;
  updateUserNotifications(
    user: AuthUser,
    patch: Partial<SeerrUserNotificationSettings>,
  ): Promise<SeerrUserNotificationSettings>;
  /** Returns null when the caller has no Seerr account. */
  getDiscoverPrefs(user: AuthUser): Promise<SeerrDiscoverPrefs | null>;
  /** Returns null when the caller has no Seerr account. */
  updateDiscoverPrefs(
    user: AuthUser,
    patch: Partial<SeerrDiscoverPrefs>,
  ): Promise<SeerrDiscoverPrefs | null>;
}

export interface MusicDiscoverParams {
  readonly feed: MusicFeed;
  readonly query?: string;
  readonly type?: MusicItemType;
}

export interface MusicRequestProvider {
  readonly isConfigured: boolean;
  ensureAccount?(user: AuthUser): Promise<AccountLinkResult>;
  discover(user: AuthUser, params: MusicDiscoverParams): Promise<MusicDiscoverResponse>;
  createRequest(
    user: AuthUser,
    input: CreateMusicRequest,
  ): Promise<CreateMusicRequestResponse>;
  createBatchRequest(
    user: AuthUser,
    items: readonly CreateMusicRequest[],
  ): Promise<CreateMusicBatchResponse>;
  discoverForMe(user: AuthUser): Promise<MusicForMeResponse>;
  getForMeRowPage(
    user: AuthUser,
    key: string,
    offset: number,
    limit: number,
  ): Promise<MusicForMeRowPage>;
  getDetail(user: AuthUser, kind: 'album' | 'artist', id: string): Promise<MusicDetailResponse | null>;
  getArtistProfile(user: AuthUser, target: MusicArtistProfileTarget): Promise<MusicArtistProfile | null>;
  listRequests(
    user: AuthUser,
    params?: {
      readonly allUsers?: boolean;
      readonly page?: number;
      readonly pageSize?: number;
    },
  ): Promise<MusicRequestsListResponse>;
  deleteRequest(user: AuthUser, requestId: string): Promise<{ readonly ok: true }>;
  listPlaylists(user: AuthUser): Promise<MusicPlaylistsResponse>;
  getPlaylistTracks(user: AuthUser, playlistId: string): Promise<MusicPlaylistTracksResponse>;
  listPlexPlaylists(user: AuthUser): Promise<PlexPlaylistsResponse>;
  getPlexPlaylistItems(user: AuthUser, ratingKey: string): Promise<PlexPlaylistItemsResponse>;
  listMixes(user: AuthUser): Promise<MusicMixesResponse>;
  createMix(user: AuthUser, input: CreateMusicMixRequest): Promise<MusicMix>;
  updateMix(user: AuthUser, id: string, input: UpdateMusicMixRequest): Promise<MusicMix>;
  deleteMix(user: AuthUser, id: string): Promise<void>;
  previewMix(user: AuthUser, id: string): Promise<MusicMixPreviewResponse>;
  generateMix(user: AuthUser, id: string): Promise<MusicMixGenerateResponse>;
  getMixResult(user: AuthUser, id: string): Promise<MusicMixResultResponse>;
  getAccountSummary(user: AuthUser): Promise<MusicAccountResponse>;
  fetchCover(user: AuthUser, coverPath: string): Promise<BookCoverPayload | null>;
  searchUnified(user: AuthUser, query: string): Promise<MusicUnifiedSearchResponse>;
  getLayout(user: AuthUser): Promise<MusicLayoutResponse>;
  updateLayout(user: AuthUser, input: UpdateMusicLayoutRequest): Promise<MusicLayoutResponse>;
  refreshForMe(user: AuthUser): Promise<{ readonly ok: true }>;
  createPlaylist(user: AuthUser, input: CreateMusicPlaylistRequest): Promise<MusicPlaylist>;
  setPlaylistEnabled(
    user: AuthUser,
    playlistId: string,
    enabled: boolean,
  ): Promise<{ readonly ok: true; readonly enabled: boolean }>;
  deletePlaylist(user: AuthUser, playlistId: string): Promise<{ readonly ok: true }>;
  getScrobbleConfig(
    user?: AuthUser,
    opts?: { readonly signal?: AbortSignal | undefined },
  ): Promise<TrackseerrScrobbleConfig | null>;
  listListens(
    user: AuthUser,
    page: { readonly limit: number; readonly offset: number },
  ): Promise<TrackseerrListensResponse>;
  updateScrobbleConfig(
    patch: TrackseerrScrobbleConfigUpdate,
    user?: AuthUser,
  ): Promise<TrackseerrScrobbleConfig>;
  getAccount(user: AuthUser): Promise<{
    readonly quota: TrackseerrQuota | null;
    readonly autoApprove: TrackseerrAutoApprove | null;
  }>;
  getFavoriteArtists(
    user: AuthUser,
    opts?: { readonly signal?: AbortSignal | undefined },
  ): Promise<FavoriteArtistsResponse>;
  putFavoriteArtists(user: AuthUser, update: FavoriteArtistsUpdate): Promise<FavoriteArtistsResponse>;
  skipOnboarding(user: AuthUser): Promise<FavoriteArtistsResponse>;
  getArtistSuggestions(
    user: AuthUser,
    params: { readonly q?: string; readonly seeds?: readonly string[] },
  ): Promise<ArtistSuggestion[]>;
  getFavoriteRatings(user: AuthUser): Promise<FavoriteRatingStatus[]>;
  getConcertLocation(user?: AuthUser): Promise<TrackseerrConcertLocation | null>;
  updateConcertLocation(
    loc: {
      readonly city: string;
      readonly region?: string | null;
      readonly countryCode?: string | null;
      readonly latitude: number;
      readonly longitude: number;
      readonly radiusKm?: number;
    },
    user?: AuthUser,
  ): Promise<TrackseerrConcertLocation>;
  deleteConcertLocation(user?: AuthUser): Promise<{ readonly ok: true }>;
  searchConcertLocations(query: string, user?: AuthUser): Promise<TrackseerrPlaceSuggestion[]>;
  getNotificationInbox(user?: AuthUser): Promise<TrackseerrNotificationInboxResponse>;
  getNotificationUnreadCount(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly unread: number;
  }>;
  markNotificationRead(id: string, user?: AuthUser): Promise<{ readonly ok: true }>;
  markAllNotificationsRead(user?: AuthUser): Promise<{ readonly ok: true }>;
  deleteNotification(id: string, user?: AuthUser): Promise<{ readonly ok: true }>;
  getNotificationPrefs(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly prefs: TrackseerrNotificationPrefItem[];
  }>;
  updateNotificationPrefs(
    prefs: TrackseerrNotificationPrefItem[],
    user?: AuthUser,
  ): Promise<{ readonly ok: true; readonly prefs: TrackseerrNotificationPrefItem[] }>;
  listNotificationChannels(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly channels: TrackseerrNotificationChannelItem[];
  }>;
  createNotificationChannel(
    payload: {
      readonly name: string;
      readonly type: string;
      readonly config: Record<string, string | boolean | number>;
      readonly events?: string[];
    },
    user?: AuthUser,
  ): Promise<TrackseerrNotificationChannelItem>;
  deleteNotificationChannel(id: string, user?: AuthUser): Promise<{ readonly ok: true }>;
  testNotificationChannel(
    payload: {
      readonly type: string;
      readonly config: Record<string, string | boolean | number>;
    },
    user?: AuthUser,
  ): Promise<{ readonly ok: boolean; readonly message?: string }>;
  getConcertsNearMe(user?: AuthUser): Promise<TrackseerrConcertsResponse>;
  getSavedConcerts(user?: AuthUser): Promise<TrackseerrConcertsResponse>;
  listArtistConcerts(name: string, user?: AuthUser): Promise<TrackseerrConcertsResponse>;
  fetchShowCalendar(
    eventId: string,
    user?: AuthUser,
  ): Promise<{ readonly body: string; readonly filename: string }>;
  getStoreLinks(
    params: {
      readonly artist?: string;
      readonly album?: string;
      readonly releaseGroupMbid?: string;
      readonly artistMbid?: string;
    },
    user?: AuthUser,
  ): Promise<TrackseerrStoreLinksResponse>;
  isTasteAvailableFor(user: AuthUser): boolean;
  getTasteMap(user: AuthUser, window: TasteMapWindow): Promise<TasteMap>;
  getTasteMapTimeline(user: AuthUser): Promise<import('@homelobby/shared').TasteMapTimeline>;
  getTasteSettings(user: AuthUser): Promise<TasteSettings>;
  putTasteGenres(
    user: AuthUser,
    liked: readonly string[],
    hidden: readonly string[],
  ): Promise<TasteSettings>;
  postTasteFeedback(user: AuthUser, request: TasteFeedbackRequest): Promise<TasteFeedbackResponse>;
  deleteTasteFeedback(user: AuthUser, kind: TasteFeedbackKind, key: string): Promise<TasteSettings>;
  postGemEvent(
    user: AuthUser,
    event: { readonly artist: string; readonly event: DiscoverItemEventKind },
  ): Promise<void>;
  postDiscoverEvent(
    user: AuthUser,
    event: { readonly row: string; readonly artist: string; readonly event: DiscoverItemEventKind },
  ): Promise<void>;
  startHistoryImport(
    user: AuthUser,
    request: import('@homelobby/shared').StartHistoryImportRequest,
  ): Promise<import('@homelobby/shared').StartHistoryImportResponse>;
  sendHistoryImportBatch(
    user: AuthUser,
    jobId: string,
    request: import('@homelobby/shared').HistoryImportBatchRequest,
  ): Promise<import('@homelobby/shared').HistoryImportBatchResponse>;
  finishHistoryImport(
    user: AuthUser,
    jobId: string,
  ): Promise<import('@homelobby/shared').HistoryImportProgress>;
  abortHistoryImport(
    user: AuthUser,
    jobId: string,
  ): Promise<import('@homelobby/shared').HistoryImportProgress>;
  getHistoryImportStatus(
    user: AuthUser,
    jobId: string,
  ): Promise<import('@homelobby/shared').HistoryImportProgress>;
  saveConcert(eventId: string, user?: AuthUser): Promise<{ readonly ok: true }>;
  unsaveConcert(eventId: string, user?: AuthUser): Promise<{ readonly ok: true }>;
  listIssues(user?: AuthUser): Promise<TrackseerrIssuesResponse>;
  createIssue(payload: CreateTrackseerrIssue, user?: AuthUser): Promise<TrackseerrIssueItem>;
  getIssueThread(user: AuthUser | undefined, issueId: string): Promise<IssueThreadResponse>;
  addIssueComment(
    user: AuthUser | undefined,
    issueId: string,
    body: string,
  ): Promise<IssueComment>;
  setIssueStatus(
    user: AuthUser | undefined,
    issueId: string,
    status: 'open' | 'resolved',
  ): Promise<IssueThreadResponse>;
}

export interface BookMetadataProvider {
  readonly shelfmarkUrl: string | null;
  readonly autoFulfillEnabled?: boolean;
  search(query: string, sort?: BookSearchSort): Promise<BookSearchResponse>;
  fetchCover(coverPath: string): Promise<BookCoverPayload | null>;
  getStatus(): Promise<ShelfmarkStatusResponse>;
  submitShelfmarkRequest(
    user: AuthUser,
    input: CreateBookRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<{
    readonly forwarded: boolean;
    readonly autoFulfilled?: boolean;
    readonly shelfmarkRequestId: number | null;
  }>;
}

/** One title the user watched, identified by TMDb id, with TV episodes collapsed to their show. */
export interface WatchedTmdbTitle {
  readonly tmdbId: number;
  readonly mediaType: 'movie' | 'tv';
  readonly title: string;
  readonly watchedAt: string;
}

/** A recommendation candidate from the metadata source, with the popularity used to rank ties. */
export interface SeerrRecommendation {
  readonly item: SeerrMediaItem;
  readonly popularity: number;
}

export interface StatsProvider {
  recentWatchedTmdb(user: AuthUser, limit: number): Promise<WatchedTmdbTitle[]>;
  getHistoryForUser(
    user: AuthUser,
    page: { readonly start: number; readonly length: number },
  ): Promise<WatchHistoryResponse>;
  getStatsForUser(
    user: AuthUser,
    options?: { readonly bypassCache?: boolean },
  ): Promise<UserStatsResponse>;
  clearCache(): void;
}
