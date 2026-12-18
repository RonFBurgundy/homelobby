import { aggregateRequestStatus, type RequestStatus } from '@homelobby/shared';

export interface RequestGroupView<T> {
  readonly id: string;
  readonly kind: string;
  readonly label: string | null;
  readonly items: readonly T[];
}

export type GroupedRequestEntry<T> =
  | { readonly type: 'single'; readonly item: T }
  | { readonly type: 'group'; readonly group: RequestGroupView<T>; readonly sortTime: number };

export interface GroupableRequestItem {
  readonly groupId: string | null;
  readonly sortTime: number;
  readonly groupKind?: string | null;
  readonly groupLabel?: string | null;
}

/**
 * Collapse items that share a groupId (at least `minSize` members) into one group entry.
 * Input order is the tie-breaker, so output is deterministic. Output is newest-first.
 */
export function groupRequestItems<T extends GroupableRequestItem>(
  items: readonly T[],
  minSize = 2,
): GroupedRequestEntry<T>[] {
  const byGroup = new Map<string, T[]>();
  for (const item of items) {
    if (item.groupId === null) continue;
    const bucket = byGroup.get(item.groupId);
    if (bucket) bucket.push(item);
    else byGroup.set(item.groupId, [item]);
  }

  const entries: GroupedRequestEntry<T>[] = [];
  const emitted = new Set<string>();
  for (const item of items) {
    const gid = item.groupId;
    const members = gid === null ? undefined : byGroup.get(gid);
    if (gid === null || members === undefined || members.length < minSize) {
      entries.push({ type: 'single', item });
      continue;
    }
    if (emitted.has(gid)) continue;
    emitted.add(gid);
    const sorted = members
      .map((m, index) => ({ m, index }))
      .sort((a, b) => b.m.sortTime - a.m.sortTime || a.index - b.index)
      .map((x) => x.m);
    const first = sorted[0];
    if (first === undefined) continue;
    const labelled = sorted.find((m) => typeof m.groupLabel === 'string' && m.groupLabel.length > 0);
    entries.push({
      type: 'group',
      group: {
        id: gid,
        kind: first.groupKind ?? 'batch',
        label: labelled?.groupLabel ?? null,
        items: sorted,
      },
      sortTime: first.sortTime,
    });
  }

  const sortTimeOf = (e: GroupedRequestEntry<T>): number =>
    e.type === 'single' ? e.item.sortTime : e.sortTime;
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => sortTimeOf(b.entry) - sortTimeOf(a.entry) || a.index - b.index)
    .map((x) => x.entry);
}

export function summarizeRequestStatuses(statuses: readonly RequestStatus[]): {
  status: RequestStatus;
  summary: string;
} {
  const total = statuses.length;
  const available = statuses.filter((s) => s === 'available').length;
  const declined = statuses.filter((s) => s === 'declined').length;
  const failed = statuses.filter((s) => s === 'failed').length;

  const parts: string[] = [];
  if (available > 0) parts.push(`${available} of ${total} available`);
  if (declined > 0) parts.push(`${declined} declined`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (parts.length === 0) parts.push(`${total} ${total === 1 ? 'request' : 'requests'}`);
  return { status: aggregateRequestStatus(statuses), summary: parts.join(' \u00b7 ') };
}
