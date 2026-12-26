import type { TitleLinkLookup, WatchlistApi } from './types';

/** Used outside `TitleActionsProvider` and as the default in tests: nothing resolves, nothing toggles. */
export const EMPTY_TITLE_LINKS: TitleLinkLookup = {
  get: () => null,
};

export const EMPTY_WATCHLIST: WatchlistApi = {
  has: () => false,
  isBusy: () => false,
  toggle: async () => undefined,
};
