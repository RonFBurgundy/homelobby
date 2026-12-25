export {
  createAudiobookshelfClient,
  type AudiobookCoverPayload,
  type AudiobookDownloadStreamPayload,
  type AudiobookshelfClient,
  type AudiobookshelfLogger,
  type CreateAudiobookshelfClientOptions,
  type ListAudiobooksParams,
  type AudiobookItemsPage,
  type AudiobookItemsPageParams,
} from './audiobookshelf.js';
export {
  createBookDiscoverClient,
  type BookDiscoverLogger,
  type BookDiscoverProvider,
  type CreateBookDiscoverClientOptions,
} from './bookDiscover.js';
export {
  createBookMetadataClient,
  type BookMetadataClient,
  type CreateBookMetadataClientOptions,
} from './bookMetadata.js';
export {
  createCalibreWebClient,
  parseOpdsFeed,
  type CalibreWebClient,
  type CreateCalibreWebClientOptions,
} from './calibreWeb.js';
export {
  createProviderRegistry,
  createProviderRegistryFromInstances,
  type ProviderOverrides,
  type ProviderRegistry,
} from './registry.js';
export {
  createSeerrClient,
  type CreateSeerrClientOptions,
  type SeerrClient,
  type SeerrDiscoverParams,
} from './seerr.js';
export {
  createTautulliClient,
  type CreateTautulliClientOptions,
  parseTmdbGuid,
  type TautulliStatsClient,
} from './tautulli.js';
export {
  createJellystatClient,
  jellyfinUserIdOf,
  type CreateJellystatClientOptions,
  type JellystatClient,
  type JellystatWatchedItem,
} from './jellystat.js';
export {
  createTrackseerrClient,
  type CreateTrackseerrClientOptions,
  type TrackseerrClient,
  type TrackseerrDiscoverParams,
} from './trackseerr.js';
export type {
  BookCoverPayload,
  BookCoverSize,
  BookDownloadPayload,
  BookLibraryProvider,
  BookMetadataProvider,
  CalibreThumbnailStatus,
  ListBooksParams,
  MediaDiscoverParams,
  MediaRequestProvider,
  SeerrRecommendation,
  SeerrWatchedRequest,
  WatchedTmdbTitle,
  MusicDiscoverParams,
  MusicRequestProvider,
  ProviderCapability,
  ProviderSummary,
  StatsProvider,
} from './types.js';
