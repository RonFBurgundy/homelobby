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
  readonly signal: AbortSignal;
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
}

export interface UsePagedCatalogResult<T> {
  readonly items: T[];
  readonly configured: boolean | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly page: number;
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
  const { fetchPage, query, debounceMs, trimQuery = false, refreshKey = 0, getKey } = options;
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [items, setItems] = useState<T[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedQuery(trimQuery ? query.trim() : query),
      debounceMs,
    );
    return () => window.clearTimeout(timer);
  }, [query, debounceMs, trimQuery]);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError(null);
    void fetchPage({ query: debouncedQuery, page: 0, signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems(result.items);
        setConfigured(result.configured);
        setHasMore(result.hasMore ?? false);
        setPage(0);
        latest.current.onFirstPage?.(result);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(messageOf(err, latest.current.loadError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [debouncedQuery, fetchPage, refreshKey]);

  const loadMore = useCallback((): void => {
    const controller = controllerRef.current;
    if (!controller || controller.signal.aborted) return;
    const nextPage = page + 1;
    setLoading(true);
    void fetchPage({ query: debouncedQuery, page: nextPage, signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems((prev) => appendUnique(prev, result.items, getKey));
        setHasMore(result.hasMore ?? false);
        setPage(nextPage);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(messageOf(err, latest.current.loadMoreError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }, [debouncedQuery, fetchPage, getKey, page]);

  return { items, configured, loading, error, page, hasMore, debouncedQuery, loadMore };
}
