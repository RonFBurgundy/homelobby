import type { BookDiscoverRow, MusicDiscoveryRow } from '@homelobby/shared';
import type { DiscoverFilter } from './filters';

/** Focus key of the scoped "Recently Requested" row shown above a filter's own rows. */
export const RECENT_ROW_KEY = 'recently_requested';

/** Focus keys of the Music filter tab's rows. */
export function musicTabRowKeys(allMusicRows: readonly MusicDiscoveryRow[]): string[] {
  return allMusicRows.map((r) => `music-tab-${r.key}`);
}

export interface BooksTabKeysInput {
  readonly nonEmptyBookDiscoverRows: readonly BookDiscoverRow[];
  readonly booksConfigured: boolean;
  readonly newBooksCount: number;
  readonly popularBooksCount: number;
  readonly audiobooksConfigured: boolean;
  readonly newAudiobooksCount: number;
}

/** Focus keys of the Books filter tab's rows. */
export function booksTabRowKeys(input: BooksTabKeysInput): string[] {
  const keys: string[] = input.nonEmptyBookDiscoverRows.map((r) => `book-discover-${r.key}`);
  if (input.booksConfigured && input.newBooksCount > 0) keys.push('books-new');
  if (input.booksConfigured && input.popularBooksCount > 0) keys.push('books-popular');
  if (input.audiobooksConfigured && input.newAudiobooksCount > 0) keys.push('audiobooks_new');
  return keys;
}

export interface AudiobooksTabKeysInput {
  readonly audiobooksConfigured: boolean;
  readonly newAudiobooksCount: number;
  readonly audiobookTabDiscoverRows: readonly BookDiscoverRow[];
}

/** Focus keys of the Audiobooks filter tab's rows. */
export function audiobooksTabRowKeys(input: AudiobooksTabKeysInput): string[] {
  const keys: string[] = [];
  if (input.audiobooksConfigured && input.newAudiobooksCount > 0) keys.push('audiobooks-tab-new');
  for (const row of input.audiobookTabDiscoverRows) {
    keys.push(`audiobooks-discover-${row.key}`);
  }
  return keys;
}

export interface FilterRowKeysInput {
  readonly filter: DiscoverFilter;
  readonly visibleRowKeys: readonly string[];
  readonly showFilteredRecentRow: boolean;
  /** The active filter's own keys; undefined for a filter without focusable rows. */
  readonly filterKeys: (() => string[]) | undefined;
}

/** Row keys the focus controller walks: the unified feed for 'all', else the filter's own. */
export function computeFilterRowKeys(input: FilterRowKeysInput): string[] {
  if (input.filter === 'all') {
    return [...input.visibleRowKeys];
  }
  if (!input.filterKeys) {
    return [];
  }
  const recentKeys: string[] = input.showFilteredRecentRow ? [RECENT_ROW_KEY] : [];
  return [...recentKeys, ...input.filterKeys()];
}

export interface ActiveRowKeysInput {
  readonly filter: DiscoverFilter;
  readonly visibleRowKeys: readonly string[];
  readonly showFilteredRecentRow: boolean;
  readonly allMusicRows: readonly MusicDiscoveryRow[];
  readonly nonEmptyBookDiscoverRows: readonly BookDiscoverRow[];
  readonly audiobookTabDiscoverRows: readonly BookDiscoverRow[];
  readonly booksConfigured: boolean;
  readonly newBooksCount: number;
  readonly popularBooksCount: number;
  readonly audiobooksConfigured: boolean;
  readonly newAudiobooksCount: number;
}

/**
 * Row keys for the six built-in filters. DiscoverView now derives keys from the registry
 * (`computeFilterRowKeys` plus each filter's `activeRowKeys`); this stays as the built-in
 * contract the R6a lock test pins.
 */
export function computeActiveRowKeys(input: ActiveRowKeysInput): string[] {
  const filterKeys = ((): (() => string[]) | undefined => {
    switch (input.filter) {
      case 'music':
        return () => musicTabRowKeys(input.allMusicRows);
      case 'books':
        return () => booksTabRowKeys(input);
      case 'audiobooks':
        return () => audiobooksTabRowKeys(input);
      default:
        return undefined;
    }
  })();
  return computeFilterRowKeys({
    filter: input.filter,
    visibleRowKeys: input.visibleRowKeys,
    showFilteredRecentRow: input.showFilteredRecentRow,
    filterKeys,
  });
}
