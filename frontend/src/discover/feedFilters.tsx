import { useCallback, useState } from 'react';
import { ViewOptionsGroup, ViewOptionsPills, type ViewOptionsState } from '../components/ui';

/**
 * Client-side filters of a Discover feed, over the items it has already loaded. A provider keeps
 * the choice with `useFeedFilters`, narrows its rows with `filterRows` and describes its eye key as a `FeedEye`,
 * which the Discover view draws.
 */

export type FeedSource = 'all' | 'library' | 'missing';

export interface FeedFilters {
  /** Lower-cased genre key; null for every genre. */
  readonly genre: string | null;
  readonly source: FeedSource;
  readonly setGenre: (genre: string | null) => void;
  readonly setSource: (source: FeedSource) => void;
  readonly clear: () => void;
}

export function useFeedFilters(): FeedFilters {
  const [genre, setGenre] = useState<string | null>(null);
  const [source, setSource] = useState<FeedSource>('all');
  const clear = useCallback((): void => {
    setGenre(null);
    setSource('all');
  }, []);
  return { genre, source, setGenre, setSource, clear };
}

export interface FeedFilterOption {
  readonly id: string;
  readonly label: string;
}

const genreKeyOf = (genre: string): string => genre.trim().toLowerCase();

/** The distinct genres of the loaded items, ignoring case, in alphabetical order. */
export function collectGenres<T>(
  items: readonly T[],
  getGenres: (item: T) => readonly string[] | undefined,
): FeedFilterOption[] {
  const labels = new Map<string, string>();
  for (const item of items) {
    for (const genre of getGenres(item) ?? []) {
      const id = genreKeyOf(genre);
      if (id.length > 0 && !labels.has(id)) labels.set(id, genre.trim());
    }
  }
  return [...labels]
    .map(([id, label]) => ({ id, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The chosen genre, or null once no loaded item carries it any more. */
export function activeGenre(
  selected: string | null,
  options: readonly FeedFilterOption[],
): string | null {
  return options.some((option) => option.id === selected) ? selected : null;
}

export function matchesGenre(genres: readonly string[] | undefined, genre: string | null): boolean {
  return genre === null || (genres ?? []).some((g) => genreKeyOf(g) === genre);
}

export function matchesSource(inLibrary: boolean, source: FeedSource): boolean {
  return source === 'all' || inLibrary === (source === 'library');
}

/** A list under a source filter whose items are all library items. */
export function libraryOnly<T>(items: readonly T[], source: FeedSource): readonly T[] {
  return source === 'missing' ? [] : items;
}

/** Rows narrowed to the matching items; rows left empty are dropped. */
export function filterRows<T, R extends { readonly items: readonly T[] }>(
  rows: readonly R[],
  predicate: (item: T) => boolean,
): R[] {
  return rows
    .map((row) => ({ ...row, items: row.items.filter(predicate) }))
    .filter((row) => row.items.length > 0);
}

export interface FeedFilterGroup {
  readonly title: string;
  /** The first option is the default: the group narrows nothing while it is chosen. */
  readonly options: readonly FeedFilterOption[];
  readonly value: string;
  readonly onSelect: (id: string) => void;
}

const ALL_GENRES_ID = '';

export function genreGroup(
  options: readonly FeedFilterOption[],
  genre: string | null,
  onSelect: (genre: string | null) => void,
): FeedFilterGroup | null {
  if (options.length === 0) return null;
  return {
    title: 'Genre',
    options: [{ id: ALL_GENRES_ID, label: 'All genres' }, ...options],
    value: genre ?? ALL_GENRES_ID,
    onSelect: (id) => onSelect(id === ALL_GENRES_ID ? null : id),
  };
}

const SOURCE_OPTIONS: ReadonlyArray<{ readonly id: FeedSource; readonly label: string }> = [
  { id: 'all', label: 'Everything' },
  { id: 'library', label: 'In my library' },
  { id: 'missing', label: 'Not in my library' },
];

export function sourceGroup(
  source: FeedSource,
  onSelect: (source: FeedSource) => void,
): FeedFilterGroup {
  return {
    title: 'Source',
    options: SOURCE_OPTIONS,
    value: source,
    onSelect: (id) => {
      const next = SOURCE_OPTIONS.find((option) => option.id === id);
      if (next) onSelect(next.id);
    },
  };
}

/** What a feed's eye key holds. The key itself is drawn by the Discover view, always. */
export interface FeedEye {
  /** True until the data the groups are built from has arrived. */
  readonly loading: boolean;
  readonly groups: ReadonlyArray<FeedFilterGroup | null>;
}

const presentGroups = (eye: FeedEye): FeedFilterGroup[] =>
  eye.groups.filter((group): group is FeedFilterGroup => group !== null);

export function feedEyeState(eye: FeedEye): ViewOptionsState {
  if (eye.loading) return 'loading';
  return presentGroups(eye).length === 0 ? 'empty' : 'ready';
}

/** Groups narrowing the feed right now. */
export function feedEyeActiveCount(eye: FeedEye): number {
  return presentGroups(eye).filter((group) => group.value !== group.options[0]?.id).length;
}

export function FeedFilterGroups({ eye }: { readonly eye: FeedEye }): JSX.Element {
  return (
    <>
      {presentGroups(eye).map((group) => (
        <ViewOptionsGroup key={group.title} title={group.title}>
          <ViewOptionsPills
            ariaLabel={group.title}
            items={group.options}
            activeId={group.value}
            onSelect={group.onSelect}
          />
        </ViewOptionsGroup>
      ))}
    </>
  );
}

export function NothingMatches({ onClear }: { readonly onClear: () => void }): JSX.Element {
  return (
    <div className="rounded-card border border-line-subtle bg-surface p-6 text-center">
      <p className="text-xs text-ink-secondary">Nothing matches these filters</p>
      <button type="button" onClick={onClear} className="tape-deck-btn mt-4 px-3 py-1.5 text-xs text-ink">
        Clear filters
      </button>
    </div>
  );
}
