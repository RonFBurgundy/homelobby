import type { BookDiscoverRow } from '@homelobby/shared';

/**
 * Rows shown on Discover's Audiobooks filter: dedicated audiobook rows when the
 * provider returned any, otherwise the generic book discover rows.
 */
export function audiobookTabRows(
  audiobookRows: readonly BookDiscoverRow[],
  bookRows: readonly BookDiscoverRow[],
): readonly BookDiscoverRow[] {
  return audiobookRows.length > 0 ? audiobookRows : bookRows;
}
