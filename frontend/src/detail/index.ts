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
  audiobookRef,
  bookRef,
  comicRef,
  discoverBookRef,
  musicLibraryAlbumRef,
  musicLibraryArtistFromAlbum,
  musicLibraryArtistRef,
  musicLibraryArtistRefFromAlbum,
  musicRef,
  podcastEpisodeRef,
  podcastRef,
  REQUEST_DETAIL_PROVIDER,
  requestGroupRef,
  requestItemFromSeed,
  requestTrackRef,
  seerrRef,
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
