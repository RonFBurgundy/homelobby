import type { MusicDiscoveryRow, MusicForMeRowPage } from '@homelobby/shared';

export const MUSIC_ROW_PAGE_SIZE = 20;

export interface MusicRowPagingState {
  readonly loading: boolean;
  readonly hasMore: boolean;
}

/**
 * Appends a freshly loaded page to the row with the matching key, skipping items
 * whose id is already present. Other rows are returned untouched (same reference).
 */
export function appendRowPage(
  rows: readonly MusicDiscoveryRow[],
  key: string,
  page: Pick<MusicForMeRowPage, 'items'>,
): MusicDiscoveryRow[] {
  return rows.map((row) => {
    if (row.key !== key) return row;
    const seen = new Set(row.items.map((item) => item.id));
    const fresh = page.items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
    return fresh.length === 0 ? row : { ...row, items: [...row.items, ...fresh] };
  });
}
