import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Mic2, Search, Star, X } from 'lucide-react';
import type {
  ArtistSuggestion,
  FavoriteArtist,
  FavoriteArtistsResponse,
} from '@homelobby/shared';
import { fetchArtistSuggestions, saveFavoriteArtists } from '../../services/accountApi';
import { ArtCard, StatusChip } from '../ui';
import {
  MAX_FAVORITE_ARTISTS,
  isPicked,
  removePick,
  setPickRating,
  toFavoriteInputs,
  togglePick,
  type ArtistPick,
} from './artistPicks';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';

export interface ArtistPickerModalProps {
  readonly open: boolean;
  readonly csrfToken: string | null;
  readonly initial: readonly FavoriteArtist[];
  readonly onClose: () => void;
  readonly onSaved: (res: FavoriteArtistsResponse) => void;
}

export interface ArtistPickerBodyProps {
  readonly picks: readonly ArtistPick[];
  readonly suggestions: readonly ArtistSuggestion[];
  readonly query: string;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly searchId: string;
  readonly onQueryChange: (value: string) => void;
  readonly onToggle: (suggestion: ArtistSuggestion) => void;
  readonly onRate: (name: string, rating: number) => void;
  readonly onRemove: (name: string) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

const STAR_VALUES = [1, 2, 3, 4, 5] as const;

export function ArtistPickerBody({
  picks,
  suggestions,
  query,
  loading,
  saving,
  error,
  searchId,
  onQueryChange,
  onToggle,
  onRate,
  onRemove,
  onSave,
  onCancel,
}: ArtistPickerBodyProps): JSX.Element {
  const hasQuery = query.trim().length > 0;
  return (
    <>
      <div className="modal-body-scroll flex-1 space-y-4 overflow-y-auto p-4">
        <section aria-label="Your picks" className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-mono text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Your picks
            </h3>
            <span className="font-mono text-micro text-[var(--text-muted)]">
              {picks.length} / {MAX_FAVORITE_ARTISTS}
            </span>
          </div>
          {picks.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">Pick at least one artist to save.</p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2 2xl:grid-cols-3">
              {picks.map((pick) => (
                <li
                  key={pick.name}
                  className="flex items-center justify-between gap-2 rounded-[3px] border border-line-subtle bg-card px-2 py-1.5"
                >
                  <span className="min-w-0 truncate text-xs font-semibold text-white">
                    {pick.name}
                  </span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {STAR_VALUES.map((n) => (
                      <button
                        key={n}
                        type="button"
                        aria-label={`Rate ${pick.name} ${n} stars`}
                        aria-pressed={pick.rating === n}
                        onClick={() => onRate(pick.name, n)}
                        className="inline-flex h-8 w-6 items-center justify-center"
                      >
                        <Star
                          className={`h-3.5 w-3.5 ${n <= pick.rating ? 'fill-amber text-amber' : 'text-ink-muted'}`}
                          aria-hidden="true"
                        />
                      </button>
                    ))}
                    <button
                      type="button"
                      aria-label={`Remove ${pick.name}`}
                      onClick={() => onRemove(pick.name)}
                      className="tape-deck-btn ml-1 inline-flex h-8 w-8 items-center justify-center p-0 text-neutral-300"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div>
          <label
            htmlFor={searchId}
            className="mb-1.5 block font-mono text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
          >
            Search artists
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              id={searchId}
              name="artistSearch"
              type="search"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search for an artist"
              autoComplete="off"
              autoFocus
              className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian pl-8 pr-3 text-xs text-white placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
            />
          </div>
        </div>

        <section aria-label={hasQuery ? 'Search results' : 'More like your picks'} className="space-y-2">
          <h3 className="font-mono text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            {hasQuery ? 'Results' : 'More like your picks'}
          </h3>
          {loading ? (
            <p className="text-xs text-[var(--text-muted)]">Loading artists...</p>
          ) : suggestions.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No artists found.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {suggestions.map((s) => {
                const picked = isPicked(picks, s.name);
                return (
                  <ArtCard
                    key={`${s.deezerId}-${s.name}`}
                    aspect="square"
                    imageUrl={s.imageUrl || null}
                    imageAlt={s.name}
                    placeholderIcon={<Mic2 className="h-8 w-8" aria-hidden="true" />}
                    title={s.name}
                    status={
                      picked ? (
                        <StatusChip
                          tone="success"
                          label="Picked"
                          icon={<Check aria-hidden="true" />}
                        />
                      ) : undefined
                    }
                    onOpen={() => onToggle(s)}
                    openLabel={`${picked ? 'Unpick' : 'Pick'} ${s.name}`}
                    pressed={picked}
                  />
                );
              })}
            </div>
          )}
        </section>

        {error ? (
          <p
            role="alert"
            className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-line-subtle p-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="tape-deck-btn h-8 px-3 text-micro text-neutral-300"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={saving || picks.length < 1}
          className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
        >
          <span>{saving ? 'Saving...' : 'Save artists'}</span>
        </button>
      </div>
    </>
  );
}

export function ArtistPickerModal({
  open,
  csrfToken,
  initial,
  onClose,
  onSaved,
}: ArtistPickerModalProps): JSX.Element | null {
  useHistoryLayer(open, onClose);
  const searchId = useId();
  const [picks, setPicks] = useState<ArtistPick[]>([]);
  const [query, setQuery] = useState<string>('');
  const [debounced, setDebounced] = useState<string>('');
  const [suggestions, setSuggestions] = useState<ArtistSuggestion[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const picksRef = useRef<ArtistPick[]>(picks);
  picksRef.current = picks;

  useEffect(() => {
    if (!open) return;
    setPicks([...initial]);
    setQuery('');
    setDebounced('');
    setError(null);
    // Reset only when the modal opens; later `initial` changes must not clobber edits.
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const seedKey = useMemo(
    () =>
      picks
        .slice(0, 10)
        .map((p) => p.name)
        .join('\n'),
    [picks],
  );
  const hasQuery = debounced.trim().length > 0;
  // Seeds only matter for the empty-query "More like your picks" list; re-fetch when they change.
  const requestKey = hasQuery ? `q:${debounced.trim()}` : `s:${seedKey}`;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const names = picksRef.current.slice(0, 10).map((p) => p.name);
    const request = hasQuery
      ? fetchArtistSuggestions({ q: debounced.trim() })
      : fetchArtistSuggestions(names.length > 0 ? { seeds: names } : {});
    request
      .then((res) => {
        if (!cancelled) {
          setSuggestions(res.items);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSuggestions([]);
          setLoading(false);
          setError(err instanceof Error ? err.message : 'Unable to load artists.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, requestKey]);

  if (!open) return null;

  const handleSave = (): void => {
    if (!csrfToken) {
      setError('Session expired. Reload and try again.');
      return;
    }
    if (picks.length < 1) return;
    setSaving(true);
    setError(null);
    saveFavoriteArtists({ artists: toFavoriteInputs(picks) }, csrfToken)
      .then((res) => {
        setSaving(false);
        onSaved(res);
      })
      .catch((err: unknown) => {
        setSaving(false);
        setError(err instanceof Error ? err.message : 'Unable to save favourite artists.');
      });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${searchId}-title`}
        className="flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:h-auto sm:max-h-[90dvh] sm:max-w-4xl sm:rounded-[4px]"
      >
        <div className="flex items-center justify-between border-b border-line-subtle px-4 py-3">
          <div className="flex items-center gap-2">
            <Mic2 className="h-4 w-4 text-amber" aria-hidden="true" />
            <h2
              id={`${searchId}-title`}
              className="font-mono text-xs font-bold uppercase tracking-wider text-white"
            >
              Favourite artists
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close favourite artists"
            className="tape-deck-btn inline-flex h-8 w-8 items-center justify-center p-0 text-neutral-300"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <ArtistPickerBody
          picks={picks}
          suggestions={suggestions}
          query={query}
          loading={loading}
          saving={saving}
          error={error}
          searchId={searchId}
          onQueryChange={setQuery}
          onToggle={(s) => setPicks((prev) => togglePick(prev, s))}
          onRate={(name, rating) => setPicks((prev) => setPickRating(prev, name, rating))}
          onRemove={(name) => setPicks((prev) => removePick(prev, name))}
          onSave={handleSave}
          onCancel={onClose}
        />
      </div>
    </div>
  );
}
