import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActivityFeedResponse, ActivityKind } from '@homelobby/shared';
import { fetchActivity, type ActivityScope } from '../services';

export interface ActivityFilters {
  readonly kinds?: readonly ActivityKind[];
  readonly services?: readonly string[];
  readonly limit?: number;
}

export interface UseActivityResult {
  readonly data: ActivityFeedResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
}

function buildFilterKey(scope: ActivityScope | null, filters: ActivityFilters): string {
  if (scope === null) {
    return 'null';
  }
  const sortedKinds = filters.kinds ? [...filters.kinds].sort() : [];
  const sortedServices = filters.services ? [...filters.services].sort() : [];
  return JSON.stringify({
    scope,
    kinds: sortedKinds,
    services: sortedServices,
    limit: filters.limit ?? null,
  });
}

export function useActivity(
  scope: ActivityScope | null,
  filters: ActivityFilters = {},
): UseActivityResult {
  const [data, setData] = useState<ActivityFeedResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(scope !== null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const filterKey = buildFilterKey(scope, filters);

  const load = useCallback(async (): Promise<void> => {
    if (scope === null) {
      setLoading(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    try {
      const response = await fetchActivity(scope, filters);
      if (mountedRef.current && seq === requestSeqRef.current) {
        setData(response);
        setError(null);
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === requestSeqRef.current) {
        console.warn('[useActivity] failed to load activity', err);
        setError('Could not load activity.');
      }
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async (): Promise<void> => {
    await load();
  }, [load]);

  return {
    data,
    loading,
    error,
    refresh,
  };
}
