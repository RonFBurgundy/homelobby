import type { UnifiedRowEntry } from './providers/types';

export type { UnifiedRowEntry, UnifiedRowsActions } from './providers/types';

export interface UnifiedRowGroups {
  readonly recent: readonly UnifiedRowEntry[];
  readonly watchlist: readonly UnifiedRowEntry[];
  readonly seerr: readonly UnifiedRowEntry[];
  readonly browse: readonly UnifiedRowEntry[];
  readonly music: readonly UnifiedRowEntry[];
  readonly books: readonly UnifiedRowEntry[];
  readonly audiobooks: readonly UnifiedRowEntry[];
}

/** The Discover "all" feed from provider row groups already in provider order. */
export function concatRowGroups(
  groups: ReadonlyArray<readonly UnifiedRowEntry[]>,
): UnifiedRowEntry[] {
  return groups.flatMap((group) => [...group]);
}

/** The built-in providers' feed in their registered order (recent, watchlist, seerr, ...). */
export function composeUnifiedRows(groups: UnifiedRowGroups): UnifiedRowEntry[] {
  return concatRowGroups([
    groups.recent,
    groups.watchlist,
    groups.seerr,
    groups.browse,
    groups.music,
    groups.books,
    groups.audiobooks,
  ]);
}
