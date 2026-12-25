/** Pure helpers for calm in-place list updates without jumping row order mid-edit. */

export interface Identifiable {
  readonly id: number;
}

/** Compares items by ascending numeric order field, breaking ties by ascending id. */
export function compareByOrderAndId(
  aOrder: number,
  bOrder: number,
  aId: number,
  bId: number,
): number {
  return aOrder - bOrder || aId - bId;
}

/** Replaces an existing item in place without changing list order. */
export function replaceById<T extends Identifiable>(items: readonly T[], updated: T): T[] {
  return items.map((item) => (item.id === updated.id ? updated : item));
}

/** Removes an item by id without changing the order of remaining items. */
export function removeById<T extends Identifiable>(items: readonly T[], id: number): T[] {
  return items.filter((item) => item.id !== id);
}

/** Inserts or replaces an item and sorts with `compare`. */
export function upsertSorted<T extends Identifiable>(
  items: readonly T[],
  next: T,
  compare: (a: T, b: T) => number,
): T[] {
  const exists = items.some((item) => item.id === next.id);
  const merged = exists ? replaceById(items, next) : [...items, next];
  return [...merged].sort(compare);
}

/**
 * Returns `items` sorted by `compare` normally, or pinned to `frozenIds` while an
 * inline editor is open so saving an order change does not teleport rows mid-edit.
 */
export function orderWithFrozenIds<T extends Identifiable>(
  items: readonly T[],
  frozenIds: readonly number[] | null,
  compare: (a: T, b: T) => number,
): T[] {
  if (frozenIds === null) {
    return [...items].sort(compare);
  }
  const byId = new Map<number, T>();
  for (const item of items) {
    byId.set(item.id, item);
  }
  const ordered: T[] = [];
  for (const id of frozenIds) {
    const item = byId.get(id);
    if (item) {
      ordered.push(item);
      byId.delete(id);
    }
  }
  if (byId.size > 0) {
    ordered.push(...Array.from(byId.values()).sort(compare));
  }
  return ordered;
}
