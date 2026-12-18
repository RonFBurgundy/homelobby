import { appendCollectionPage, EMPTY_PAGING, hasMorePages, type CollectionPagingState } from './browseHelpers';
import type { BrowseCollectionSource } from './types';

export interface CollectionPagerState {
  readonly title: string | null;
  readonly logoUrl: string | null;
  readonly items: ReadonlyArray<unknown>;
  readonly page: number;
  readonly totalPages: number;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly hasMore: boolean;
}

export interface CollectionPager {
  readonly getState: () => CollectionPagerState;
  /** Loads page 1 (also used to retry a failed first page). */
  readonly start: () => Promise<void>;
  /** Loads the next page; no-op while busy or when there is none. */
  readonly loadMore: () => Promise<void>;
  /** Retries whichever request failed last. */
  readonly retry: () => Promise<void>;
  /** Drops in-flight results and change notifications. */
  readonly dispose: () => void;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Failed to load this page';
}

/** Framework-free paging controller for one entity of a browse source. */
export function createCollectionPager(
  source: BrowseCollectionSource,
  entityId: string,
  onChange: (state: CollectionPagerState) => void,
): CollectionPager {
  let paging: CollectionPagingState<unknown> = EMPTY_PAGING;
  let title: string | null = null;
  let logoUrl: string | null = null;
  let loading = true;
  let loadingMore = false;
  let error: string | null = null;
  let busy = false;
  let disposed = false;
  let generation = 0;

  const snapshot = (): CollectionPagerState => ({
    title,
    logoUrl,
    items: paging.items,
    page: paging.page,
    totalPages: paging.totalPages,
    loading,
    loadingMore,
    error,
    hasMore: hasMorePages(paging),
  });
  const emit = (): void => {
    if (!disposed) onChange(snapshot());
  };

  const start = async (): Promise<void> => {
    generation += 1;
    const mine = generation;
    paging = EMPTY_PAGING;
    title = null;
    logoUrl = null;
    error = null;
    loading = true;
    loadingMore = false;
    busy = true;
    emit();
    try {
      const result = await source.loadPage(entityId, 1);
      if (disposed || mine !== generation) return;
      paging = appendCollectionPage(EMPTY_PAGING, result, (item) => source.itemKey(item));
      title = result.title;
      logoUrl = result.logoUrl;
    } catch (err: unknown) {
      if (disposed || mine !== generation) return;
      console.warn(`Browse source "${source.id}" failed to load ${entityId}`, err);
      error = messageOf(err);
    }
    busy = false;
    loading = false;
    emit();
  };

  const loadMore = async (): Promise<void> => {
    if (busy || disposed || !hasMorePages(paging)) return;
    const mine = generation;
    busy = true;
    loadingMore = true;
    error = null;
    emit();
    try {
      const result = await source.loadPage(entityId, paging.page + 1);
      if (disposed || mine !== generation) return;
      paging = appendCollectionPage(paging, result, (item) => source.itemKey(item));
    } catch (err: unknown) {
      if (disposed || mine !== generation) return;
      console.warn(`Browse source "${source.id}" failed to load more of ${entityId}`, err);
      error = messageOf(err);
    }
    busy = false;
    loadingMore = false;
    emit();
  };

  return {
    getState: snapshot,
    start,
    loadMore,
    retry: () => (paging.page === 0 ? start() : loadMore()),
    dispose: () => {
      disposed = true;
    },
  };
}
