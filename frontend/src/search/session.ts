import type { SearchGroup, SearchRegistry } from './types';

export interface SearchOutcome {
  readonly groups: readonly SearchGroup[];
  readonly error: string | null;
}

export const EMPTY_SEARCH_OUTCOME: SearchOutcome = { groups: [], error: null };

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function abortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Runs every enabled provider in parallel. Groups come back in provider order; a failing
 * provider is logged and skipped, and an error is reported only when all of them failed.
 */
export async function executeSearch(
  rawQuery: string,
  signal: AbortSignal,
  registry: SearchRegistry,
  available: ReadonlySet<string>,
): Promise<SearchOutcome> {
  const query = rawQuery.trim();
  if (query.length < 2) {
    return EMPTY_SEARCH_OUTCOME;
  }
  const providers = registry.list(available);
  const settled = await Promise.allSettled(
    providers.map((provider) => provider.search(query, signal)),
  );
  if (signal.aborted) {
    throw abortError();
  }

  const groups: SearchGroup[] = [];
  const failures: unknown[] = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      groups.push(...result.value);
      return;
    }
    failures.push(result.reason);
    console.warn('[search] provider failed', {
      providerId: providers[index]?.id,
      reason: result.reason instanceof Error ? result.reason.message : 'unknown error',
    });
  });

  let error: string | null = null;
  if (providers.length > 0 && failures.length === providers.length) {
    const reason = failures[0];
    error =
      reason instanceof Error && reason.message.trim().length > 0
        ? reason.message
        : 'Search failed across all connected services.';
  }
  return { groups, error };
}

export interface SearchSession {
  /** Starts a search, aborting any search still in flight. The aborted one rejects with AbortError. */
  readonly run: (query: string) => Promise<SearchOutcome>;
  readonly cancel: () => void;
}

export function createSearchSession(
  registry: SearchRegistry,
  available: ReadonlySet<string>,
): SearchSession {
  let controller: AbortController | null = null;
  const cancel = (): void => {
    controller?.abort();
    controller = null;
  };
  return {
    cancel,
    run(query: string): Promise<SearchOutcome> {
      cancel();
      const next = new AbortController();
      controller = next;
      return executeSearch(query, next.signal, registry, available);
    },
  };
}
