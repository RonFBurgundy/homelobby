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

  it('shows the year on January and on the first and last stops only', () => {
    expect(formatMonthRailLabel('2021-07', true)).toBe('Jul 2021');
    expect(formatMonthRailLabel('2021-08', false)).toBe('Aug');
    expect(formatMonthRailLabel('2022-01', false)).toBe('Jan 2022');
    expect(formatMonthRailLabel('2022-02', false)).toBe('Feb');
    expect(formatMonthRailLabel('2022-09', true)).toBe('Sep 2022');

    const tree = renderScrubber({ months: ['2021-12', '2022-01', '2022-02', '2022-03'], value: 3, onChange: vi.fn() });
    const labels = collectText(tree);
    expect(labels).toEqual(['Dec 2021', 'Jan 2022', 'Feb', 'Mar 2022']);

    // Crowded rail: first and last stay labelled, intermediate stops <16px apart collapse to dots.
    const crowded = layoutMonthStops(10, 40, 16);
    expect(crowded[0]).toEqual({ index: 0, kind: 'label' });
    expect(crowded[9]).toEqual({ index: 9, kind: 'label' });
    expect(crowded.some((s) => s.kind === 'dot')).toBe(true);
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

  it('renders cleanly to static markup with focus ring and touch-none on the rail', () => {
    const html = renderToStaticMarkup(
      <TimeScrubber months={['2021-07', '2022-01', '2023-03']} value={2} onChange={() => undefined} />,
    );
    expect(html).toContain('role="slider"');
    expect(html).toContain('aria-label="Scrub through time"');
    expect(html).toContain('touch-none');
    expect(html).toContain('focus-visible:outline-amber');
  });
});
