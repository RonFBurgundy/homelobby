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

import { TasteMapPanel } from '../TasteMapPanel';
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
    expect(collectText(tree)).not.toContain('Showing the 12 months ending');

    // At the last month, original genres/artists are passed untouched
    let canvas = findElement(tree, (el) => el.type === TasteMapCanvas);
    let canvasProps = canvas?.props as unknown as TasteMapCanvasProps;
    expect(canvasProps.genres.map((g) => g.weight)).toEqual([0.9, 0.7]);
    expect(canvasProps.artists.map((a) => a.weight)).toEqual([0.95, 0.6, 0.42]);

    // Scrub to index 0 ("2022-01" -> "Jan 2022")
    scrubberProps.onChange(0);
    tree = renderPanel(taste);
    flushEffects();

    expect(collectText(tree)).toContain('Showing the 12 months ending Jan 2022.');
    canvas = findElement(tree, (el) => el.type === TasteMapCanvas);
    canvasProps = canvas?.props as unknown as TasteMapCanvasProps;

    // Nu-Disco matched via genreKey -> 0.25; Ambient absent -> 0; never removed
    expect(canvasProps.genres.map((g) => ({ name: g.name, weight: g.weight }))).toEqual([
      { name: 'Nu-Disco', weight: 0.25 },
      { name: 'Ambient', weight: 0 },
    ]);
    // Daft Punk -> 0.15; Unknown Artist absent -> 0; Discover Me (non-null reason) keeps 0.42
    expect(canvasProps.artists.map((a) => ({ key: a.key, weight: a.weight }))).toEqual([
      { key: 'daft-punk', weight: 0.15 },
      { key: 'unknown-artist', weight: 0 },
      { key: 'discover-me', weight: 0.42 },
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
});
