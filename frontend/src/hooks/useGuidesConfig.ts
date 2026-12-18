import { useEffect, useState } from 'react';
import type { GuidesConfigResponse } from '@homelobby/shared';
import { fetchGuidesConfig } from '../services';

export interface UseGuidesConfigResult {
  readonly config: GuidesConfigResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
}

export function useGuidesConfig(enabled: boolean): UseGuidesConfigResult {
  const [config, setConfig] = useState<GuidesConfigResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchGuidesConfig()
      .then((next) => {
        if (!cancelled) {
          setConfig(next);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load guide settings');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { config, loading, error };
}
