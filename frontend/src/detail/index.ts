export type {
  DetailContext,
  DetailOpenExtras,
  DetailProvider,
  DetailRef,
} from './types';
export { createDetailRegistry, type DetailRegistry } from './registry';
export {
  DetailHost,
  useDetailHost,
  type DetailHostProps,
  type DetailHostState,
  type OpenDetail,
} from './host';
export { createDefaultDetailRegistry, type DefaultDetailDeps } from './providers';
export {
  createPeopleProvider,
  PersonDetailModal,
  type PersonDetailModalProps,
} from './peopleProvider';
export {
  audiobookIdRef,
  audiobookRef,
  bookIdRef,
  bookRef,
  bookSeriesRef,
  DEFAULT_AUDIOBOOK_SOURCE_ID,
  DEFAULT_EBOOK_SOURCE_ID,
  comicIdRef,
  comicRef,
  discoverBookRef,
  musicLibraryAlbumIdRef,
  musicLibraryAlbumRef,
  musicLibraryArtistFromAlbum,
  musicLibraryArtistIdRef,
  musicLibraryArtistRef,
  musicLibraryArtistRefFromAlbum,
  concertRef,
  musicRef,
  personRef,
  podcastEpisodeRef,
  podcastIdRef,
  podcastRef,
  REQUEST_DETAIL_PROVIDER,
  requestGroupRef,
  requestItemFromSeed,
  requestItemIdRef,
  requestTrackRef,
  seerrRef,
  splitPersonNames,
} from './refs';
export {
  createDefaultRecentRequestRefRegistry,
  createRecentRequestRefRegistry,
  ombiRecentRequestRefs,
  refFromRecentRequest,
  seerrRecentRequestRefs,
  type RecentRequestRefRegistry,
  type RecentRequestRefResolver,
} from './recentRequestRefs';
export {
  libraryMatchPageFor,
  registerLibraryMatchTarget,
  requestLibraryOpen,
  subscribeLibraryOpen,
  takeLibraryOpen,
  usePendingLibraryOpen,
  type LibraryOpenRequest,
  type UsePendingLibraryOpenOptions,
} from './libraryMatch';
export {
  TITLE_LINK_PREFIX,
  canDeepLink,
  formatTitleLink,
  parseTitleLink,
  takeInitialTitleLink,
} from './deepLink';
