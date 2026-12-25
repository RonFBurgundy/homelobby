import { useCallback, useEffect, useRef, useState } from 'react';
import {
  mergePage,
  mergeRefresh,
  refreshPageCount,
} from '../components/views/requests/requestPaging';

export interface SourceState<T> {
  readonly items: readonly T[];
  readonly hasMore: boolean;
  /** Number of REQUEST_PAGE_SIZE slices loaded so far. */
  readonly pages: number;
}

export interface SlicePage<T> {
  readonly requests: T[];
  readonly hasMore: boolean;
}

/**
 * Fetches `pageCount` slices of REQUEST_PAGE_SIZE rows starting after `skipPages` slices.
 * Must be stable (module-level) or at least semantically constant.
 */
export type SliceFetcher<T> = (skipPages: number, pageCount: number) => Promise<SlicePage<T>>;

export interface PagedSourceResult<T> {
  readonly items: readonly T[];
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly loadMoreError: string | null;
  readonly reload: (options?: { readonly silent?: boolean }) => Promise<void>;
  readonly loadMore: () => Promise<void>;
}

const EMPTY: SourceState<never> = { items: [], hasMore: false, pages: 1 };

/**
 * Folds a reload response into the source. A full reload replaces it. A silent refresh
 * keeps `pages`; when it covered the whole loaded depth it replaces the rows and updates
 * `hasMore`, otherwise it merges (keeping older loaded rows) and leaves `hasMore` alone.
 */
export function applyRefresh<T extends { readonly id: string | number }>(
  prev: SourceState<T>,
  res: SlicePage<T> | null,
  silent: boolean,
  fetchedPages: number,
): SourceState<T> {
  if (res === null) return silent || prev.items.length > 0 ? prev : { items: [], hasMore: false, pages: 1 };
  if (!silent) return { items: res.requests, hasMore: res.hasMore, pages: 1 };
  if (fetchedPages >= prev.pages) {
    return { items: res.requests, hasMore: res.hasMore, pages: prev.pages };
  }
  return { items: mergeRefresh(prev.items, res.requests), hasMore: prev.hasMore, pages: prev.pages };
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message.length > 0
    ? err.message
    : 'Unable to load more requests.';
}

/** Paged, newest-first loader for one request source. */
export function usePagedSource<T extends { readonly id: string | number }>(
  userId: number | null,
  fetchSlice: SliceFetcher<T>,
): PagedSourceResult<T> {
  const [state, setState] = useState<SourceState<T>>(EMPTY);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const stateRef = useRef<SourceState<T>>(EMPTY);
  const fetchRef = useRef(fetchSlice);
  fetchRef.current = fetchSlice;
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const commit = useCallback((next: SourceState<T>): void => {
    stateRef.current = next;
    setState(next);
  }, []);

  const reload = useCallback(
    async (options?: { readonly silent?: boolean }): Promise<void> => {
      if (userId === null) return;
      const silent = options?.silent === true;
      const seq = ++loadSeqRef.current;
      if (!silent) {
        setLoading(true);
        setError(null);
        setLoadMoreError(null);
      }

      // Silent refresh re-fetches the already loaded depth so the list never shrinks.
      const pages = silent ? refreshPageCount(stateRef.current.pages) : 1;
      let res: SlicePage<T> | null = null;
      let failed = false;
      try {
        res = await fetchRef.current(0, pages);
      } catch {
        failed = true;
      }

      if (!mountedRef.current || seq !== loadSeqRef.current) return;

      commit(applyRefresh(stateRef.current, res, silent, pages));
      if (failed && !silent) setError('Unable to load requests right now.');
      if (!silent) setLoading(false);
    },
    [userId, commit],
  );

  const loadMore = useCallback(async (): Promise<void> => {
    if (userId === null || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    const seq = loadSeqRef.current;
    const base = stateRef.current;

    try {
      const res = await fetchRef.current(base.pages, 1);
      // A reload started meanwhile owns the state now; drop this result.
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      commit({ ...mergePage(base.items, res.requests, res.hasMore), pages: base.pages + 1 });
    } catch (err: unknown) {
      if (mountedRef.current && seq === loadSeqRef.current) setLoadMoreError(errorMessage(err));
    } finally {
      loadingMoreRef.current = false;
      if (mountedRef.current) setLoadingMore(false);
    }
  }, [userId, commit]);

  return {
    items: state.items,
    hasMore: state.hasMore,
    loading,
    loadingMore,
    error,
    loadMoreError,
    reload,
    loadMore,
  };
}
