import { useCallback, useEffect, useRef, useState } from 'react';

/** A page of catalog results as the library services return them. */
export interface CatalogPage<T> {
  readonly items: T[];
  /** Absent for unpaged catalogs; treated as false. */
  readonly hasMore?: boolean;
  readonly configured: boolean;
}

export interface CatalogPageRequest {
  /** The debounced (and optionally trimmed) search query. */
  readonly query: string;
  readonly page: number;
  /** Cursor from `getNextCursor(lastResult)` for pages > 0; `null` for page 0 or when no `getNextCursor` is set. */
  readonly cursor: number | null;
  readonly signal: AbortSignal;
}

export interface PagedCatalogInitial<T> {
  readonly items: T[];
  readonly configured: boolean | null;
  readonly hasMore: boolean;
  readonly cursor: number | null;
  readonly query: string;
}

export interface UsePagedCatalogOptions<T, R extends CatalogPage<T>> {
  /** Fetches one page. Wrap in `useCallback`: a new identity restarts the catalog from page 0. */
  readonly fetchPage: (request: CatalogPageRequest) => Promise<R>;
  readonly query: string;
  readonly debounceMs: number;
  /** Trim the query before debouncing (default false). */
  readonly trimQuery?: boolean;
  /** Bump to reload from page 0. */
  readonly refreshKey?: number;
  /** Identity of an item, used to drop repeats when a later page overlaps an earlier one. */
  readonly getKey: (item: T) => string;
  readonly loadError: string;
  readonly loadMoreError: string;
  /** Receives every page-0 result (e.g. to read extra response fields). */
  readonly onFirstPage?: (result: R) => void;
  /** Extracts the cursor passed on the next `loadMore` request. */
  readonly getNextCursor?: (result: R) => number | null;
  /** When false, skips fetching, aborts any in-flight request, keeps current items, and clears loading (default true). */
  readonly enabled?: boolean;
  /** When false, skips fetching while the debounced query is empty (default true). */
  readonly allowEmptyQuery?: boolean;
  /** Seeds state on first render with `loading` false while still refreshing page 0 quietly on mount. */
  readonly initial?: PagedCatalogInitial<T>;
}

export interface UsePagedCatalogResult<T> {
  readonly items: T[];
  readonly configured: boolean | null;
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: string | null;
  readonly page: number;
  readonly cursor: number | null;
  readonly hasMore: boolean;
  readonly debouncedQuery: string;
  readonly loadMore: () => void;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/** A `fetch` whose requests are cancelled by `signal`; lets service clients abort without a signature change. */
export function fetchWithSignal(signal: AbortSignal): typeof fetch {
  return (input, init) => fetch(input, { ...init, signal });
}

export function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/** Appends `incoming` to `prev`, skipping items whose key is already present. */
export function appendUnique<T>(
  prev: readonly T[],
  incoming: readonly T[],
  getKey: (item: T) => string,
): T[] {
  const seen = new Set(prev.map(getKey));
  return [...prev, ...incoming.filter((item) => !seen.has(getKey(item)))];
}

/**
 * Searchable, paged catalog: debounces the query, loads page 0 whenever the query, `fetchPage` or
 * `refreshKey` change, appends further pages on `loadMore`, and aborts the in-flight request
 * whenever it is superseded or the component unmounts.
 */
export function usePagedCatalog<T, R extends CatalogPage<T>>(
  options: UsePagedCatalogOptions<T, R>,
): UsePagedCatalogResult<T> {
  const {
    fetchPage,
    query,
    debounceMs,
    trimQuery = false,
    refreshKey = 0,
    getKey,
    enabled = true,
    allowEmptyQuery = true,
    initial,
  } = options;
  const [debouncedQuery, setDebouncedQuery] = useState<string>(() => {
    if (!initial) return '';
    return trimQuery ? initial.query.trim() : initial.query;
  });
  const [items, setItems] = useState<T[]>(() => initial?.items ?? []);
  const [configured, setConfigured] = useState<boolean | null>(() => initial?.configured ?? null);
  const [hasMore, setHasMore] = useState<boolean>(() => initial?.hasMore ?? false);
  const [page, setPage] = useState<number>(0);
  const [cursor, setCursor] = useState<number | null>(() => initial?.cursor ?? null);
  const [page0Loading, setPage0Loading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef<'none' | 'page0' | 'more'>('none');
  const latest = useRef(options);
  latest.current = options;

  const isEnabled = enabled && (allowEmptyQuery || debouncedQuery.length > 0);
  const loading = isEnabled && (page0Loading || loadingMore);

  useEffect(() => {
    const next = trimQuery ? query.trim() : query;
    if (next === debouncedQuery) return;
    const timer = globalThis.setTimeout(() => setDebouncedQuery(next), debounceMs);
    return () => globalThis.clearTimeout(timer);
  }, [query, debounceMs, trimQuery, debouncedQuery]);

  useEffect(() => {
    if (!isEnabled) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = 'none';
      setPage0Loading(false);
      setLoadingMore(false);
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    inFlightRef.current = 'page0';
    setPage0Loading(true);
    setLoadingMore(false);
    setError(null);
    void fetchPage({ query: debouncedQuery, page: 0, cursor: null, signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems(result.items);
        setConfigured(result.configured);
        setHasMore(result.hasMore ?? false);
        setPage(0);
        setCursor(latest.current.getNextCursor ? latest.current.getNextCursor(result) : null);
        latest.current.onFirstPage?.(result);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(messageOf(err, latest.current.loadError));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          inFlightRef.current = 'none';
          setPage0Loading(false);
        }
      });
    return () => controller.abort();
  }, [debouncedQuery, fetchPage, refreshKey, isEnabled]);

  const loadMore = useCallback((): void => {
    if (!isEnabled || !hasMore || inFlightRef.current !== 'none') return;
    const controller = controllerRef.current;
    if (!controller || controller.signal.aborted) return;
    const nextPage = page + 1;
    inFlightRef.current = 'more';
    setLoadingMore(true);
    setError(null);
    void fetchPage({ query: debouncedQuery, page: nextPage, cursor, signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems((prev) => appendUnique(prev, result.items, getKey));
        setHasMore(result.hasMore ?? false);
        setPage(nextPage);
        setCursor(latest.current.getNextCursor ? latest.current.getNextCursor(result) : null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(messageOf(err, latest.current.loadMoreError));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          inFlightRef.current = 'none';
          setLoadingMore(false);
        }
      });
  }, [isEnabled, hasMore, page, cursor, debouncedQuery, fetchPage, getKey]);

  return {
    items,
    configured,
    loading,
    loadingMore: isEnabled && loadingMore,
    error,
    page,
    cursor,
    hasMore,
    debouncedQuery,
    loadMore,
  };
}
