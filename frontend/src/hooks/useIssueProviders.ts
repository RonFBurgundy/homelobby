import { useEffect, useState } from 'react';
import type { IssueProviderInfo } from '@homelobby/shared';
import { fetchIssues } from '../services';

let cached: readonly IssueProviderInfo[] | null = null;
let inflight: Promise<readonly IssueProviderInfo[]> | null = null;

function loadProviders(): Promise<readonly IssueProviderInfo[]> {
  if (cached !== null) return Promise.resolve(cached);
  inflight ??= fetchIssues()
    .then((res) => {
      cached = res.providers;
      return res.providers;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Issue providers from `/api/issues`, fetched once per page load when `enabled`. Null until loaded. */
export function useIssueProviders(enabled: boolean): {
  readonly providers: readonly IssueProviderInfo[] | null;
  readonly error: string | null;
} {
  const [providers, setProviders] = useState<readonly IssueProviderInfo[] | null>(cached);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || providers !== null) return;
    let cancelled = false;
    loadProviders()
      .then((list) => {
        if (!cancelled) setProviders(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load issue types.');
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, providers]);
  return { providers, error };
}
