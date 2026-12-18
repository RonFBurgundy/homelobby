/**
 * Pure paging helpers for the My Requests merge view.
 *
 * Invariant: each source (Seerr, TrackSeerr, books) is paged newest-first.
 * An unloaded item of a source with `hasMore` is always older than that
 * source's `oldestTime`. So merged items older than the NEWEST such
 * `oldestTime` (the horizon) could still be preceded by unloaded items, and
 * are hidden until the blocking source(s) load further. Items with
 * `sortTime >= horizon` are final in the merged ordering.
 */

/** Id of a paged request source (the owning request adapter's id). */
export type SourceKey = string;

export interface SourceCursor {
  readonly loaded: number;
  readonly hasMore: boolean;
  /** Oldest loaded sortTime (epoch ms), or null when nothing is loaded. */
  readonly oldestTime: number | null;
}

export type SourceCursors = Readonly<Record<SourceKey, SourceCursor | undefined>>;

export const REQUEST_PAGE_SIZE = 20;
export const REQUEST_MAX_REFRESH_DEPTH = 100;

/** Cursors in insertion order (callers insert in registry order). */
function entries(cursors: SourceCursors): Array<[SourceKey, SourceCursor]> {
  const out: Array<[SourceKey, SourceCursor]> = [];
  for (const [key, cursor] of Object.entries(cursors)) {
    if (cursor) out.push([key, cursor]);
  }
  return out;
}

/** Newest oldestTime among sources that have more; -Infinity when none do. */
export function visibleHorizon(cursors: SourceCursors): number {
  let horizon = Number.NEGATIVE_INFINITY;
  for (const [, cursor] of entries(cursors)) {
    if (cursor.hasMore && cursor.oldestTime !== null && cursor.oldestTime > horizon) {
      horizon = cursor.oldestTime;
    }
  }
  return horizon;
}

/** Sources with more data that currently block further display. */
export function sourcesToAdvance(cursors: SourceCursors): SourceKey[] {
  const horizon = visibleHorizon(cursors);
  const out: SourceKey[] = [];
  for (const [key, cursor] of entries(cursors)) {
    if (!cursor.hasMore) continue;
    if (cursor.oldestTime === null || cursor.oldestTime === horizon) out.push(key);
  }
  return out;
}

export function anySourceHasMore(cursors: SourceCursors): boolean {
  return entries(cursors).some(([, cursor]) => cursor.hasMore);
}

/** Appends incoming rows whose id is not already present (existing wins). */
export function mergeUniqueById<T extends { readonly id: string | number }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set<string | number>(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/** Number of pages to re-fetch on refresh so the loaded depth is preserved (capped). */
export function refreshPageCount(pages: number): number {
  const max = REQUEST_MAX_REFRESH_DEPTH / REQUEST_PAGE_SIZE;
  return Math.min(Math.max(pages, 1), max);
}

export function oldestSortTime(times: readonly number[]): number | null {
  if (times.length === 0) return null;
  let oldest = times[0] ?? 0;
  for (const t of times) if (t < oldest) oldest = t;
  return oldest;
}

/**
 * Appends a freshly loaded page. A page that adds no new rows ends paging for the
 * source, which guards against endless empty load-more loops.
 */
export function mergePage<T extends { readonly id: string | number }>(
  existing: readonly T[],
  incoming: readonly T[],
  hasMore: boolean,
): { readonly items: T[]; readonly hasMore: boolean } {
  const items = mergeUniqueById(existing, incoming);
  return { items, hasMore: hasMore && items.length > existing.length };
}

/**
 * Merges a silent-refresh window into the loaded list: refreshed rows replace their
 * old copies and lead the list (new rows are prepended), while already-loaded rows
 * beyond the refreshed window are kept so the list never shrinks.
 */
export function mergeRefresh<T extends { readonly id: string | number }>(
  existing: readonly T[],
  refreshed: readonly T[],
): T[] {
  const refreshedIds = new Set<string | number>(refreshed.map((item) => item.id));
  return [...refreshed, ...existing.filter((item) => !refreshedIds.has(item.id))];
}
