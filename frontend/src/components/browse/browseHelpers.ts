import { formatRoute, pushSubRoute, type NavRoute } from '../../navigation';

/** Unified Discover row key for a source (participates in layout prefs/customize). */
export function browseRowKey(sourceId: string): string {
  return `browse_${sourceId}`;
}

export function browseEntityRoute(sourceId: string, entityId: string): NavRoute {
  return { tab: 'discover', filter: 'all', browse: { sourceId, entityId } };
}

export interface CollectionPagingState<TItem> {
  readonly items: ReadonlyArray<TItem>;
  readonly page: number;
  readonly totalPages: number;
}

export const EMPTY_PAGING: CollectionPagingState<never> = { items: [], page: 0, totalPages: 0 };

export function hasMorePages(state: Pick<CollectionPagingState<unknown>, 'page' | 'totalPages'>): boolean {
  return state.page > 0 && state.page < state.totalPages;
}

/** Appends a page, skipping items already present (upstream pages can overlap). */
export function appendCollectionPage<TItem>(
  state: CollectionPagingState<TItem>,
  incoming: { page: number; totalPages: number; items: ReadonlyArray<TItem> },
  itemKey: (item: TItem) => string,
): CollectionPagingState<TItem> {
  const seen = new Set(state.items.map(itemKey));
  const fresh = incoming.items.filter((item) => {
    const key = itemKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    items: [...state.items, ...fresh],
    page: incoming.page,
    totalPages: incoming.totalPages,
  };
}

/** Pushes the browse page of an entity above the current page (Back pops it). */
export function openBrowseEntity(sourceId: string, entityId: string): void {
  pushSubRoute(formatRoute(browseEntityRoute(sourceId, entityId)));
}
