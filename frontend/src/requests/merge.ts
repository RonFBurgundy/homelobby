import { isOpenRequestStatus } from '@homelobby/shared';
import type { SourceCursor, SourceCursors } from '../components/views/requests/requestPaging';
import type { RequestUiAdapter, UnifiedRequestItem } from './types';

export const ALL_FILTER = 'all';

export interface FilterChip {
  readonly id: string;
  readonly label: string;
}

/** "All" followed by one chip per adapter, in registry order. */
export function buildFilterChips(adapters: readonly RequestUiAdapter[]): FilterChip[] {
  return [{ id: ALL_FILTER, label: 'All' }, ...adapters.map((a) => ({ id: a.id, label: a.label }))];
}

/** Concatenates per-adapter items (registry order) and sorts newest first, stably. */
export function mergeRequestItems(
  perAdapter: readonly (readonly UnifiedRequestItem[])[],
): UnifiedRequestItem[] {
  const items = perAdapter.flat();
  items.sort((a, b) => b.sortTime - a.sortTime);
  return items;
}

export function hasInFlightItems(items: readonly UnifiedRequestItem[]): boolean {
  return items.some((item) => isOpenRequestStatus(item.status));
}

export interface AdapterPagingState {
  readonly id: string;
  readonly hasMore: boolean;
  readonly times: readonly number[];
}

/** Cursors are scoped to the active filter: "All" waits on every adapter, a chip on its own. */
export function buildRequestCursors(
  filter: string,
  states: readonly AdapterPagingState[],
  oldest: (times: readonly number[]) => number | null,
): SourceCursors {
  const out: Record<string, SourceCursor> = {};
  for (const state of states) {
    if (filter !== ALL_FILTER && filter !== state.id) continue;
    out[state.id] = { loaded: state.times.length, hasMore: state.hasMore, oldestTime: oldest(state.times) };
  }
  return out;
}
