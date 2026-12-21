import { useMemo, useState } from 'react';
import { HorizontalRail } from '../ui';

export interface GenreRowItem {
  readonly genreTags: readonly string[];
}

export interface GenreRowsProps<T extends GenreRowItem> {
  /** Items to group; each carries one-or-more genre tags. */
  readonly items: readonly T[];
  /** Renders one item into a rail card. */
  readonly renderItem: (item: T, index: number) => JSX.Element;
  readonly maxGenres?: number;
  readonly minItemsPerGenre?: number;
  readonly emptyText?: string;
  readonly seed?: string;
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(initialSeed: number): () => number {
  let state = initialSeed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithSeed<T>(list: readonly T[], seed: string): T[] {
  const copy = [...list];
  const nextRand = mulberry32(hashSeed(seed));
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    const current = copy[i];
    const target = copy[j];
    if (current !== undefined && target !== undefined) {
      copy[i] = target;
      copy[j] = current;
    }
  }
  return copy;
}

function buildGenreRows<T extends GenreRowItem>(
  items: readonly T[],
  minItemsPerGenre: number,
  maxGenres: number,
  seed: string,
): ReadonlyArray<readonly [string, readonly T[]]> {
  const grouped = new Map<string, T[]>();

  for (const item of items) {
    const seenTags = new Set<string>();
    for (const rawTag of item.genreTags) {
      const tag = rawTag.trim();
      if (!tag || seenTags.has(tag)) {
        continue;
      }
      seenTags.add(tag);
      const bucket = grouped.get(tag);
      if (bucket) {
        bucket.push(item);
      } else {
        grouped.set(tag, [item]);
      }
    }
  }

  const qualifying = Array.from(grouped.entries()).filter(
    ([, group]) => group.length >= minItemsPerGenre,
  );

  const cap = Math.max(0, maxGenres);
  return shuffleWithSeed(qualifying, seed).slice(0, cap);
}

/**
 * Groups library items by genre tag and renders a rotating subset of HorizontalRail rows.
 */
export function GenreRows<T extends GenreRowItem>({
  items,
  renderItem,
  maxGenres = 6,
  minItemsPerGenre = 2,
  emptyText = 'No genres with enough titles to display yet.',
  seed,
}: GenreRowsProps<T>): JSX.Element {
  const [fallbackSeed] = useState<string>(() => String(Math.random()));
  const activeSeed = seed ?? fallbackSeed;

  const rows = useMemo(
    () => buildGenreRows(items, minItemsPerGenre, maxGenres, activeSeed),
    [items, minItemsPerGenre, maxGenres, activeSeed],
  );

  if (rows.length === 0) {
    return (
      <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {rows.map(([genre, genreItems]) => (
        <HorizontalRail key={genre} title={genre} count={genreItems.length}>
          {genreItems.map((item, index) => renderItem(item, index))}
        </HorizontalRail>
      ))}
    </div>
  );
}
