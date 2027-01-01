import { useCallback, useEffect, useRef, useState } from 'react';
import type { SetupOverviewResponse, UserSetupResponse } from '@homelobby/shared';
import { fetchSetup, fetchSetupOverview, type ActivityScope } from '../services';

export interface UseSetupResult {
  readonly setup: UserSetupResponse | null;
  readonly overview: SetupOverviewResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
}

function buildScopeKey(scope: ActivityScope | null): string {
  if (scope === null) {
    return 'null';
  }
  if (scope.kind === 'user') {
    return `user:${scope.userId}`;
  }
  return scope.kind;
}

/** Fetches per-user setup items or admin setup overview for the active Stats scope. */
export function useSetup(scope: ActivityScope | null): UseSetupResult {
  const [setup, setSetup] = useState<UserSetupResponse | null>(null);
  const [overview, setOverview] = useState<SetupOverviewResponse | null>(null);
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

  const scopeKey = buildScopeKey(scope);

  const load = useCallback(async (): Promise<void> => {
    if (scope === null) {
      setLoading(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    try {
      if (scope.kind === 'server') {
        const nextOverview = await fetchSetupOverview();
        if (mountedRef.current && seq === requestSeqRef.current) {
          setOverview(nextOverview);
          setSetup(null);
          setError(null);
        }
      } else {
        const nextSetup = await fetchSetup(scope);
        if (mountedRef.current && seq === requestSeqRef.current) {
          setSetup(nextSetup);
          setOverview(null);
          setError(null);
        }
      }
    } catch (err: unknown) {
      if (mountedRef.current && seq === requestSeqRef.current) {
        console.warn('[useSetup] failed to load setup status', err);
        setError('Could not load setup status.');
      }
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async (): Promise<void> => {
    await load();
  }, [load]);

  return {
    setup,
    overview,
    loading,
    error,
    refresh,
  };
}
