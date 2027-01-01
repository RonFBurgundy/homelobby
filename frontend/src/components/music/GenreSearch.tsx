import { useEffect, useId, useState } from 'react';
import { genreKey } from '@homelobby/shared';
import { searchTasteGenres } from '../../services/musicTasteApi';
import { fieldInputClass } from '../ui';
import type { GenreTarget } from './useTasteGenres';

const DEBOUNCE_MS = 250;

export interface GenreSearchProps {
  readonly disabled: boolean;
  readonly liked: readonly string[];
  readonly onPick: (name: string, target: GenreTarget) => void;
}

interface SearchState {
  readonly q: string;
  readonly genres: readonly string[];
  readonly error: string | null;
}

/** Type to find a genre; a result likes it, its second button hides it. */
export function GenreSearch({ disabled, liked, onPick }: GenreSearchProps): JSX.Element {
  const id = useId();
  const [query, setQuery] = useState<string>('');
  const [result, setResult] = useState<SearchState | null>(null);
  const q = query.trim();

  useEffect(() => {
    if (!q) {
      setResult(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchTasteGenres(q)
        .then((genres) => {
          if (!cancelled) setResult({ q, genres, error: null });
        })
        .catch((err: unknown) => {
          console.warn('Genre search failed', err instanceof Error ? err.message : err);
          if (!cancelled) {
            setResult({ q, genres: [], error: err instanceof Error ? err.message : 'Search failed' });
          }
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q]);

  const current = result && result.q === q ? result : null;
  const likedKeys = new Set(liked.map(genreKey));
  // A name the search does not list can still be added; the taste service decides whether it is a genre.
  const custom = current && !current.genres.some((g) => genreKey(g) === genreKey(q)) ? q : null;
  const rows = current ? [...current.genres, ...(custom ? [custom] : [])] : [];

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="sr-only">
        Search genres
      </label>
      <input
        id={id}
        name="genreSearch"
        type="search"
        maxLength={60}
        autoComplete="off"
        disabled={disabled}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search genres"
        className={fieldInputClass()}
      />
      {current?.error ? (
        <p role="alert" className="text-xs text-status-error">
          {current.error}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul
          aria-label="Genre results"
          className="max-h-56 divide-y divide-line-subtle overflow-y-auto rounded-ctl border border-line bg-card"
        >
          {rows.map((genre) => {
            const isLiked = likedKeys.has(genreKey(genre));
            const isCustom = genre === custom;
            return (
              <li key={genre} className="flex items-center gap-2 px-2 py-1">
                <button
                  type="button"
                  disabled={disabled || isLiked}
                  onClick={() => onPick(genre, 'liked')}
                  className="min-h-10 flex-1 text-left text-xs text-ink hover:text-amber disabled:text-ink-muted"
                >
                  {isCustom ? `Add "${genre}"` : genre}
                </button>
                {isLiked ? <span className="text-micro uppercase text-amber">Liked</span> : null}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(genre, 'hidden')}
                  aria-label={`Hide ${genre}`}
                  className="tape-deck-btn h-8 px-3 text-micro text-ink-secondary disabled:opacity-50"
                >
                  Hide
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
