import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Mic2, Search, X } from 'lucide-react';
import type {
  ArtistSuggestion,
  FavoriteArtist,
  FavoriteArtistsResponse,
  RatingServer,
} from '@homelobby/shared';
import {
  fetchArtistSuggestions,
  fetchFavoriteArtists,
  saveFavoriteArtists,
  skipMusicOnboarding,
} from '../../services/accountApi';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import { useTasteSettings } from '../../hooks/useTasteSettings';
import { useTasteSources } from '../../hooks/useTasteSources';
import { StatusChip } from '../ui';
import {
  DEFAULT_ARTIST_RATING,
  MAX_FAVORITE_ARTISTS,
  initialsOf,
  mergeSuggestions,
  pickKey,
  toFavoriteInputs,
  type ArtistPick,
} from './artistPicks';
import {
  MIN_SUGGESTED_PICKS,
  genreOptionsFor,
  picksChanged,
  seedsFor,
  shouldSaveBeforeNext,
  type PickStep,
} from './artistPickerFlow';
import { GenreChoiceGrid, nextGenreChoice, genreChoiceOf } from './GenreChoiceGrid';
import { ListenBrainzStep } from './ListenBrainzStep';

export type { PickStep } from './artistPickerFlow';

export interface ArtistPickerModalProps {
  readonly open: boolean;
  readonly csrfToken: string | null;
  readonly initial: readonly FavoriteArtist[];
  readonly onClose: () => void;
  /** Called each time the artist picks were stored; the modal stays open for the next steps. */
  readonly onSaved: (res: FavoriteArtistsResponse) => void;
  /** `onboarding` offers "Skip for now"; `edit` (default) offers Cancel. */
  readonly mode?: 'onboarding' | 'edit';
  /** Which step shows when the modal opens. Defaults to the artist step. */
  readonly initialStep?: PickStep;
  /** Called after the genre choices were stored. */
  readonly onGenresSaved?: () => void;
  /** Called with the closing message once the user finishes the last step. */
  readonly onFinished?: (message: string) => void;
}

const SKELETON_TILES = Array.from({ length: 8 }, (_, i) => i);

/** Initials disc and photo share one square box, so the tile never changes size when the picture arrives. */
function ArtistImage({ name, src }: { readonly name: string; readonly src: string }): JSX.Element {
  const [failed, setFailed] = useState<boolean>(false);
  const [loaded, setLoaded] = useState<boolean>(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) setLoaded(true);
  }, [src]);
  const showImage = Boolean(src) && !failed;
  return (
    <span className="relative block aspect-square w-full max-w-[5.5rem] shrink-0">
      <span
        className="absolute inset-0 flex items-center justify-center rounded-full border border-line-subtle bg-card text-xs font-bold text-neutral-400"
        aria-hidden="true"
      >
        {initialsOf(name)}
      </span>
      {showImage ? (
        <img
          ref={imgRef}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 h-full w-full rounded-full border border-line-subtle bg-card object-cover transition-opacity duration-200 motion-reduce:transition-none ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}
    </span>
  );
}

function SkeletonTile(): JSX.Element {
  return (
    <div
      className="flex animate-pulse flex-col items-center gap-2 rounded-[4px] border border-line-subtle bg-card p-3 pt-4"
      aria-hidden="true"
    >
      <span className="block aspect-square w-full max-w-[5.5rem] rounded-full bg-obsidian" />
      <span className="block h-5 w-3/4 rounded-[3px] bg-obsidian" />
    </div>
  );
}

interface ArtistTileProps {
  readonly artist: ArtistSuggestion;
  readonly selected: boolean;
  readonly onToggle: (artist: ArtistSuggestion) => void;
}

const ArtistTile = memo(function ArtistTile({ artist, selected, onToggle }: ArtistTileProps): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={artist.name}
      onClick={() => onToggle(artist)}
      className={`relative flex min-h-[44px] flex-col items-center gap-2 rounded-[4px] border p-3 pt-4 text-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber ${
        selected ? 'border-amber bg-amber/10 ring-1 ring-amber' : 'border-line-subtle bg-card hover:border-amber/45'
      }`}
    >
      {selected ? (
        <span className="absolute right-1.5 top-1.5">
          <StatusChip tone="success" label="Picked" icon={<Check aria-hidden="true" />} />
        </span>
      ) : null}
      <ArtistImage name={artist.name} src={artist.imageUrl} />
      <span className="block h-5 w-full truncate text-xs font-semibold leading-5 text-white" title={artist.name}>
        {artist.name}
      </span>
    </button>
  );
});

export interface ArtistPickerBodyProps {
  readonly picks: readonly ArtistPick[];
  readonly shown: readonly ArtistSuggestion[];
  readonly query: string;
  readonly searching: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly limitMessage: string | null;
  readonly searchId: string;
  readonly ratingServers: readonly RatingServer[];
  readonly share: boolean;
  /** True when the picks changed since the "More like" list was last fetched. */
  readonly seedsChanged: boolean;
  readonly onQueryChange: (value: string) => void;
  readonly onToggle: (suggestion: ArtistSuggestion) => void;
  readonly onRemove: (key: string) => void;
  readonly onShareChange: (value: boolean) => void;
  readonly onRefreshSuggestions: () => void;
}

/** Step 1: search and pick artists. */
export function ArtistPickerBody({
  picks,
  shown,
  query,
  searching,
  loading,
  error,
  limitMessage,
  searchId,
  ratingServers,
  share,
  seedsChanged,
  onQueryChange,
  onToggle,
  onRemove,
  onShareChange,
  onRefreshSuggestions,
}: ArtistPickerBodyProps): JSX.Element {
  const pickedKeys = new Set(picks.map(pickKey));
  const showShare = ratingServers.length > 0;
  const showStars = ratingServers.some((s) => s.stars);
  const serverNames = ratingServers.map((s) => s.name).join(', ');
  const showSkeletons = loading && shown.length === 0;
  const heading = searching ? 'Search results' : picks.length > 0 ? 'More like your picks' : 'Trending now';
  const shareId = `${searchId}-share`;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div>
        <label htmlFor={searchId} className="sr-only">
          Search for an artist
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-3 h-4 w-4 text-[var(--text-muted)]"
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
            className="h-11 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian pl-8 pr-3 text-xs text-white placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none sm:h-9"
          />
        </div>
      </div>

      <section aria-label="Your picks" className="shrink-0 space-y-2">
        <div className="flex h-5 items-center justify-between gap-2">
          <h3 className="font-mono text-micro uppercase tracking-wider text-[var(--text-secondary)]">Your picks</h3>
          {limitMessage ? (
            <span className="truncate font-mono text-micro text-status-error" role="alert">
              {limitMessage}
            </span>
          ) : (
            <span className="truncate font-mono text-micro text-[var(--text-muted)]">
              {picks.length} picked
              {picks.length < MIN_SUGGESTED_PICKS ? ` (${MIN_SUGGESTED_PICKS} or more works best)` : ''}
            </span>
          )}
        </div>
        <ul className="flex h-11 flex-nowrap items-center gap-2 overflow-x-auto">
          {picks.map((pick) => {
            const key = pickKey(pick);
            return (
              <li
                key={key}
                className="flex h-8 shrink-0 items-center gap-1 rounded-[3px] border border-amber/40 bg-amber/10 pl-2 pr-1"
              >
                <span className="max-w-[10rem] truncate text-xs font-semibold text-white">{pick.name}</span>
                <button
                  type="button"
                  onClick={() => onRemove(key)}
                  aria-label={`Remove ${pick.name}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] text-neutral-300 hover:bg-black/40 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {showShare ? (
        <div className="shrink-0 space-y-1">
          <label htmlFor={shareId} className="flex min-h-[44px] items-center gap-2 text-xs text-white sm:min-h-0">
            <input
              id={shareId}
              name="share_ratings"
              type="checkbox"
              checked={share}
              onChange={(e) => onShareChange(e.target.checked)}
              className="h-4 w-4 accent-amber"
            />
            <span>{`Also tell ${serverNames} you like these`}</span>
          </label>
          <p className="text-micro text-neutral-400">
            Sets a rating on your own account there so its own mixes lean your way. Nothing else is changed.
            {showStars ? '' : ' It marks them as favourites.'}
          </p>
          <p className={`h-4 text-micro text-neutral-400 ${share && showStars ? '' : 'invisible'}`}>
            Picks get ★★★★★ — change stars any time in Account
          </p>
        </div>
      ) : null}

      <section aria-label={heading} className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex h-8 shrink-0 items-center justify-between gap-2">
          <h3 className="font-mono text-micro uppercase tracking-wider text-[var(--text-secondary)]">{heading}</h3>
          {!searching && seedsChanged && picks.length > 0 ? (
            <button
              type="button"
              onClick={onRefreshSuggestions}
              className="tape-deck-btn h-8 px-3 text-micro text-neutral-200"
            >
              Refresh suggestions
            </button>
          ) : null}
        </div>
        <div className="modal-body-scroll min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <p
              role="alert"
              className="mb-2 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
            >
              {error}
            </p>
          ) : null}
          {!searching && picks.length === 0 && shown.length === 0 && !showSkeletons ? (
            <p className="text-xs text-neutral-400">Search for an artist to start</p>
          ) : null}
          {searching && !loading && !error && shown.length === 0 ? (
            <p className="text-xs text-neutral-400">No artists found.</p>
          ) : null}
          {showSkeletons ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {SKELETON_TILES.map((i) => (
                <SkeletonTile key={i} />
              ))}
            </div>
          ) : null}
          {shown.length > 0 ? (
            <div
              className={`grid grid-cols-2 gap-2 transition-opacity sm:grid-cols-3 md:grid-cols-4 ${
                loading ? 'opacity-60' : 'opacity-100'
              }`}
              aria-busy={loading}
            >
              {shown.map((artist) => (
                <ArtistTile
                  key={pickKey(artist)}
                  artist={artist}
                  selected={pickedKeys.has(pickKey(artist))}
                  onToggle={onToggle}
                />
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

const STEP_TITLES: Record<PickStep, string> = {
  artists: 'Pick a few artists you love',
  genres: 'What do you listen to?',
  listenbrainz: 'Connect ListenBrainz',
};

const STEP_SUBTITLES: Record<PickStep, string> = {
  artists: "Step 1 of 3. We'll tailor Discover and your mixes to them. You can change this any time in Account.",
  genres: 'Step 2 of 3. Tap once to like, twice to hide. You can change this any time in Account.',
  listenbrainz: 'Step 3 of 3. Picks from your full listening history, and your likes teach ListenBrainz too.',
};

const PLAIN_SUBTITLE = "We'll tailor Discover and your mixes to them. You can change this any time in Account.";

export function ArtistPickerModal({
  open,
  csrfToken,
  initial,
  onClose,
  onSaved,
  mode = 'edit',
  initialStep = 'artists',
  onGenresSaved,
  onFinished,
}: ArtistPickerModalProps): JSX.Element | null {
  useHistoryLayer(open, onClose);
  const searchId = useId();
  const titleId = `${searchId}-title`;
  const sources = useTasteSources(open);
  // Genres and ListenBrainz only exist when a taste source does; without one this is a single save step.
  const tasteEnabled = sources.sourceId !== null;
  const taste = useTasteSettings(open && tasteEnabled, csrfToken);

  const [step, setStep] = useState<PickStep>(initialStep);
  const [picks, setPicks] = useState<ArtistPick[]>([]);
  const [saved, setSaved] = useState<readonly FavoriteArtist[]>([]);
  const [share, setShare] = useState<boolean>(false);
  const [savedShare, setSavedShare] = useState<boolean>(false);
  const [ratingServers, setRatingServers] = useState<readonly RatingServer[]>([]);
  const [query, setQuery] = useState<string>('');
  const [debounced, setDebounced] = useState<string>('');
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [appliedSeeds, setAppliedSeeds] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<readonly ArtistSuggestion[]>([]);
  const [results, setResults] = useState<readonly ArtistSuggestion[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lbConnected, setLbConnected] = useState<boolean>(false);
  const [likedGenres, setLikedGenres] = useState<ReadonlySet<string>>(new Set());
  const [hiddenGenres, setHiddenGenres] = useState<ReadonlySet<string>>(new Set());
  const [genresTouched, setGenresTouched] = useState<boolean>(false);

  // Seed the draft from the saved state each time the modal opens.
  useEffect(() => {
    if (!open) return;
    setStep(initialStep);
    setGenresTouched(false);
    setPicks([...initial]);
    setSaved(initial);
    setShare(false);
    setSavedShare(false);
    setQuery('');
    setDebounced('');
    setLimitMessage(null);
    setError(null);
    setSuggestions([]);
    setResults([]);
    setAppliedSeeds(seedsFor(initial));
    // Reset only when the modal opens; later `initial` changes must not clobber edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Share switch and rating servers come from the saved favourites record.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetchFavoriteArtists()
      .then((res) => {
        if (cancelled) return;
        setRatingServers(res.ratingServers);
        setShare(res.shareRatings);
        setSavedShare(res.shareRatings);
      })
      .catch((err: unknown) => {
        console.warn('Could not load favourite artist settings', err instanceof Error ? err.message : err);
      });
    return () => {
      cancelled = true;
    };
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

  const searching = debounced.trim().length > 0;
  const seedKey = appliedSeeds.join('\n');

  // "More like your picks" loads on open and on Refresh, never on every pick.
  useEffect(() => {
    if (!open || step !== 'artists') return;
    let cancelled = false;
    setLoading(true);
    setSearchError(null);
    const request = searching
      ? fetchArtistSuggestions({ q: debounced.trim() })
      : fetchArtistSuggestions(appliedSeeds.length > 0 ? { seeds: appliedSeeds } : {});
    request
      .then((res) => {
        if (cancelled) return;
        if (searching) setResults(res.items);
        else setSuggestions((prev) => mergeSuggestions(prev, res.items));
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (searching) setResults([]);
        setLoading(false);
        setSearchError(err instanceof Error ? err.message : 'Unable to load artists.');
      });
    return () => {
      cancelled = true;
    };
    // appliedSeeds is read through seedKey so the effect re-runs only when the seeds really change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, searching, searching ? debounced.trim() : seedKey]);

  // Seed the genre draft from the server until the user touches a chip.
  const tasteData = taste.data;
  useEffect(() => {
    if (!open || genresTouched || !tasteData) return;
    setLikedGenres(new Set(tasteData.likedGenres));
    setHiddenGenres(new Set(tasteData.hiddenGenres));
  }, [open, genresTouched, tasteData]);

  const genreOptions = useMemo(() => genreOptionsFor(tasteData), [tasteData]);
  const currentSeeds = useMemo(() => seedsFor(picks), [picks]);
  const seedsChanged = currentSeeds.join('\n') !== seedKey;
  const shown = searching ? results : suggestions;
  const showShare = ratingServers.length > 0;

  const cycleGenre = useCallback(
    (genre: string): void => {
      const next = nextGenreChoice(genreChoiceOf(genre, likedGenres, hiddenGenres));
      setGenresTouched(true);
      setLikedGenres((prev) => {
        const out = new Set(prev);
        if (next === 'liked') out.add(genre);
        else out.delete(genre);
        return out;
      });
      setHiddenGenres((prev) => {
        const out = new Set(prev);
        if (next === 'hidden') out.add(genre);
        else out.delete(genre);
        return out;
      });
    },
    [likedGenres, hiddenGenres],
  );

  const toggle = useCallback(
    (artist: ArtistSuggestion): void => {
      const key = pickKey(artist);
      if (picks.some((p) => pickKey(p) === key)) {
        setLimitMessage(null);
        setPicks(picks.filter((p) => pickKey(p) !== key));
        return;
      }
      if (picks.length >= MAX_FAVORITE_ARTISTS) {
        setLimitMessage(`You can pick up to ${MAX_FAVORITE_ARTISTS} artists. Remove one to add another.`);
        return;
      }
      setPicks([
        ...picks,
        { name: artist.name, deezerId: artist.deezerId, imageUrl: artist.imageUrl, rating: DEFAULT_ARTIST_RATING },
      ]);
    },
    [picks],
  );

  const removePickByKey = useCallback((key: string): void => {
    setLimitMessage(null);
    setPicks((prev) => prev.filter((p) => pickKey(p) !== key));
  }, []);

  const changed = picksChanged(saved, picks, share, savedShare);

  /** Stores the artists when needed. Resolves true when it is fine to go on. */
  const persistArtists = async (): Promise<boolean> => {
    if (!shouldSaveBeforeNext(mode, changed, picks.length)) return true;
    if (!csrfToken) {
      setError('Session expired. Reload and try again.');
      return false;
    }
    if (picks.length < 1) {
      setError('Pick at least one artist to save.');
      return false;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await saveFavoriteArtists(
        { artists: toFavoriteInputs(picks), ...(showShare ? { shareRatings: share } : {}) },
        csrfToken,
      );
      setSaved(res.artists);
      setSavedShare(res.shareRatings);
      onSaved(res);
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save favourite artists.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleNext = async (): Promise<void> => {
    if (!(await persistArtists())) return;
    if (!tasteEnabled) {
      onClose();
      return;
    }
    void taste.reload();
    setStep('genres');
  };

  const handleSaveGenres = async (): Promise<void> => {
    const ok = await taste.saveGenres(Array.from(likedGenres), Array.from(hiddenGenres));
    if (ok) {
      onGenresSaved?.();
      setStep('listenbrainz');
    }
  };

  const handleSkip = async (): Promise<void> => {
    if (!csrfToken) {
      setError('Session expired. Reload and try again.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await skipMusicOnboarding(csrfToken);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not hide this');
    } finally {
      setSaving(false);
    }
  };

  const handleFinish = (): void => {
    onFinished?.('Discover will update shortly');
    onClose();
  };

  const handleLbConnected = useCallback((connected: boolean): void => setLbConnected(connected), []);

  if (!open) return null;

  const footerButton = 'tape-deck-btn inline-flex h-11 items-center gap-1.5 px-4 text-micro disabled:opacity-50 sm:h-8 sm:px-3';
  const footer =
    step === 'artists' ? (
      <>
        {mode === 'onboarding' ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSkip()}
            className={`${footerButton} text-neutral-300`}
          >
            Skip for now
          </button>
        ) : (
          <button type="button" disabled={saving} onClick={onClose} className={`${footerButton} text-neutral-300`}>
            Cancel
          </button>
        )}
        <button
          type="button"
          data-active="true"
          disabled={saving}
          onClick={() => void handleNext()}
          className={`${footerButton} text-amber`}
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
          {tasteEnabled ? 'Next' : saving ? 'Saving...' : 'Save artists'}
        </button>
      </>
    ) : step === 'listenbrainz' ? (
      <>
        <button type="button" onClick={() => setStep('genres')} className={`${footerButton} text-neutral-300`}>
          Back
        </button>
        <button
          type="button"
          data-active={lbConnected ? 'true' : undefined}
          onClick={handleFinish}
          className={`${footerButton} ${lbConnected ? 'text-amber' : 'text-neutral-300'}`}
        >
          {lbConnected ? 'Done' : 'Skip'}
        </button>
      </>
    ) : (
      <>
        <button
          type="button"
          disabled={taste.isSaving}
          onClick={() => setStep('artists')}
          className={`${footerButton} text-neutral-300`}
        >
          Back
        </button>
        <button
          type="button"
          data-active="true"
          disabled={taste.isSaving || taste.isLoading}
          onClick={() => void handleSaveGenres()}
          className={`${footerButton} text-amber`}
        >
          {taste.isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
          Save
        </button>
      </>
    );

  const genreBody = (
    <div className="modal-body-scroll flex h-full min-h-0 flex-col gap-3 overflow-y-auto">
      {taste.error ? (
        <p
          role="alert"
          className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {taste.error}
        </p>
      ) : null}
      {taste.isLoading && !tasteData ? (
        <div className="flex items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Loading
        </div>
      ) : genreOptions.length === 0 ? (
        <p className="text-xs text-neutral-400">Play some music or pick artists first, and genres will show up here.</p>
      ) : (
        <GenreChoiceGrid
          genres={genreOptions}
          liked={likedGenres}
          hidden={hiddenGenres}
          disabled={taste.isSaving}
          onCycle={cycleGenre}
        />
      )}
    </div>
  );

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
        aria-labelledby={titleId}
        className="flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:h-[min(85dvh,44rem)] sm:max-w-3xl sm:rounded-[4px]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line-subtle px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Mic2 className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
              <h2 id={titleId} className="font-mono text-xs font-bold uppercase tracking-wider text-white">
                {STEP_TITLES[step]}
              </h2>
            </div>
            <p className="mt-1 text-micro text-[var(--text-secondary)]">
              {tasteEnabled ? STEP_SUBTITLES[step] : PLAIN_SUBTITLE}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close favourite artists"
            className="tape-deck-btn inline-flex h-11 w-11 shrink-0 items-center justify-center p-0 text-neutral-300 sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden p-4">
          {step === 'listenbrainz' ? (
            <ListenBrainzStep csrfToken={csrfToken} onConnectedChange={handleLbConnected} />
          ) : step === 'genres' ? (
            genreBody
          ) : (
            <ArtistPickerBody
              picks={picks}
              shown={shown}
              query={query}
              searching={searching}
              loading={loading}
              error={searchError ?? error}
              limitMessage={limitMessage}
              searchId={searchId}
              ratingServers={ratingServers}
              share={share}
              seedsChanged={seedsChanged}
              onQueryChange={setQuery}
              onToggle={toggle}
              onRemove={removePickByKey}
              onShareChange={setShare}
              onRefreshSuggestions={() => setAppliedSeeds(currentSeeds)}
            />
          )}
        </div>
        {step !== 'artists' && error ? (
          <p role="alert" className="mx-4 mb-2 text-xs text-status-error">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2 border-t border-line-subtle p-3">{footer}</div>
      </div>
    </div>
  );
}
