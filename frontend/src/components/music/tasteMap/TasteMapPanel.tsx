import { useMemo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import type { TasteMapArtist, TasteMapWindow } from '@homelobby/shared';
import type { UseTasteMapReturn } from '../../../hooks/useTasteMap';
import { AMBER, HOT, WHITE } from './tasteMapRender';
import { TasteMapCanvas } from './TasteMapCanvas';

const WINDOW_OPTIONS: ReadonlyArray<{ id: TasteMapWindow; label: string }> = [
  { id: '30d', label: '30 days' },
  { id: '365d', label: 'This year' },
  { id: 'all', label: 'All time' },
];

/** Keyboard users cannot aim at canvas lights, so the strongest ones are also offered as focusable buttons. */
const KEYBOARD_ARTIST_LIMIT = 40;

export function capitalizeGenre(name: string): string {
  return name.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

export interface TasteMapPanelProps {
  readonly taste: UseTasteMapReturn;
  /** Opens the artist's detail page; the host resolves discovery id or library fallback. */
  readonly onOpenArtist: (artist: TasteMapArtist) => void;
}

function MapButton({
  onClick,
  children,
  accent = false,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly accent?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`tape-deck-btn inline-flex min-h-[40px] items-center px-3 py-1 text-micro sm:min-h-8 ${accent ? 'text-amber' : 'text-neutral-200'}`}
    >
      {children}
    </button>
  );
}

/** Music Discover's Map view: window switch, legend, the canvas, and the card for what you tapped. */
export function TasteMapPanel({ taste, onOpenArtist }: TasteMapPanelProps): JSX.Element {
  const { data, selection, setSelection, selectedArtist, selectedGenre, hiddenArtists, hiddenGenres } = taste;

  const genres = useMemo(
    () => (data?.genres ?? []).filter((g) => !hiddenGenres.has(g.name.trim().toLowerCase())),
    [data, hiddenGenres],
  );
  const artists = useMemo(() => {
    const shown = new Set(genres.map((g) => g.name));
    return (data?.artists ?? []).filter(
      (a) => shown.has(a.genre) && !hiddenArtists.has(a.name.trim().toLowerCase()),
    );
  }, [data, genres, hiddenArtists]);
  const links = data?.links ?? [];

  const ariaLabel = useMemo(() => {
    const top = [...genres]
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3)
      .map((g) => capitalizeGenre(g.name));
    return top.length > 0
      ? `Your taste map: ${top.join(', ')} are your biggest genres.`
      : 'Your taste map is empty.';
  }, [genres]);

  const keyboardArtists = useMemo(
    () => [...artists].sort((a, b) => b.weight - a.weight).slice(0, KEYBOARD_ARTIST_LIMIT),
    [artists],
  );

  const showArtist = selectedArtist && artists.some((a) => a.key === selectedArtist.key) ? selectedArtist : null;
  const showGenre = selectedGenre && genres.some((g) => g.name === selectedGenre.name) ? selectedGenre : null;
  const isBuilding = taste.isBuilding;
  const isEmpty = data !== null && !isBuilding && genres.length === 0;

  const hideArtist = (artist: TasteMapArtist): void => {
    void taste.sendFeedback('hide_artist', artist.name);
    setSelection(null);
  };
  const hideGenre = (name: string): void => {
    void taste.sendFeedback('hide_genre', name);
    setSelection(null);
  };

  return (
    <section aria-label="Taste map" className="flex min-h-0 flex-1 flex-col gap-2">
      <div role="group" aria-label="Map time window" className="flex flex-wrap gap-1.5">
        {WINDOW_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={taste.window === opt.id}
            data-active={taste.window === opt.id ? 'true' : undefined}
            onClick={() => taste.setWindow(opt.id)}
            className={`tape-deck-btn inline-flex min-h-[40px] items-center px-3 py-1 text-micro sm:min-h-8 ${taste.window === opt.id ? 'text-amber' : 'text-neutral-200'}`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="relative h-[60dvh] min-h-[320px] overflow-hidden rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        {data !== null && !isBuilding && !isEmpty && (
          <TasteMapCanvas
            genres={genres}
            artists={artists}
            links={links}
            selection={selection}
            onSelect={setSelection}
            ariaLabel={ariaLabel}
          />
        )}
        {(isBuilding || (data === null && taste.isLoading)) && (
          <div className="flex h-full flex-col items-center gap-3 p-3" role="status">
            <p className="font-mono text-xs text-[var(--text-secondary)]">Your first map can take a few minutes.</p>
            <div className="flex min-h-0 flex-1 items-center justify-center text-amber">
              <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" />
            </div>
          </div>
        )}
        {taste.error && !taste.isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center">
            <p className="font-mono text-xs text-red-300">{taste.error}</p>
            <MapButton onClick={taste.reload}>Try again</MapButton>
          </div>
        )}
        {isEmpty && !taste.error && (
          <div className="flex h-full items-center justify-center p-6 text-center font-mono text-sm text-neutral-500">
            Play some music or pick artists in Make Discovery Yours, and your map will light up.
          </div>
        )}
        {data !== null && taste.isLoading && !isBuilding && (
          <div className="pointer-events-none absolute right-2 top-2 font-mono text-micro uppercase tracking-wider text-[var(--text-muted)]">
            Updating…
          </div>
        )}
        {(showArtist || showGenre) && (
          <div className="absolute inset-x-0 bottom-0 p-2 sm:right-auto sm:max-w-sm">
            <div
              role="region"
              aria-label={showArtist ? `Selected artist ${showArtist.name}` : 'Selected genre'}
              className="space-y-2 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 shadow-lg"
            >
              {showArtist && (
                <>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-white">{showArtist.name}</p>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {capitalizeGenre(showArtist.genre)} · {showArtist.owned ? 'In your library' : 'To discover'}
                      {showArtist.liked ? ' · Liked' : ''}
                    </p>
                    {showArtist.reason && <p className="mt-1 break-words text-xs text-[var(--text-muted)]">{showArtist.reason}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(showArtist.discoveryId || showArtist.libraryArtistId) && (
                      <MapButton accent onClick={() => onOpenArtist(showArtist)}>
                        Open artist
                      </MapButton>
                    )}
                    <MapButton onClick={() => void taste.sendFeedback('more_artist', showArtist.name)}>More like this</MapButton>
                    <MapButton onClick={() => hideArtist(showArtist)}>Not for me</MapButton>
                    <MapButton onClick={() => setSelection(null)}>Close</MapButton>
                  </div>
                </>
              )}
              {showGenre && (
                <>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-white">{capitalizeGenre(showGenre.name)}</p>
                    <p className="text-xs text-[var(--text-secondary)]">Genre</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <MapButton accent onClick={() => void taste.sendFeedback('like_genre', showGenre.name)}>Like</MapButton>
                    <MapButton onClick={() => hideGenre(showGenre.name)}>Hide</MapButton>
                    <MapButton onClick={() => setSelection(null)}>Close</MapButton>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      {data !== null && !isBuilding && !isEmpty && (
        <ul aria-label="Artists on the map" className="sr-only focus-within:not-sr-only focus-within:flex focus-within:flex-wrap focus-within:gap-1.5">
          {keyboardArtists.map((a) => (
            <li key={a.key}>
              <MapButton onClick={() => setSelection({ kind: 'artist', key: a.key })}>{a.name}</MapButton>
            </li>
          ))}
        </ul>
      )}
      {taste.notice && (
        <p role="status" className={`font-mono text-micro ${taste.notice.tone === 'error' ? 'text-red-300' : 'text-[var(--text-secondary)]'}`}>
          {taste.notice.message}
        </p>
      )}
      <footer
        aria-label="Map legend"
        className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono"
      >
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro uppercase tracking-wider text-[var(--text-muted)]">
          <span>Legend</span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: `rgb(${AMBER})` }} />
            your music
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: `rgb(${HOT})`, boxShadow: `0 0 4px rgb(${HOT})` }}
            />
            liked
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: `rgb(${WHITE})` }} />
            to discover
          </span>
        </p>
      </footer>
    </section>
  );
}
