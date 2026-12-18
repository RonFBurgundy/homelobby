import { vi } from 'vitest';
import type { UseUnifiedSearchResult } from '../../hooks/useUnifiedSearch';
import { countGroupItems, executeSearch, type SearchRegistry } from '../../search';

/** Runs a real search over `registry` and shapes the outcome like the hook result. */
export async function buildSearchState(
  registry: SearchRegistry,
  query = 'dune',
  overrides: Partial<UseUnifiedSearchResult> = {},
): Promise<UseUnifiedSearchResult> {
  const outcome = await executeSearch(query, new AbortController().signal, registry);
  return {
    active: true,
    loading: false,
    groups: outcome.groups,
    providers: registry.list(),
    totalCount: countGroupItems(outcome.groups),
    error: outcome.error,
    submitNow: vi.fn(),
    ...overrides,
  };
}
