import type { InboxAdapter, InboxRegistry, UnifiedInboxItem } from './types';

export function makeItemKey(adapterId: string, itemId: string): string {
  return `${adapterId}:${itemId}`;
}

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/** Newest first; items with equal timestamps keep their input order (stable). */
export function mergeInbox(lists: readonly (readonly UnifiedInboxItem[])[]): UnifiedInboxItem[] {
  const flat = lists.flatMap((list) => [...list]);
  return flat
    .map((item, index) => ({ item, index, time: timeOf(item.createdAt) }))
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map((entry) => entry.item);
}

export function sumUnread(counts: readonly number[]): number {
  return counts.reduce((total, n) => total + (Number.isFinite(n) && n > 0 ? n : 0), 0);
}

export interface RoutedAction {
  readonly adapter: InboxAdapter;
  readonly itemId: string;
}

/** Resolves a unified item key to its owning adapter and the adapter-local item id. */
export function routeAction(registry: InboxRegistry, key: string): RoutedAction | null {
  const sep = key.indexOf(':');
  if (sep <= 0) return null;
  const adapter = registry.get(key.slice(0, sep));
  const itemId = key.slice(sep + 1);
  if (!adapter || itemId.length === 0) return null;
  return { adapter, itemId };
}

export interface SettledInbox {
  readonly items: UnifiedInboxItem[];
  /** Labels of adapters whose fetch failed. */
  readonly failed: string[];
}

/** Merges settled per-adapter fetches so one failing adapter never blanks the others. */
export function mergeSettled(
  adapters: readonly InboxAdapter[],
  results: readonly PromiseSettledResult<UnifiedInboxItem[]>[],
): SettledInbox {
  const lists: UnifiedInboxItem[][] = [];
  const failed: string[] = [];
  adapters.forEach((adapter, i) => {
    const result = results[i];
    if (result && result.status === 'fulfilled') lists.push(result.value);
    else failed.push(adapter.label);
  });
  return { items: mergeInbox(lists), failed };
}

/** Sums unread counts from settled fetches, ignoring failed adapters. */
export function sumSettledUnread(results: readonly PromiseSettledResult<number>[]): number {
  return sumUnread(results.map((r) => (r.status === 'fulfilled' ? r.value : 0)));
}

export type ItemLinkAction =
  | { readonly kind: 'hash'; readonly hash: string }
  | { readonly kind: 'external'; readonly url: string }
  | { readonly kind: 'none' };

export function classifyLink(link: string | null): ItemLinkAction {
  if (!link) return { kind: 'none' };
  const trimmed = link.trim();
  if (trimmed.startsWith('#')) return { kind: 'hash', hash: trimmed };
  if (/^https?:\/\//i.test(trimmed)) return { kind: 'external', url: trimmed };
  return { kind: 'none' };
}

/** Applies a read-state change locally after an adapter confirmed it. */
export function markItemRead(items: readonly UnifiedInboxItem[], key: string): UnifiedInboxItem[] {
  return items.map((item) => (item.key === key ? { ...item, read: true } : item));
}
