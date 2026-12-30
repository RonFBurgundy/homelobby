import { useEffect, useRef, useState } from 'react';
import type { AdminActivityUser } from '@homelobby/shared';
import { fetchActivityUsers } from '../services';

export interface UseActivityUsersResult {
  readonly users: AdminActivityUser[];
  readonly loading: boolean;
  readonly error: string | null;
}

export function useActivityUsers(enabled: boolean): UseActivityUsersResult {
  const [users, setUsers] = useState<AdminActivityUser[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const hasFetchedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || hasFetchedRef.current) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    void fetchActivityUsers()
      .then((nextUsers) => {
        if (cancelled || !mountedRef.current) {
          return;
        }
        hasFetchedRef.current = true;
        setUsers(nextUsers);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled || !mountedRef.current) {
          return;
        }
        console.warn('[useActivityUsers] failed to load users', err);
        setError(err instanceof Error ? err.message : 'Could not load users.');
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return {
    users,
    loading,
    error,
  };
}
