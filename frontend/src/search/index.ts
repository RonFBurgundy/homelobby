export type {
  SearchGroup,
  SearchProvider,
  SearchRegistry,
  SearchRenderContext,
} from './types';
export {
  countDomainItems,
  countGroupItems,
  createSearchRegistry,
  groupMatchesDomain,
  isSearchSlug,
  listSearchDomains,
  resolveGroupDomains,
  type SearchDomainChip,
} from './registry';
export {
  createSearchSession,
  EMPTY_SEARCH_OUTCOME,
  executeSearch,
  isAbortError,
  type SearchOutcome,
  type SearchSession,
} from './session';
export {
  bookSearchResultToDiscoverItem,
  createDefaultSearchRegistry,
  getDefaultSearchRegistry,
  type SearchProviderDeps,
} from './providers';
