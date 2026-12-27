import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteMap, TasteMapArtist, TasteMapGenre, TasteMapTimeline, TasteMapWindow } from '@homelobby/shared';
import type { UseTasteMapReturn } from '../../../../hooks/useTasteMap';
import type { TasteMapCanvasProps } from '../TasteMapCanvas';
import type { TimeScrubberProps } from '../TimeScrubber';

const hookHarness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effectCursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
}));

const mocks = vi.hoisted(() => ({
  fetchTasteMapTimeline: vi.fn<() => Promise<TasteMapTimeline>>(),
  toastInfo: vi.fn(),
  toastError: vi.fn(),
  canvasProps: null as TasteMapCanvasProps | null,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T): [T, (v: T | ((prev: T) => T)) => void] => {
      const i = hookHarness.cursor++;
      if (!(i in hookHarness.slots)) hookHarness.slots[i] = initial;
      const setter = (v: T | ((prev: T) => T)): void => {
        hookHarness.slots[i] =
          typeof v === 'function' ? (v as (prev: T) => T)(hookHarness.slots[i] as T) : v;
      };
      return [hookHarness.slots[i] as T, setter];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = hookHarness.cursor++;
      if (!(i in hookHarness.slots)) hookHarness.slots[i] = { current: initial };
      return hookHarness.slots[i] as { current: T };
    },
    useMemo: <T,>(factory: () => T): T => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T): T => fn,
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = hookHarness.effectCursor++;
      const prev = hookHarness.lastDeps[i];
      const changed = !prev || !deps || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        hookHarness.lastDeps[i] = deps;
        hookHarness.pending.push({ index: i, fn });
      }
    },
  };
});

vi.mock('../../../../services/musicTasteApi', () => ({
  fetchTasteMapTimeline: mocks.fetchTasteMapTimeline,
}));

vi.mock('../../../ui', () => ({
  useToast: () => ({ info: mocks.toastInfo, error: mocks.toastError }),
}));

vi.mock('../TasteMapCanvas', () => ({
  TasteMapCanvas: (props: TasteMapCanvasProps) => {
    mocks.canvasProps = props;
    return null;
  },
}));

import {
  TasteMapPanel,
  applyTimelineWeights,
  normalizeMapWeights,
  timelineStatusText,
} from '../TasteMapPanel';
import { TimeScrubber } from '../TimeScrubber';
import { TasteMapCanvas } from '../TasteMapCanvas';

function resetHarness(): void {
  for (const cleanup of hookHarness.cleanups) cleanup?.();
  hookHarness.slots.length = 0;
  hookHarness.cursor = 0;
  hookHarness.effectCursor = 0;
  hookHarness.lastDeps.length = 0;
  hookHarness.pending.length = 0;
  hookHarness.cleanups.length = 0;
  mocks.canvasProps = null;
}

function flushEffects(): void {
  const queue = hookHarness.pending.splice(0);
  for (const item of queue) {
    hookHarness.cleanups[item.index]?.();
    const cleanup = item.fn();
    hookHarness.cleanups[item.index] = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

function renderPanel(taste: UseTasteMapReturn): ReactElement {
  hookHarness.cursor = 0;
  hookHarness.effectCursor = 0;
  return TasteMapPanel({ taste, onOpenArtist: vi.fn() });
}

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  return findElement(el.props['children'] as ReactNode, predicate);
}

function collectText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (!isValidElement(node)) return '';
  const props = node.props as Record<string, unknown>;
  return collectText(props['children'] as ReactNode);
}

const SAMPLE_GENRES: TasteMapGenre[] = [
  { name: 'Nu-Disco', weight: 0.9, x: 0, y: 0, radius: 100, liked: false },
  { name: 'Ambient', weight: 0.7, x: 200, y: 0, radius: 80, liked: false },
];

const SAMPLE_ARTISTS: TasteMapArtist[] = [
  {
    key: 'daft-punk',
    name: 'Daft Punk',
    genre: 'Nu-Disco',
    x: 10,
    y: 10,
    weight: 0.95,
    owned: true,
    liked: true,
    reason: null,
    libraryArtistId: 'lib-1',
    discoveryId: 'disc-1',
  },
  {
    key: 'unknown-artist',
    name: 'Unknown Artist',
    genre: 'Ambient',
    x: 210,
    y: 10,
    weight: 0.6,
    owned: true,
    liked: false,
    reason: null,
    libraryArtistId: 'lib-2',
    discoveryId: null,
  },
  {
    key: 'discover-me',
    name: 'Discover Me',
    genre: 'Nu-Disco',
    x: 20,
    y: 20,
    weight: 0.42,
    owned: false,
    liked: false,
    reason: 'Similar to Daft Punk',
    libraryArtistId: null,
    discoveryId: 'disc-2',
  },
];

const SAMPLE_MAP: TasteMap = {
  genres: SAMPLE_GENRES,
  artists: SAMPLE_ARTISTS,
  links: [],
  window: 'all',
  builtAt: '2023-03-01T00:00:00Z',
  status: 'ready',
  name: 'Test',
  deezerId: '',
  imageUrl: '',
};

const THREE_MONTH_TIMELINE: TasteMapTimeline = {
  months: ['2022-01', '2022-08', '2023-03'],
  genres: {
    'nu disco': [0.25, 0.5, 0.9],
  },
  artists: {
    'daft-punk': [0.15, 0.6, 0.95],
  },
  builtAt: '2023-03-01T00:00:00Z',
  status: 'ready',
};

function makeTaste(window: TasteMapWindow): UseTasteMapReturn {
  return {
    window,
    setWindow: vi.fn(),
    data: { ...SAMPLE_MAP, window },
    isLoading: false,
    error: null,
    reload: vi.fn(),
    isBuilding: false,
    selection: null,
    setSelection: vi.fn(),
    selectedArtist: null,
    selectedGenre: null,
    hiddenArtists: new Set<string>(),
    hiddenGenres: new Set<string>(),
    notice: null,
    sendFeedback: vi.fn(async () => undefined),
  };
}

describe('TasteMapPanel timeline scrubbing', () => {
  beforeEach(() => {
    resetHarness();
    mocks.fetchTasteMapTimeline.mockReset();
  });

  afterEach(() => {
    resetHarness();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the scrubber on All time with a 3-month timeline, passes timeline weights at index 0, and shows the banner', async () => {
    mocks.fetchTasteMapTimeline.mockResolvedValue(THREE_MONTH_TIMELINE);
    const taste = makeTaste('all');

    // Initial render kicks off timeline fetch
    renderPanel(taste);
    flushEffects();
    await flushMicrotasks();

    // Re-render with ready timeline: defaults to last month (index 2)
    let tree = renderPanel(taste);
    flushEffects();
    let scrubber = findElement(tree, (el) => el.type === TimeScrubber);
    expect(scrubber).not.toBeNull();
    const scrubberProps = scrubber?.props as unknown as TimeScrubberProps;
    expect(scrubberProps.value).toBe(2);
    const statusAtLatest = findElement(tree, (el) => el.props['role'] === 'status');
    expect(statusAtLatest).not.toBeNull();
    expect(collectText(statusAtLatest)).toBe('Showing all your listening.');

    // At the last month, normalised map weights (0..1) are passed to the canvas and timeTravel is false
    let canvas = findElement(tree, (el) => el.type === TasteMapCanvas);
    let canvasProps = canvas?.props as unknown as TasteMapCanvasProps;
    expect(canvasProps.timeTravel).toBe(false);
    expect(canvasProps.genres.map((g) => g.weight)).toEqual([1, 0.7 / 0.9]);
    expect(canvasProps.artists.map((a) => a.weight)).toEqual([1, 0.6 / 0.95, 0.42 / 0.95]);

    // Scrub to index 1 ("2022-08" -> "Aug 2022"): artist total 0.6 >= 5% of nowArtists
    scrubberProps.onChange(1);
    tree = renderPanel(taste);
    flushEffects();
    const statusAtMid = findElement(tree, (el) => el.props['role'] === 'status');
    expect(statusAtMid).not.toBeNull();
    expect(collectText(statusAtMid)).toBe('Showing the 12 months ending Aug 2022.');
    expect(statusAtMid?.props['className']).toBe(statusAtLatest?.props['className']);

    // Scrub to index 0 ("2022-01" -> "Jan 2022"): artist total 0.15 >= 5% of nowArtists (~1.63)
    scrubberProps.onChange(0);
    tree = renderPanel(taste);
    flushEffects();

    const statusAtEarliest = findElement(tree, (el) => el.props['role'] === 'status');
    expect(statusAtEarliest).not.toBeNull();
    expect(collectText(statusAtEarliest)).toBe('Showing the 12 months ending Jan 2022.');
    expect(statusAtEarliest?.props['className']).toBe(statusAtLatest?.props['className']);

    canvas = findElement(tree, (el) => el.type === TasteMapCanvas);
    canvasProps = canvas?.props as unknown as TasteMapCanvasProps;
    expect(canvasProps.timeTravel).toBe(true);

    // Nu-Disco matched via genreKey -> 0.25; Ambient absent -> 0; never removed
    expect(canvasProps.genres.map((g) => ({ name: g.name, weight: g.weight }))).toEqual([
      { name: 'Nu-Disco', weight: 0.25 },
      { name: 'Ambient', weight: 0 },
    ]);
    // Daft Punk -> 0.15; Unknown Artist absent -> 0; Discover Me (non-null reason) also takes timeline weight (0)
    expect(canvasProps.artists.map((a) => ({ key: a.key, weight: a.weight }))).toEqual([
      { key: 'daft-punk', weight: 0.15 },
      { key: 'unknown-artist', weight: 0 },
      { key: 'discover-me', weight: 0 },
    ]);

    // Switching away to 365d and back to all resets selection to the last month
    tree = renderPanel(makeTaste('365d'));
    flushEffects();
    expect(findElement(tree, (el) => el.type === TimeScrubber)).toBeNull();

    tree = renderPanel(makeTaste('all'));
    flushEffects();
    await flushMicrotasks();
    tree = renderPanel(makeTaste('all'));
    scrubber = findElement(tree, (el) => el.type === TimeScrubber);
    expect((scrubber?.props as unknown as TimeScrubberProps).value).toBe(2);
  });

  it('does not show the scrubber or fetch timeline on the 12-months window', async () => {
    mocks.fetchTasteMapTimeline.mockResolvedValue(THREE_MONTH_TIMELINE);
    const tree = renderPanel(makeTaste('365d'));
    flushEffects();
    await flushMicrotasks();

    expect(mocks.fetchTasteMapTimeline).not.toHaveBeenCalled();
    expect(findElement(tree, (el) => el.type === TimeScrubber)).toBeNull();
  });

  it('does not show the scrubber when the timeline has only 1 month', async () => {
    mocks.fetchTasteMapTimeline.mockResolvedValue({
      months: ['2023-03'],
      genres: { 'nu disco': [0.9] },
      artists: { 'daft-punk': [0.95] },
      builtAt: '2023-03-01T00:00:00Z',
      status: 'ready',
    });
    const taste = makeTaste('all');

    renderPanel(taste);
    flushEffects();
    await flushMicrotasks();

    const tree = renderPanel(taste);
    expect(findElement(tree, (el) => el.type === TimeScrubber)).toBeNull();
  });

  it('polls again after 10 s while status is building and stops once ready', async () => {
    vi.useFakeTimers();
    mocks.fetchTasteMapTimeline
      .mockResolvedValueOnce({
        months: [],
        genres: {},
        artists: {},
        builtAt: null,
        status: 'building',
      })
      .mockResolvedValueOnce(THREE_MONTH_TIMELINE);

    const taste = makeTaste('all');
    renderPanel(taste);
    flushEffects();
    await flushMicrotasks();

    expect(mocks.fetchTasteMapTimeline).toHaveBeenCalledTimes(1);

    // Before 10s, no second poll yet
    vi.advanceTimersByTime(9_999);
    await flushMicrotasks();
    expect(mocks.fetchTasteMapTimeline).toHaveBeenCalledTimes(1);

    // At 10s, second poll fires and receives ready timeline
    vi.advanceTimersByTime(1);
    await flushMicrotasks();
    expect(mocks.fetchTasteMapTimeline).toHaveBeenCalledTimes(2);

    // After ready, no further polls
    vi.advanceTimersByTime(30_000);
    await flushMicrotasks();
    expect(mocks.fetchTasteMapTimeline).toHaveBeenCalledTimes(2);

    const tree = renderPanel(taste);
    expect(findElement(tree, (el) => el.type === TimeScrubber)).not.toBeNull();
  });

  it('keeps steady brightness across thin, over-bright, and all-zero months without removing items', () => {
    const timeline: TasteMapTimeline = {
      months: ['2021-01', '2021-06', '2022-01', '2023-03'],
      genres: {
        // month 0: all zero; month 1: thin (0.4 vs 1.2); month 2: brighter than now (1.8 vs 1.2)
        'nu disco': [0, 0.4, 1.0, 0.7],
        ambient: [0, 0, 0.8, 0.5],
      },
      artists: {
        // month 0: all zero; month 1: one artist at 1.0 (total 1.0 vs now 1.6); month 2: brighter than now (2.0 vs 1.6)
        'daft-punk': [0, 1.0, 1.0, 0.9],
        'unknown-artist': [0, 0, 1.0, 0.7],
      },
      builtAt: '2023-03-01T00:00:00Z',
      status: 'ready',
    };

    const normalised = normalizeMapWeights(SAMPLE_GENRES, SAMPLE_ARTISTS);
    const nowArtistSum = normalised.artists.filter((a) => a.owned).reduce((sum, a) => sum + a.weight, 0);
    const nowGenreSum = normalised.genres.reduce((sum, g) => sum + g.weight, 0);

    // Thin month (one artist at 1.0, total below nowArtistSum): sum stays <= nowArtistSum and weights stay in 0..1
    const thin = applyTimelineWeights(normalised.genres, normalised.artists, timeline, 1);
    const thinArtistSum = thin.artists
      .filter((a) => a.owned)
      .reduce((sum, a) => sum + a.weight, 0);
    expect(thinArtistSum).toBeLessThanOrEqual(nowArtistSum);
    expect(thinArtistSum).toBeCloseTo(1.0);
    expect(thin.genres.every((g) => g.weight >= 0 && g.weight <= 1)).toBe(true);
    expect(thin.artists.every((a) => a.weight >= 0 && a.weight <= 1)).toBe(true);

    // Over-bright month (total 2.0 > nowArtistSum, 1.8 > nowGenreSum): scaled down so sum <= now
    const bright = applyTimelineWeights(normalised.genres, normalised.artists, timeline, 2);
    const brightArtistSum = bright.artists
      .filter((a) => a.owned)
      .reduce((sum, a) => sum + a.weight, 0);
    const brightGenreSum = bright.genres.reduce((sum, g) => sum + g.weight, 0);
    expect(brightArtistSum).toBeCloseTo(nowArtistSum);
    expect(brightGenreSum).toBeCloseTo(nowGenreSum);
    expect(bright.artists.find((a) => a.key === 'daft-punk')?.weight).toBeCloseTo(nowArtistSum / 2);
    expect(bright.genres.find((g) => g.name === 'Nu-Disco')?.weight).toBeCloseTo(nowGenreSum / 1.8);

    // All-zero month: scale falls back to 1, every genre and artist gets weight 0 (no NaN), nothing is removed
    const zero = applyTimelineWeights(normalised.genres, normalised.artists, timeline, 0);
    expect(zero.genres).toHaveLength(SAMPLE_GENRES.length);
    expect(zero.artists).toHaveLength(SAMPLE_ARTISTS.length);
    expect(zero.genres.every((g) => g.weight === 0 && !Number.isNaN(g.weight))).toBe(true);
    expect(zero.artists.every((a) => a.weight === 0 && !Number.isNaN(a.weight))).toBe(true);
  });

  it('ignores timeline keys not on the map, updates reason !== null artists, and uses the 5% thin-month rule over map nodes', () => {
    const normalised = normalizeMapWeights(SAMPLE_GENRES, SAMPLE_ARTISTS);
    const baseTimeline: TasteMapTimeline = {
      months: ['2022-01', '2022-06', '2023-03'],
      genres: {
        'nu disco': [0.8, 0.8, 0.9],
        ambient: [0.6, 0.6, 0.7],
      },
      artists: {
        // nowArtists = 1 + 0.6 / 0.95 = 1.6315789; 5% = 0.0815789
        // month 0: 0.08 (just below 5%); month 1: 0.09 (just above 5%)
        'daft-punk': [0.08, 0.09, 0.95],
        'discover-me': [0.5, 0.5, 0.42],
      },
      builtAt: '2023-03-01T00:00:00Z',
      status: 'ready',
    };
    const withExtraKeys: TasteMapTimeline = {
      ...baseTimeline,
      genres: {
        ...baseTimeline.genres,
        polka: [1.0, 1.0, 1.0],
      },
      artists: {
        ...baseTimeline.artists,
        'off-map-artist': [5.0, 5.0, 5.0],
      },
    };

    const withoutExtra = applyTimelineWeights(normalised.genres, normalised.artists, baseTimeline, 0);
    const withExtra = applyTimelineWeights(normalised.genres, normalised.artists, withExtraKeys, 0);
    expect(withExtra.genres.map((g) => g.weight)).toEqual(withoutExtra.genres.map((g) => g.weight));
    expect(withExtra.artists.map((a) => a.weight)).toEqual(withoutExtra.artists.map((a) => a.weight));

    // Artist with reason !== null takes the month's weight (0.5 when present, 0 when absent)
    expect(withExtra.artists.find((a) => a.key === 'discover-me')?.weight).toBe(0.5);
    const withoutDiscoverTimeline: TasteMapTimeline = {
      ...baseTimeline,
      artists: { 'daft-punk': [0.5, 0.5, 0.95] },
    };
    const discoverAbsent = applyTimelineWeights(normalised.genres, normalised.artists, withoutDiscoverTimeline, 0);
    expect(discoverAbsent.artists.find((a) => a.key === 'discover-me')?.weight).toBe(0);

    // Thin-month 5% threshold over map nodes only (ignoring off-map-artist = 5.0)
    expect(timelineStatusText(withExtraKeys, 0, normalised.genres, normalised.artists)).toBe(
      'Not much listening recorded in the 12 months ending Jan 2022.',
    );
    expect(timelineStatusText(withExtraKeys, 1, normalised.genres, normalised.artists)).toBe(
      'Showing the 12 months ending Jun 2022.',
    );
  });

  it('uses one normalised 0..1 scale across All time latest month, 365d, and 30d windows, leaving all-zero maps unchanged', async () => {
    mocks.fetchTasteMapTimeline.mockResolvedValue(THREE_MONTH_TIMELINE);

    const allTaste = makeTaste('all');
    renderPanel(allTaste);
    flushEffects();
    await flushMicrotasks();
    const allTree = renderPanel(allTaste);
    const allCanvas = findElement(allTree, (el) => el.type === TasteMapCanvas)?.props as unknown as TasteMapCanvasProps;

    resetHarness();
    const yearTree = renderPanel(makeTaste('365d'));
    const yearCanvas = findElement(yearTree, (el) => el.type === TasteMapCanvas)?.props as unknown as TasteMapCanvasProps;

    resetHarness();
    const monthTree = renderPanel(makeTaste('30d'));
    const monthCanvas = findElement(monthTree, (el) => el.type === TasteMapCanvas)?.props as unknown as TasteMapCanvasProps;

    const expected = normalizeMapWeights(SAMPLE_GENRES, SAMPLE_ARTISTS);
    expect(allCanvas.genres.map((g) => g.weight)).toEqual(expected.genres.map((g) => g.weight));
    expect(allCanvas.artists.map((a) => a.weight)).toEqual(expected.artists.map((a) => a.weight));
    expect(yearCanvas.genres.map((g) => g.weight)).toEqual(allCanvas.genres.map((g) => g.weight));
    expect(yearCanvas.artists.map((a) => a.weight)).toEqual(allCanvas.artists.map((a) => a.weight));
    expect(monthCanvas.genres.map((g) => g.weight)).toEqual(allCanvas.genres.map((g) => g.weight));
    expect(monthCanvas.artists.map((a) => a.weight)).toEqual(allCanvas.artists.map((a) => a.weight));

    // Max 0 leaves weights as-is
    const zeroGenres = SAMPLE_GENRES.map((g) => ({ ...g, weight: 0 }));
    const zeroArtists = SAMPLE_ARTISTS.map((a) => ({ ...a, weight: 0 }));
    const zeroNormalised = normalizeMapWeights(zeroGenres, zeroArtists);
    expect(zeroNormalised.genres).toBe(zeroGenres);
    expect(zeroNormalised.artists).toBe(zeroArtists);
  });

  it('renders the status line with constant container classes across latest, normal, thin, and zero months', async () => {
    const statusTimeline: TasteMapTimeline = {
      months: ['2025-01', '2026-08', '2026-09', '2026-10'],
      genres: {
        'nu disco': [0, 0.2, 0.8, 1.0],
      },
      artists: {
        'daft-punk': [0, 0.02, 0.6, 1.0],
        'unknown-artist': [0, 0.02, 0.4, 1.0],
      },
      builtAt: '2026-10-01T00:00:00Z',
      status: 'ready',
    };
    mocks.fetchTasteMapTimeline.mockResolvedValue(statusTimeline);
    const taste = makeTaste('all');

    renderPanel(taste);
    flushEffects();
    await flushMicrotasks();

    const readStatus = (): { text: string; className: unknown } => {
      const tree = renderPanel(taste);
      flushEffects();
      const status = findElement(tree, (el) => el.props['role'] === 'status');
      expect(status).not.toBeNull();
      return { text: collectText(status), className: status?.props['className'] };
    };

    const initialTree = renderPanel(taste);
    flushEffects();
    const scrubberProps = findElement(initialTree, (el) => el.type === TimeScrubber)
      ?.props as unknown as TimeScrubberProps;

    // Latest month (index 3)
    const latest = readStatus();
    expect(latest.text).toBe('Showing all your listening.');

    // Normal earlier month (index 2: total 1.0 vs now 2.0 = 50% >= 25%)
    scrubberProps.onChange(2);
    const normal = readStatus();
    expect(normal.text).toBe('Showing the 12 months ending Sep 2026.');
    expect(normal.className).toBe(latest.className);

    // Thin month (index 1: total 0.04 vs nowArtists ~1.63 < 5%)
    scrubberProps.onChange(1);
    const thin = readStatus();
    expect(thin.text).toBe('Not much listening recorded in the 12 months ending Aug 2026.');
    expect(thin.className).toBe(latest.className);

    // All-zero month (index 0: total 0)
    scrubberProps.onChange(0);
    const zero = readStatus();
    expect(zero.text).toBe('Not much listening recorded in the 12 months ending Jan 2025.');
    expect(zero.className).toBe(latest.className);
  });
});
