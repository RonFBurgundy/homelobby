import { registerBrowseSource } from './registry';
import { bookAuthorSource, bookSeriesSource } from './bookPeopleSources';
import { seerrNetworksSource } from './seerrNetworksSource';
import { seerrStudiosSource } from './seerrStudiosSource';

// Built-in adapters. A new integration registers its own source here (or anywhere at
// startup); the Discover row, route and page need no further edits.
registerBrowseSource(seerrNetworksSource);
registerBrowseSource(seerrStudiosSource);
registerBrowseSource(bookAuthorSource);
registerBrowseSource(bookSeriesSource);

export {
  getBrowseSource,
  listBrowseSources,
  registerBrowseSource,
  unregisterBrowseSource,
} from './registry';
export {
  appendCollectionPage,
  browseEntityRoute,
  browseRowKey,
  hasMorePages,
  openBrowseEntity,
} from './browseHelpers';
export { BrowseEntityRow, type BrowseEntityRowProps } from './BrowseEntityRow';
export { CollectionUnavailableView, type CollectionUnavailableViewProps } from './CollectionUnavailableView';
export { CollectionPageView, type CollectionPageViewProps } from './CollectionPageView';
export { createCollectionPager, type CollectionPager, type CollectionPagerState } from './collectionPager';
export { loadBrowseEntities, useBrowseEntities } from './useBrowseEntities';
export { useCollectionPage, type CollectionPageState } from './useCollectionPage';
export { seerrNetworksSource } from './seerrNetworksSource';
export { seerrStudiosSource } from './seerrStudiosSource';
export { bookAuthorSource, bookSeriesSource, type BookPeopleItem } from './bookPeopleSources';
export { decodeNameEntity, encodeNameEntity } from './nameEntity';
export type {
  BrowseCollectionSource,
  BrowseEntity,
  BrowseHost,
  BrowsePageResult,
} from './types';
