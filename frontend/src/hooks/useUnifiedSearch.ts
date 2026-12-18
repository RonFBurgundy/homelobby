import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  countGroupItems,
  createDefaultSearchRegistry,
  createSearchSession,
  EMPTY_SEARCH_OUTCOME,
  isAbortError,
  type SearchGroup,
  type SearchOutcome,
  type SearchProvider,
  type SearchRegistry,
} from '../search';

export interface UseUnifiedSearchOptions {
  readonly query: string;
  readonly enabled: boolean;
  /** Feature ids the server has configured; providers needing others are never listed or called. */
  readonly available: ReadonlySet<string>;
  readonly debounceMs?: number;
  /** Providers to search; defaults to the built-in registry. Tests inject their own. */
  readonly registry?: SearchRegistry;
}

export interface UseUnifiedSearchResult {
  readonly groups: readonly SearchGroup[];
  /** Enabled providers, in render order; drives the domain filter chips. */
  readonly providers: readonly SearchProvider[];
  readonly error: string | null;
  readonly active: boolean;
  readonly loading: boolean;
  readonly totalCount: number;
  readonly submitNow: () => void;
}

export function useUnifiedSearch({
  query,
  enabled,
  available,
  debounceMs = 350,
  registry,
}: UseUnifiedSearchOptions): UseUnifiedSearchResult {
  const trimmed = query.trim();
  const active = enabled && trimmed.length >= 2;

  const defaultRegistry = useRef<SearchRegistry | null>(null);
  if (registry === undefined && defaultRegistry.current === null) {
    defaultRegistry.current = createDefaultSearchRegistry();
  }
  const activeRegistry = registry ?? (defaultRegistry.current as SearchRegistry);
  const session = useMemo(() => createSearchSession(activeRegistry, available), [activeRegistry, available]);
  const providers = useMemo(() => activeRegistry.list(available), [activeRegistry, available]);

  const [data, setData] = useState<SearchOutcome>(EMPTY_SEARCH_OUTCOME);
  const [loading, setLoading] = useState<boolean>(false);

  const requestSeqRef = useRef<number>(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPending = useCallback((): void => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    session.cancel();
  }, [session]);

  const runSearch = useCallback(
    (searchQuery: string): void => {
      cancelPending();
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;

      setLoading(true);

      void session
        .run(searchQuery)
        .then((outcome) => {
          if (requestSeqRef.current !== seq) {
            return;
          }
          setData(outcome);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (requestSeqRef.current !== seq || isAbortError(err)) {
            return;
          }
          setData({
            groups: [],
            error: err instanceof Error ? err.message : 'Unified search failed.',
          });
          setLoading(false);
        });
    },
    [cancelPending, session],
  );

  useEffect(() => {
    if (!active) {
      requestSeqRef.current += 1;
      cancelPending();
      setData(EMPTY_SEARCH_OUTCOME);
      setLoading(false);
      return;
    }

    cancelPending();
    setLoading(true);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      runSearch(trimmed);
    }, debounceMs);

    return () => {
      cancelPending();
    };
  }, [active, trimmed, debounceMs, cancelPending, runSearch]);

  const submitNow = useCallback((): void => {
    if (!active) {
      return;
    }
    runSearch(trimmed);
  }, [active, trimmed, runSearch]);

  const totalCount = useMemo(() => countGroupItems(data.groups), [data.groups]);

  return {
    active,
    loading,
    groups: data.groups,
    providers,
    totalCount,
    error: data.error,
    submitNow,
  };
}
