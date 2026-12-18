export { createDefaultInboxRegistry, getContributedInboxRegistry } from './defaultRegistry';
export { createInboxRegistry, filterInboxRegistry } from './registry';
export {
  HOMELOBBY_ADAPTER_ID,
  createHomelobbyAdapter,
  toUnifiedLocalItem,
} from './adapters/homelobby';
export {
  TRACKSEERR_ADAPTER_ID,
  createTrackseerrAdapter,
  toUnifiedTrackseerrItem,
} from './adapters/trackseerr';
export {
  classifyLink,
  makeItemKey,
  markItemRead,
  mergeInbox,
  mergeSettled,
  routeAction,
  sumSettledUnread,
  sumUnread,
  type ItemLinkAction,
  type RoutedAction,
  type SettledInbox,
} from './helpers';
export type { InboxAdapter, InboxRegistry, UnifiedInboxItem } from './types';
