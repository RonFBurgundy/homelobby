import { memo } from 'react';

export type GenreChoice = 'neutral' | 'liked' | 'hidden';

/** One tap likes, a second hides, a third clears. */
export function nextGenreChoice(choice: GenreChoice): GenreChoice {
  if (choice === 'neutral') return 'liked';
  if (choice === 'liked') return 'hidden';
  return 'neutral';
}

export function genreChoiceOf(
  genre: string,
  liked: ReadonlySet<string>,
  hidden: ReadonlySet<string>,
): GenreChoice {
  return liked.has(genre) ? 'liked' : hidden.has(genre) ? 'hidden' : 'neutral';
}

export interface GenreChoiceGridProps {
  /** Genres to offer, already ordered. */
  readonly genres: readonly string[];
  readonly liked: ReadonlySet<string>;
  readonly hidden: ReadonlySet<string>;
  readonly disabled?: boolean;
  /** Spoken names for the liked and hidden states; defaults to "liked" and "hidden". */
  readonly labels?: { readonly liked: string; readonly hidden: string };
  readonly onCycle: (genre: string) => void;
}

/** Three-state genre chips: neutral, liked (engaged key), hidden (struck through, dimmed). */
export const GenreChoiceGrid = memo(function GenreChoiceGrid({
  genres,
  liked,
  hidden,
  disabled = false,
  labels,
  onCycle,
}: GenreChoiceGridProps): JSX.Element {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Genres">
      {genres.map((genre) => {
        const choice = genreChoiceOf(genre, liked, hidden);
        const spoken =
          choice === 'neutral'
            ? 'not chosen'
            : choice === 'liked'
              ? (labels?.liked ?? 'liked')
              : (labels?.hidden ?? 'hidden');
        return (
          <li key={genre}>
            <button
              type="button"
              data-active={choice === 'liked' ? 'true' : undefined}
              disabled={disabled}
              aria-label={`${genre}: ${spoken}`}
              onClick={() => onCycle(genre)}
              className={`tape-deck-btn min-h-[44px] px-3 text-micro disabled:opacity-50 sm:min-h-[32px] ${
                choice === 'hidden' ? 'line-through opacity-50' : choice === 'liked' ? 'text-amber' : 'text-neutral-300'
              }`}
            >
              {genre}
            </button>
          </li>
        );
      })}
    </ul>
  );
});
