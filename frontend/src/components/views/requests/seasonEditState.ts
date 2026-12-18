export interface SeasonEditState {
  readonly canSave: boolean;
  readonly added: readonly number[];
  readonly removed: readonly number[];
}

export interface EditableSeason {
  readonly seasonNumber: number;
}

/**
 * Diff the user's selection against the request's current seasons.
 * Only seasons that exist on the show are considered; save needs at least one
 * selected season and some actual change.
 */
export function seasonEditState(
  allSeasons: readonly EditableSeason[],
  current: readonly number[],
  selected: readonly number[],
): SeasonEditState {
  const known = new Set(allSeasons.map((s) => s.seasonNumber));
  const currentSet = new Set(current);
  const selectedSet = new Set(selected.filter((n) => known.has(n)));
  const added = [...selectedSet].filter((n) => !currentSet.has(n)).sort((a, b) => a - b);
  const removed = [...currentSet].filter((n) => !selectedSet.has(n)).sort((a, b) => a - b);
  return {
    canSave: selectedSet.size > 0 && (added.length > 0 || removed.length > 0),
    added,
    removed,
  };
}
