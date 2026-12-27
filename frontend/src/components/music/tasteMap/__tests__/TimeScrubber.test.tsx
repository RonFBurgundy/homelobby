import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookHarness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effectCursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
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

import {
  BALLOON_LINGER_MS,
  TimeScrubber,
  formatMonthRailLabel,
  layoutMonthStops,
  type TimeScrubberProps,
} from '../TimeScrubber';

function resetHarness(): void {
  hookHarness.slots.length = 0;
  hookHarness.cursor = 0;
  hookHarness.effectCursor = 0;
  hookHarness.lastDeps.length = 0;
  hookHarness.pending.length = 0;
  for (const cleanup of hookHarness.cleanups) cleanup?.();
  hookHarness.cleanups.length = 0;
}

function renderScrubber(props: TimeScrubberProps): ReactElement {
  hookHarness.cursor = 0;
  hookHarness.effectCursor = 0;
  return TimeScrubber(props);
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

function collectText(node: ReactNode): string[] {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(collectText);
  if (!isValidElement(node)) return [];
  const props = node.props as Record<string, unknown>;
  return collectText(props['children'] as ReactNode);
}

function buildMonths(startYear: number, startMonth: number, count: number): string[] {
  const result: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const total = startYear * 12 + (startMonth - 1) + i;
    const year = Math.floor(total / 12);
    const month = (total % 12) + 1;
    result.push(`${year}-${String(month).padStart(2, '0')}`);
  }
  return result;
}

const MONTHS_66 = buildMonths(2021, 7, 66); // 2021-07 .. 2026-12

const MONTHS_15 = [
  '2021-07',
  '2021-08',
  '2021-09',
  '2021-10',
  '2021-11',
  '2021-12',
  '2022-01',
  '2022-02',
  '2022-03',
  '2022-04',
  '2022-05',
  '2022-06',
  '2022-07',
  '2022-08',
  '2022-09',
];

describe('TimeScrubber', () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    resetHarness();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders a vertical slider with the expected aria attributes', () => {
    const onChange = vi.fn();
    const tree = renderScrubber({ months: MONTHS_15, value: 6, onChange });
    const slider = findElement(tree, (el) => el.props['role'] === 'slider');
    expect(slider).not.toBeNull();
    expect(slider?.props['aria-label']).toBe('Scrub through time');
    expect(slider?.props['aria-orientation']).toBe('vertical');
    expect(slider?.props['aria-valuemin']).toBe(0);
    expect(slider?.props['aria-valuemax']).toBe(14);
    expect(slider?.props['aria-valuenow']).toBe(6);
    expect(slider?.props['aria-valuetext']).toBe('January 2022');
  });

  it('changes value by 1 / 12 / first / last on ArrowUp, ArrowDown, PageUp, PageDown, Home, End', () => {
    const onChange = vi.fn();
    const press = (value: number, key: string): void => {
      resetHarness();
      const tree = renderScrubber({ months: MONTHS_15, value, onChange });
      const slider = findElement(tree, (el) => el.props['role'] === 'slider');
      const onKeyDown = slider?.props['onKeyDown'] as (e: { key: string; preventDefault: () => void }) => void;
      const preventDefault = vi.fn();
      onKeyDown({ key, preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(1);
    };

    press(13, 'ArrowUp');
    expect(onChange).toHaveBeenLastCalledWith(12);

    press(12, 'ArrowDown');
    expect(onChange).toHaveBeenLastCalledWith(13);

    press(13, 'PageUp');
    expect(onChange).toHaveBeenLastCalledWith(1);

    press(1, 'PageDown');
    expect(onChange).toHaveBeenLastCalledWith(13);

    press(10, 'Home');
    expect(onChange).toHaveBeenLastCalledWith(0);

    press(2, 'End');
    expect(onChange).toHaveBeenLastCalledWith(14);
  });

  it('labels quarter months and the last stop without years, falling back on short rails', () => {
    expect(formatMonthRailLabel('2021-07')).toBe('Jul');
    expect(formatMonthRailLabel('2021-08')).toBe('Aug');
    expect(formatMonthRailLabel('2022-01')).toBe('Jan');
    expect(formatMonthRailLabel('2022-12')).toBe('Dec');

    expect(MONTHS_66[0]).toBe('2021-07');
    expect(MONTHS_66[65]).toBe('2026-12');

    // Tall rail: labels every Jan/Apr/Jul/Oct plus the last stop ("Dec"), with no years in rail text.
    const tallStops = layoutMonthStops(MONTHS_66, 660, 16);
    const tallLabels = tallStops
      .filter((s) => s.kind === 'label')
      .map((s) => ({ month: MONTHS_66[s.index], text: formatMonthRailLabel(MONTHS_66[s.index] ?? '') }));
    const expectedQuarterMonths = MONTHS_66.filter((ym, idx) => {
      const m = Number.parseInt(ym.slice(5), 10);
      return idx === MONTHS_66.length - 1 || m === 1 || m === 4 || m === 7 || m === 10;
    });
    expect(tallLabels.map((l) => l.month)).toEqual(expectedQuarterMonths);
    expect(tallLabels[tallLabels.length - 1]).toEqual({ month: '2026-12', text: 'Dec' });
    expect(tallLabels.every((l) => !/\d/.test(l.text))).toBe(true);

    // Phone-height rail (~7px/month): drops 2026-10 because it is <16px from 2026-12, keeping Dec.
    const phoneStops = layoutMonthStops(MONTHS_66, 462, 16);
    const phoneLabelMonths = phoneStops.filter((s) => s.kind === 'label').map((s) => MONTHS_66[s.index]);
    expect(phoneLabelMonths).not.toContain('2026-10');
    expect(phoneLabelMonths[phoneLabelMonths.length - 1]).toBe('2026-12');

    // Medium-short rail (4px/month): quarterly is too dense, falls back to 6-month (Jan/Jul) + Dec.
    const halfYearStops = layoutMonthStops(MONTHS_66, 264, 16);
    const halfYearMonths = halfYearStops.filter((s) => s.kind === 'label').map((s) => MONTHS_66[s.index]);
    expect(halfYearMonths.slice(0, -1).every((ym) => ym?.endsWith('-01') || ym?.endsWith('-07'))).toBe(true);
    expect(halfYearMonths[halfYearMonths.length - 1]).toBe('2026-12');

    // Short rail (2.5px/month): falls back to yearly (January only) + Dec, dropping non-Jan first stop when crowded.
    const yearlyStops = layoutMonthStops(MONTHS_66, 165, 16);
    const yearlyMonths = yearlyStops.filter((s) => s.kind === 'label').map((s) => MONTHS_66[s.index]);
    expect(yearlyMonths).toEqual(['2022-01', '2023-01', '2024-01', '2025-01', '2026-01', '2026-12']);

    // Non-quarter first stop is dropped when right next to a quarter month, kept when there is room.
    const crowdedFirst = layoutMonthStops(['2021-09', '2021-10', '2021-11', '2021-12'], 40, 16);
    expect(crowdedFirst.map((s) => s.kind)).toEqual(['dot', 'label', 'dot', 'label']);
    const roomyFirst = layoutMonthStops(['2021-08', '2021-09', '2021-10', '2021-11', '2021-12'], 100, 16);
    expect(roomyFirst.map((s) => s.kind)).toEqual(['label', 'dot', 'label', 'dot', 'label']);

    // Rendered rail text contains only short months without years.
    const tree = renderScrubber({ months: ['2021-12', '2022-01', '2022-02', '2022-03'], value: 3, onChange: vi.fn() });
    expect(collectText(tree)).toEqual(['Dec', 'Jan', 'Mar']);
  });

  it('selects the nearest month on pointer down using getBoundingClientRect and vibrates on touch', () => {
    const onChange = vi.fn();
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });

    const tree = renderScrubber({ months: ['2021-07', '2022-01', '2023-03'], value: 2, onChange });
    const slider = findElement(tree, (el) => el.props['role'] === 'slider');
    expect(slider).not.toBeNull();

    // First ref slot in TimeScrubber is trackRef; attach a mocked element with getBoundingClientRect.
    const trackRef = hookHarness.slots[0] as { current: { getBoundingClientRect: () => { top: number; height: number } } | null };
    trackRef.current = {
      getBoundingClientRect: () => ({ top: 100, height: 300 }),
    };

    const onPointerDown = slider?.props['onPointerDown'] as (e: Record<string, unknown>) => void;
    const setPointerCapture = vi.fn();

    // Top third (y = 120 -> ratio 0.067) -> index 0
    onPointerDown({
      pointerType: 'touch',
      pointerId: 1,
      button: 0,
      clientY: 120,
      currentTarget: { setPointerCapture },
    });
    expect(onChange).toHaveBeenCalledWith(0);
    expect(vibrate).toHaveBeenCalledWith(5);

    // Middle third (y = 250 -> ratio 0.5) -> index 1
    const onPointerMove = slider?.props['onPointerMove'] as (e: Record<string, unknown>) => void;
    onPointerMove({
      pointerType: 'touch',
      pointerId: 1,
      clientY: 250,
    });
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(vibrate).toHaveBeenCalledTimes(2);
  });

  it('shows the "May 2025" balloon while dragging and after a keyboard step, then hides after linger', () => {
    vi.useFakeTimers();
    const mayIdx = MONTHS_66.indexOf('2025-05');
    let current = mayIdx - 1;
    const onChange = vi.fn((next: number) => {
      current = next;
    });

    // Dragging shows the balloon for May 2025 and hides it BALLOON_LINGER_MS after release.
    let tree = renderScrubber({ months: MONTHS_66, value: mayIdx, onChange });
    const slider = findElement(tree, (el) => el.props['role'] === 'slider');
    const trackRef = hookHarness.slots[0] as {
      current: { getBoundingClientRect: () => { top: number; height: number } } | null;
    };
    trackRef.current = { getBoundingClientRect: () => ({ top: 0, height: 660 }) };

    const onPointerDown = slider?.props['onPointerDown'] as (e: Record<string, unknown>) => void;
    const onPointerUp = slider?.props['onPointerUp'] as (e: Record<string, unknown>) => void;
    onPointerDown({
      pointerType: 'mouse',
      pointerId: 1,
      button: 0,
      clientY: (mayIdx + 0.5) * 10,
      currentTarget: { setPointerCapture: vi.fn() },
    });

    tree = renderScrubber({ months: MONTHS_66, value: mayIdx, onChange });
    expect(collectText(tree)).toContain('May 2025');

    const releaseSlider = findElement(tree, (el) => el.props['role'] === 'slider');
    const releasePointerUp = releaseSlider?.props['onPointerUp'] as (e: Record<string, unknown>) => void;
    releasePointerUp({
      pointerType: 'mouse',
      pointerId: 1,
      currentTarget: { hasPointerCapture: () => true, releasePointerCapture: vi.fn() },
    });

    // Still visible just before BALLOON_LINGER_MS elapses.
    vi.advanceTimersByTime(BALLOON_LINGER_MS - 1);
    tree = renderScrubber({ months: MONTHS_66, value: mayIdx, onChange });
    expect(collectText(tree)).toContain('May 2025');

    // Hidden once BALLOON_LINGER_MS elapses.
    vi.advanceTimersByTime(1);
    tree = renderScrubber({ months: MONTHS_66, value: mayIdx, onChange });
    expect(collectText(tree)).not.toContain('May 2025');

    // Keyboard step also shows the balloon briefly and hides after BALLOON_LINGER_MS.
    const kbSlider = findElement(tree, (el) => el.props['role'] === 'slider');
    const onKeyDown = kbSlider?.props['onKeyDown'] as (e: { key: string; preventDefault: () => void }) => void;
    current = mayIdx - 1;
    tree = renderScrubber({ months: MONTHS_66, value: current, onChange });
    const stepSlider = findElement(tree, (el) => el.props['role'] === 'slider');
    (stepSlider?.props['onKeyDown'] as typeof onKeyDown)({ key: 'ArrowDown', preventDefault: vi.fn() });
    expect(current).toBe(mayIdx);

    tree = renderScrubber({ months: MONTHS_66, value: current, onChange });
    expect(collectText(tree)).toContain('May 2025');

    vi.advanceTimersByTime(BALLOON_LINGER_MS);
    tree = renderScrubber({ months: MONTHS_66, value: current, onChange });
    expect(collectText(tree)).not.toContain('May 2025');

    expect(typeof onPointerUp).toBe('function');
  });

  it('renders cleanly to static markup with transparent 44px rail, dotted stops, focus ring, and touch-none', () => {
    const html = renderToStaticMarkup(
      <TimeScrubber months={['2021-07', '2022-01', '2023-03']} value={2} onChange={() => undefined} />,
    );
    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-label="Scrub through time"');
    expect(html).toContain('touch-none');
    expect(html).toContain('w-[44px]');
    expect(html).toContain('bg-transparent');
    expect(html).not.toContain('bg-obsidian');
    expect(html).toContain('focus-visible:outline-amber');
    expect(html).toContain('bg-ink-muted/60');
    expect(html).toContain('h-[5px] w-[5px] bg-amber shadow-led-amber');
  });
});
