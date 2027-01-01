import { useEffect, useState } from 'react';
import type { LibraryFormatMatch, LibraryItemResponse } from '@homelobby/shared';
import { fetchLibraryFormats, fetchLibraryItem } from '../../../services';
import { clampList, clampText } from '../../../lib';
import {
  initialMatchStates,
  isSameLibraryItem,
  loadLibraryMatches,
  matchKey,
  type MatchState,
} from '../libraryFormats/LibraryFormatsPanel';

export interface LibraryCopies {
  /** Every copy the server matched, excluding the seed's own entry. */
  readonly matches: readonly LibraryFormatMatch[];
  readonly states: ReadonlyMap<string, MatchState>;
  /** True while the copies of a format are still being looked up. */
  readonly isPending: (format: string) => boolean;
  /** True when a matched copy of the format loaded, or could not be checked. */
  readonly isHeld: (format: string) => boolean;
  /** True once the lookup and every matched item have answered. */
  readonly settled: boolean;
}

interface CopiesState {
  readonly lookupDone: boolean;
  readonly matches: readonly LibraryFormatMatch[];
  readonly states: ReadonlyMap<string, MatchState>;
  readonly failed: ReadonlySet<string>;
}

function mergeMatches(
  seed: LibraryItemResponse | null,
  found: readonly LibraryFormatMatch[],
): LibraryFormatMatch[] {
  const merged = new Map<string, LibraryFormatMatch>();
  for (const match of [...(seed?.item.libraryMatches ?? []), ...found]) {
    if (seed !== null && isSameLibraryItem(match, seed)) continue;
    merged.set(`${match.format}\u0000${matchKey(match)}`, match);
  }
  return [...merged.values()];
}

/**
 * Finds every library copy of one title through the server's library index (title and author),
 * then loads each match. The window remounts per title, so this runs once.
 */
export function useLibraryCopies(
  seed: LibraryItemResponse | null,
  title: string,
  authors: readonly string[],
): LibraryCopies {
  const [state, setState] = useState<CopiesState>(() => {
    const matches = mergeMatches(seed, []);
    return {
      lookupDone: false,
      matches,
      states: initialMatchStates(matches),
      failed: new Set<string>(),
    };
  });

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      let found: readonly LibraryFormatMatch[] = [];
      try {
        const response = await fetchLibraryFormats([
          { title: clampText(title, 300), authors: clampList(authors, 10, 300) },
        ]);
        found = response.itemMatches?.[0] ?? [];
      } catch (err: unknown) {
        console.warn('[BookTitleWindow] Failed to look up library copies:', err);
      }
      if (cancelled) return;
      const matches = mergeMatches(seed, found);
      setState({
        lookupDone: true,
        matches,
        states: initialMatchStates(matches),
        failed: new Set<string>(),
      });
      await loadLibraryMatches(matches, {
        fetchItem: async (sourceId, externalId) => {
          try {
            return await fetchLibraryItem(sourceId, externalId);
          } catch (err: unknown) {
            const failedKey = matchKey({ format: '', sourceId, externalId });
            if (!cancelled) {
              setState((prev) => ({ ...prev, failed: new Set(prev.failed).add(failedKey) }));
            }
            throw err;
          }
        },
        isCancelled: () => cancelled,
        onSettled: (key, entry) => {
          setState((prev) => ({
            ...prev,
            states: new Map(prev.states).set(key, { status: 'done', entry }),
          }));
        },
      });
    };
    void load();
    return () => {
      cancelled = true;
    };
    // The host keys the window by title identity, so the seed cannot change underneath.
  }, []);

  const loading = (match: LibraryFormatMatch): boolean =>
    state.states.get(matchKey(match))?.status !== 'done';

  return {
    matches: state.matches,
    states: state.states,
    isPending: (format) =>
      !state.lookupDone || state.matches.some((m) => m.format === format && loading(m)),
    isHeld: (format) =>
      state.matches.some((m) => {
        if (m.format !== format) return false;
        const match = state.states.get(matchKey(m));
        return (
          (match?.status === 'done' && match.entry !== null) || state.failed.has(matchKey(m))
        );
      }),
    settled: state.lookupDone && !state.matches.some(loading),
  };
}
