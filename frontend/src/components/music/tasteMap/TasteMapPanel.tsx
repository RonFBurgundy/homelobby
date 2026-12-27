import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import type { TasteMapArtist, TasteMapGenre, TasteMapTimeline, TasteMapWindow } from '@homelobby/shared';
import type { UseTasteMapReturn } from '../../../hooks/useTasteMap';
import { useTasteMapTimeline } from '../../../hooks/useTasteMapTimeline';
import { useToast } from '../../ui';
import { TasteMapCanvas } from './TasteMapCanvas';
import { TimeScrubber, formatMonthBalloon } from './TimeScrubber';
import { genreKey } from './genreKey';

const WINDOW_OPTIONS: ReadonlyArray<{ id: TasteMapWindow; label: string }> = [
  { id: '30d', label: '30 days' },
  { id: '365d', label: 'This year' },
  { id: 'all', label: 'All time' },
];

/** Keyboard users cannot aim at canvas lights, so the strongest ones are also offered as focusable buttons. */
const KEYBOARD_ARTIST_LIMIT = 40;
const WEIGHT_BLEND_MS = 200;
const THIN_MONTH_RATIO = 0.05;

interface WeightedMapData {
  readonly genres: readonly TasteMapGenre[];
  readonly artists: readonly TasteMapArtist[];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export interface TimelineMonthTotals {
  readonly nowGenres: number;
  readonly nowArtists: number;
  readonly monthGenres: number;
  readonly monthArtists: number;
}

/**
 * Sums normalized current weights and raw timeline month weights over nodes present on the map
 * (all shown genres and owned shown artists).
 */
export function timelineMonthTotals(
  genres: readonly TasteMapGenre[],
  artists: readonly TasteMapArtist[],
  timeline: TasteMapTimeline,
  monthIndex: number,
): TimelineMonthTotals {
  let nowGenres = 0;
  let monthGenres = 0;
  for (const g of genres) {
    if (Number.isFinite(g.weight) && g.weight > 0) nowGenres += g.weight;
    if (monthIndex >= 0) {
      const value = timeline.genres[genreKey(g.name)]?.[monthIndex] ?? 0;
      if (Number.isFinite(value) && value > 0) monthGenres += value;
    }
  }

  let nowArtists = 0;
  let monthArtists = 0;
  for (const a of artists) {
    if (!a.owned) continue;
    if (Number.isFinite(a.weight) && a.weight > 0) nowArtists += a.weight;
    if (monthIndex >= 0) {
      const value = timeline.artists[a.key]?.[monthIndex] ?? 0;
      if (Number.isFinite(value) && value > 0) monthArtists += value;
    }
  }

  return { nowGenres, nowArtists, monthGenres, monthArtists };
}

/**
 * Normalises a map's genre and artist weights to 0..1: genres by max genre weight, and all artists
 * by max weight among owned artists (leaving artists unchanged when no owned artist has weight > 0).
 */
export function normalizeMapWeights(
  genres: readonly TasteMapGenre[],
  artists: readonly TasteMapArtist[],
): WeightedMapData {
  const maxGenre = genres.reduce((max, g) => (Number.isFinite(g.weight) ? Math.max(max, g.weight) : max), 0);
  const maxArtist = artists.reduce(
    (max, a) => (a.owned && Number.isFinite(a.weight) ? Math.max(max, a.weight) : max),
    0,
  );

  const nextGenres =
    maxGenre > 0
      ? genres.map((g) => {
          const weight = clamp01(g.weight / maxGenre);
          return weight === g.weight ? g : { ...g, weight };
        })
      : genres;

  const nextArtists =
    maxArtist > 0
      ? artists.map((a) => {
          const weight = clamp01(a.weight / maxArtist);
          return weight === a.weight ? a : { ...a, weight };
        })
      : artists;

  return { genres: nextGenres, artists: nextArtists };
}

/**
 * Derives weight-overridden genres and artists for a given timeline month index from already-normalised
 * map arrays. Scales each month's weights by `min(1, now / month)` (with a 1 fallback when month total is 0)
 * over map nodes only, clamping final weights to 0..1.
 * Genres match by `genreKey(name)`, artists by `key` (including artists with a non-null `reason`); absent keys become 0.
 */
export function applyTimelineWeights(
  genres: readonly TasteMapGenre[],
  artists: readonly TasteMapArtist[],
  timeline: TasteMapTimeline,
  monthIndex: number,
): WeightedMapData {
  const { nowGenres, nowArtists, monthGenres, monthArtists } = timelineMonthTotals(
    genres,
    artists,
    timeline,
    monthIndex,
  );
  const genreScale = monthGenres > 0 ? Math.min(1, nowGenres / monthGenres) : 1;
  const artistScale = monthArtists > 0 ? Math.min(1, nowArtists / monthArtists) : 1;

  const nextGenres = genres.map((g) => {
    const series = timeline.genres[genreKey(g.name)];
    const raw = series?.[monthIndex] ?? 0;
    const weight = clamp01(raw * genreScale);
    return weight === g.weight ? g : { ...g, weight };
  });
  const nextArtists = artists.map((a) => {
    const series = timeline.artists[a.key];
    const raw = series?.[monthIndex] ?? 0;
    const weight = clamp01(raw * artistScale);
    return weight === a.weight ? a : { ...a, weight };
  });
  return { genres: nextGenres, artists: nextArtists };
}

/** Status copy for the All time map status row across latest, normal, and thin months. */
export function timelineStatusText(
  timeline: TasteMapTimeline,
  monthIndex: number,
  genres: readonly TasteMapGenre[],
  artists: readonly TasteMapArtist[],
): string {
  const lastMonthIndex = timeline.months.length - 1;
  if (monthIndex >= lastMonthIndex) {
    return 'Showing all your listening.';
  }
  const activeMonth = timeline.months[monthIndex] ?? '';
  const monthLabel = formatMonthBalloon(activeMonth);
  const { nowGenres, nowArtists, monthGenres, monthArtists } = timelineMonthTotals(
    genres,
    artists,
    timeline,
    monthIndex,
  );
  const thin =
    nowArtists > 0
      ? monthArtists < nowArtists * THIN_MONTH_RATIO
      : nowGenres > 0 && monthGenres < nowGenres * THIN_MONTH_RATIO;
  if (thin) {
    return `Not much listening recorded in the 12 months ending ${monthLabel}.`;
  }
  return `Showing the 12 months ending ${monthLabel}.`;
}

function interpolateWeights(from: WeightedMapData, to: WeightedMapData, t: number): WeightedMapData {
  const fromGenreWeights = new Map(from.genres.map((g) => [g.name, g.weight]));
  const fromArtistWeights = new Map(from.artists.map((a) => [a.key, a.weight]));
  const genres = to.genres.map((g) => {
    const start = fromGenreWeights.get(g.name) ?? g.weight;
    const weight = clamp01(start + (g.weight - start) * t);
    return weight === g.weight ? g : { ...g, weight };
  });
  const artists = to.artists.map((a) => {
    if (a.reason !== null) return a;
    const start = fromArtistWeights.get(a.key) ?? a.weight;
    const weight = clamp01(start + (a.weight - start) * t);
    return weight === a.weight ? a : { ...a, weight };
  });
  return { genres, artists };
}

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
      className={`tape-deck-btn inline-flex min-h-[40px] items-center px-3 py-1 text-micro sm:min-h-8 ${accent ? 'text-amber' : 'text-ink/90'}`}
    >
      {children}
    </button>
  );
}

/** Music Discover's Map view: window switch, the canvas, and the card for what you tapped. */
export function TasteMapPanel({ taste, onOpenArtist }: TasteMapPanelProps): JSX.Element {
  const { data, selection, setSelection, selectedArtist, selectedGenre, hiddenArtists, hiddenGenres } = taste;
  const { timeline } = useTasteMapTimeline(taste.window);
  const toast = useToast();
  const lastNoticeRef = useRef<typeof taste.notice>(null);
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [blendedData, setBlendedData] = useState<WeightedMapData | null>(null);

  useEffect(() => {
    if (!taste.notice || taste.notice === lastNoticeRef.current) return;
    lastNoticeRef.current = taste.notice;
    if (taste.notice.tone === 'error') {
      toast.error(taste.notice.message);
    } else {
      toast.info(taste.notice.message);
    }
  }, [taste.notice, toast]);

  const monthCount = timeline?.months.length ?? 0;
  const lastMonthIndex = Math.max(0, monthCount - 1);
  const showScrubber = taste.window === 'all' && timeline !== null && monthCount >= 2;
  const activeMonthIndex =
    !showScrubber || selectedMonth === null ? lastMonthIndex : Math.min(Math.max(selectedMonth, 0), lastMonthIndex);
  const isScrubbed = showScrubber && activeMonthIndex < lastMonthIndex;

  useEffect(() => {
    setSelectedMonth(null);
  }, [taste.window, monthCount]);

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

  const normalizedMap = useMemo(
    () => normalizeMapWeights(genres, artists),
    [genres, artists],
  );

  const targetData = useMemo<WeightedMapData>(() => {
    if (!isScrubbed || !timeline) {
      return normalizedMap;
    }
    return applyTimelineWeights(normalizedMap.genres, normalizedMap.artists, timeline, activeMonthIndex);
  }, [isScrubbed, timeline, normalizedMap, activeMonthIndex]);

  const displayedRef = useRef<WeightedMapData>(targetData);
  const prevBlendKeyRef = useRef<{ readonly data: typeof data; readonly index: number }>({
    data,
    index: activeMonthIndex,
  });

  useEffect(() => {
    const prev = prevBlendKeyRef.current;
    prevBlendKeyRef.current = { data, index: activeMonthIndex };
    const indexChangedOnSameMap = prev.data === data && prev.index !== activeMonthIndex;

    if (
      !indexChangedOnSameMap ||
      prefersReducedMotion() ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      setBlendedData(null);
      return undefined;
    }

    const from = displayedRef.current;
    const to = targetData;
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let frameId: number | null = null;

    const step = (now: number): void => {
      const t = Math.min(Math.max((now - start) / WEIGHT_BLEND_MS, 0), 1);
      if (t >= 1) {
        frameId = null;
        setBlendedData(null);
        return;
      }
      setBlendedData(interpolateWeights(from, to, t));
      frameId = window.requestAnimationFrame(step);
    };

    frameId = window.requestAnimationFrame(step);
    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
    };
  }, [data, activeMonthIndex, targetData]);

  const displayGenres = blendedData ? blendedData.genres : targetData.genres;
  const displayArtists = blendedData ? blendedData.artists : targetData.artists;
  displayedRef.current = { genres: displayGenres, artists: displayArtists };

  const ariaLabel = useMemo(() => {
    const top = [...displayGenres]
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3)
      .map((g) => capitalizeGenre(g.name));
    return top.length > 0
      ? `Your taste map: ${top.join(', ')} are your biggest genres.`
      : 'Your taste map is empty.';
  }, [displayGenres]);

  const keyboardArtists = useMemo(
    () => [...displayArtists].sort((a, b) => b.weight - a.weight).slice(0, KEYBOARD_ARTIST_LIMIT),
    [displayArtists],
  );

  const showArtist = selectedArtist && artists.some((a) => a.key === selectedArtist.key) ? selectedArtist : null;
  const showGenre = selectedGenre && genres.some((g) => g.name === selectedGenre.name) ? selectedGenre : null;
  const isBuilding = taste.isBuilding;
  const isEmpty = data !== null && !isBuilding && genres.length === 0;
  const scrubberVisible = showScrubber && timeline !== null && data !== null && !isBuilding && !isEmpty;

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
            className={`tape-deck-btn inline-flex min-h-[40px] items-center px-3 py-1 text-micro sm:min-h-8 ${taste.window === opt.id ? 'text-amber' : 'text-ink/90'}`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {scrubberVisible && (
        <p role="status" className="h-5 truncate font-mono text-xs leading-5 text-ink-secondary">
          {timelineStatusText(timeline, activeMonthIndex, normalizedMap.genres, normalizedMap.artists)}
        </p>
      )}
      <div className="relative flex min-h-[320px] flex-1 gap-2">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-card border border-line-subtle bg-obsidian">
          {data !== null && !isBuilding && !isEmpty && (
            <TasteMapCanvas
              genres={displayGenres}
              artists={displayArtists}
              links={links}
              selection={selection}
              onSelect={setSelection}
              ariaLabel={ariaLabel}
              timeTravel={isScrubbed}
            />
          )}
          {(isBuilding || (data === null && taste.isLoading)) && (
            <div className="flex h-full flex-col items-center gap-3 p-3" role="status">
              <p className="font-mono text-xs text-ink-secondary">Your first map can take a few minutes.</p>
              <div className="flex min-h-0 flex-1 items-center justify-center text-amber">
                <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" />
              </div>
            </div>
          )}
          {taste.error && !taste.isLoading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center">
              <p className="font-mono text-xs text-status-error">{taste.error}</p>
              <MapButton onClick={taste.reload}>Try again</MapButton>
            </div>
          )}
          {isEmpty && !taste.error && (
            <div className="flex h-full items-center justify-center p-6 text-center font-mono text-sm text-ink-muted">
              Play some music or pick artists in Make Discovery Yours, and your map will light up.
            </div>
          )}
          {data !== null && taste.isLoading && !isBuilding && (
            <div className="pointer-events-none absolute right-2 top-2 font-mono text-micro uppercase tracking-wider text-ink-muted">
              Updating…
            </div>
          )}
          {(showArtist || showGenre) && (
            <div className="absolute inset-x-0 bottom-0 p-2 sm:right-auto sm:max-w-sm">
              <div
                role="region"
                aria-label={showArtist ? `Selected artist ${showArtist.name}` : 'Selected genre'}
                className="space-y-2 rounded-card border border-line-subtle bg-surface p-3 shadow-lg"
              >
                {showArtist && (
                  <>
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold text-ink">{showArtist.name}</p>
                      <p className="text-xs text-ink-secondary">
                        {capitalizeGenre(showArtist.genre)} · {showArtist.owned ? 'In your library' : 'To discover'}
                        {showArtist.liked ? ' · Liked' : ''}
                      </p>
                      {showArtist.reason && <p className="mt-1 break-words text-xs text-ink-muted">{showArtist.reason}</p>}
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
                      <p className="break-words text-sm font-semibold text-ink">{capitalizeGenre(showGenre.name)}</p>
                      <p className="text-xs text-ink-secondary">Genre</p>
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
          {data !== null && !isBuilding && !isEmpty && (
            <ul
              aria-label="Artists on the map"
              className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:inset-x-2 focus-within:bottom-2 focus-within:z-20 focus-within:flex focus-within:max-h-40 focus-within:flex-wrap focus-within:gap-1.5 focus-within:overflow-y-auto focus-within:rounded-card focus-within:border focus-within:border-line focus-within:bg-surface/95 focus-within:p-2 focus-within:shadow-xl"
            >
              {keyboardArtists.map((a) => (
                <li key={a.key}>
                  <MapButton onClick={() => setSelection({ kind: 'artist', key: a.key })}>{a.name}</MapButton>
                </li>
              ))}
            </ul>
          )}
        </div>
        {scrubberVisible && (
          <TimeScrubber
            months={timeline.months}
            value={activeMonthIndex}
            onChange={setSelectedMonth}
          />
        )}
      </div>
    </section>
  );
}
