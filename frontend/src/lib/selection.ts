export type SelectionState = 'none' | 'some' | 'all';

/** Computes tri-state selection status (`none` | `some` | `all`) for a group of ids. */
export function groupSelectionState(
  groupIds: readonly string[],
  selected: ReadonlySet<string>,
): SelectionState {
  if (groupIds.length === 0) return 'none';
  let count = 0;
  for (const id of groupIds) {
    if (selected.has(id)) count += 1;
  }
  if (count === 0) return 'none';
  if (count === groupIds.length) return 'all';
  return 'some';
}

/** Toggles all ids in `groupIds`: clears them if all are selected, otherwise adds all. */
export function toggleGroupSelection(
  groupIds: readonly string[],
  selected: ReadonlySet<string>,
): Set<string> {
  const next = new Set(selected);
  const allSelected = groupSelectionState(groupIds, selected) === 'all';
  for (const id of groupIds) {
    if (allSelected) {
      next.delete(id);
    } else {
      next.add(id);
    }
  }
  return next;
}
