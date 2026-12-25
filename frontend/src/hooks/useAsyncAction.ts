import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../services/http';

export interface UseAsyncActionResult<A extends unknown[], R> {
  run: (...args: A) => Promise<R | undefined>;
  busy: boolean;
  error: string | null;
  reset: () => void;
}

/**
 * Wraps an async action with `busy` and `error` state, guarding against state
 * updates after unmount and normalizing thrown values via `errorMessage`.
 */
export function useAsyncAction<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
): UseAsyncActionResult<A, R> {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reset = useCallback(() => {
    if (mountedRef.current) {
      setError(null);
    }
  }, []);

  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    if (mountedRef.current) {
      setBusy(true);
      setError(null);
    }
    try {
      const result = await fnRef.current(...args);
      if (mountedRef.current) {
        setBusy(false);
      }
      return result;
    } catch (err) {
      if (mountedRef.current) {
        setError(errorMessage(err, 'Something went wrong.'));
        setBusy(false);
      }
      return undefined;
    }
  }, []);

  return { run, busy, error, reset };
}
