import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MIN_LABEL_GAP_PX = 16;
export const BALLOON_LINGER_MS = 800;
const PAGE_MONTH_STEP = 12;

export interface MonthStop {
  readonly index: number;
  readonly kind: 'label' | 'dot';
}

export interface TimeScrubberProps {
  readonly months: readonly string[];
  readonly value: number;
  readonly onChange: (index: number) => void;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function parseYearMonth(ym: string): { year: string; monthIndex: number } | null {
  const parts = ym.split('-');
  if (parts.length !== 2) return null;
  const year = parts[0] ?? '';
  const monthNum = Number.parseInt(parts[1] ?? '', 10);
  if (!/^\d{4}$/.test(year) || !Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
    return null;
  }
  return { year, monthIndex: monthNum - 1 };
}

/** Short month label for the rail, including the year on January and on the first/last stop. */
export function formatMonthRailLabel(ym: string, isEdge: boolean): string {
  const parsed = parseYearMonth(ym);
  if (!parsed) return ym;
  const short = SHORT_MONTHS[parsed.monthIndex] ?? ym;
  return isEdge || parsed.monthIndex === 0 ? `${short} ${parsed.year}` : short;
}

/** Short month + year for the scrubber balloon and the map banner (e.g. "Mar 2023"). */
export function formatMonthBalloon(ym: string): string {
  const parsed = parseYearMonth(ym);
  if (!parsed) return ym;
  const short = SHORT_MONTHS[parsed.monthIndex] ?? ym;
  return `${short} ${parsed.year}`;
}

/** Full month + year for `aria-valuetext` (e.g. "March 2023"). */
export function formatMonthFull(ym: string): string {
  const parsed = parseYearMonth(ym);
  if (!parsed) return ym;
  const full = FULL_MONTHS[parsed.monthIndex] ?? ym;
  return `${full} ${parsed.year}`;
}

/**
 * Decides which stops get a label and which collapse to a dot.
 * First and last stops always keep a label; intermediate stops get a label
 * only when at least `minLabelGapPx` from both the previous label and the last stop.
 */
export function layoutMonthStops(
  count: number,
  heightPx: number,
  minLabelGapPx: number = MIN_LABEL_GAP_PX,
): MonthStop[] {
  if (count <= 0) return [];
  if (count === 1) return [{ index: 0, kind: 'label' }];
  const safeHeight = heightPx > 0 ? heightPx : count * minLabelGapPx;
  const slot = safeHeight / count;
  const lastY = (count - 0.5) * slot;
  const stops: MonthStop[] = [{ index: 0, kind: 'label' }];
  let lastLabelY = 0.5 * slot;

  for (let i = 1; i < count - 1; i += 1) {
    const y = (i + 0.5) * slot;
    if (y - lastLabelY >= minLabelGapPx && lastY - y >= minLabelGapPx) {
      stops.push({ index: i, kind: 'label' });
      lastLabelY = y;
    } else {
      stops.push({ index: i, kind: 'dot' });
    }
  }

  stops.push({ index: count - 1, kind: 'label' });
  return stops;
}

/** Maps a pointer `clientY` inside `rect` to the nearest month index (top = 0, bottom = count - 1). */
export function monthIndexForY(
  clientY: number,
  rect: { readonly top: number; readonly height: number },
  count: number,
): number {
  if (count <= 1 || rect.height <= 0) return 0;
  const ratio = clamp((clientY - rect.top) / rect.height, 0, 1);
  return clamp(Math.floor(ratio * count), 0, count - 1);
}

function vibrateTouch(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(5);
  }
}

/**
 * Vertical time-travel rail for the All time taste map.
 * Desktop (`sm:`+): 44px column beside the map. Phone: 24px overlay on the map's right edge.
 */
export function TimeScrubber({ months, value, onChange }: TimeScrubberProps): JSX.Element {
  const count = months.length;
  const maxIndex = Math.max(0, count - 1);
  const clampedValue = clamp(value, 0, maxIndex);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);
  const lastIndexRef = useRef<number>(clampedValue);
  const lingerTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const [height, setHeight] = useState<number>(0);
  const [dragging, setDragging] = useState<boolean>(false);
  const [balloonVisible, setBalloonVisible] = useState<boolean>(false);

  lastIndexRef.current = clampedValue;

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return undefined;
    const update = (): void => setHeight(el.clientHeight);
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(
    () => () => {
      if (lingerTimerRef.current !== null) {
        globalThis.clearTimeout(lingerTimerRef.current);
      }
    },
    [],
  );

  const stops = useMemo(
    () => layoutMonthStops(count, height > 0 ? height : count * MIN_LABEL_GAP_PX, MIN_LABEL_GAP_PX),
    [count, height],
  );

  const clearLingerTimer = (): void => {
    if (lingerTimerRef.current !== null) {
      globalThis.clearTimeout(lingerTimerRef.current);
      lingerTimerRef.current = null;
    }
  };

  const selectAtClientY = (clientY: number, pointerType: string): void => {
    const el = trackRef.current;
    if (!el || count === 0) return;
    const next = monthIndexForY(clientY, el.getBoundingClientRect(), count);
    if (next !== lastIndexRef.current) {
      lastIndexRef.current = next;
      if (pointerType === 'touch') vibrateTouch();
      onChange(next);
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (count === 0) return;
    clearLingerTimer();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-ended pointers may reject capture; scrubbing still works.
    }
    draggingRef.current = true;
    setDragging(true);
    setBalloonVisible(true);
    selectAtClientY(e.clientY, e.pointerType);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    selectAtClientY(e.clientY, e.pointerType);
  };

  const finishDrag = (e: PointerEvent<HTMLDivElement>): void => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Capture may already have been released on cancel.
    }
    clearLingerTimer();
    lingerTimerRef.current = globalThis.setTimeout(() => {
      lingerTimerRef.current = null;
      setBalloonVisible(false);
    }, BALLOON_LINGER_MS);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    let next = clampedValue;
    switch (e.key) {
      case 'ArrowUp':
        next = clampedValue - 1;
        break;
      case 'ArrowDown':
        next = clampedValue + 1;
        break;
      case 'PageUp':
        next = clampedValue - PAGE_MONTH_STEP;
        break;
      case 'PageDown':
        next = clampedValue + PAGE_MONTH_STEP;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = maxIndex;
        break;
      default:
        return;
    }
    e.preventDefault();
    const clamped = clamp(next, 0, maxIndex);
    if (clamped !== clampedValue) {
      onChange(clamped);
    }
  };

  const currentMonth = months[clampedValue] ?? '';
  const pct = count > 0 ? ((clampedValue + 0.5) / count) * 100 : 0;

  return (
    <div className="absolute inset-y-0 right-0 z-10 w-6 sm:static sm:z-auto sm:h-full sm:w-[44px] sm:shrink-0">
      <div
        role="slider"
        tabIndex={0}
        aria-label="Scrub through time"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={maxIndex}
        aria-valuenow={clampedValue}
        aria-valuetext={formatMonthFull(currentMonth)}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className={`h-full w-full select-none touch-none rounded-r-ctl bg-obsidian/70 py-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber sm:rounded-card sm:border sm:border-line-subtle sm:bg-obsidian ${
          dragging ? 'cursor-grabbing' : 'cursor-pointer'
        }`}
      >
        <div ref={trackRef} className="relative h-full w-full">
          <div
            aria-hidden="true"
            className="absolute inset-y-0 right-1 w-px bg-line sm:hidden"
          />
          {count > 0 && (
            <div
              aria-hidden="true"
              className="absolute left-0 h-3 w-[2px] -translate-y-1/2 bg-amber shadow-led-amber"
              style={{ top: `${pct.toFixed(2)}%` }}
            />
          )}
          {stops.map((stop) => {
            const stopPct = ((stop.index + 0.5) / count) * 100;
            const active = stop.index === clampedValue;
            if (stop.kind === 'dot') {
              return (
                <span
                  key={stop.index}
                  aria-hidden="true"
                  className={`absolute right-[3px] h-[3px] w-[3px] -translate-y-1/2 rounded-full sm:right-2 ${
                    active ? 'bg-amber shadow-led-amber' : 'bg-ink-muted/60'
                  }`}
                  style={{ top: `${stopPct.toFixed(2)}%` }}
                />
              );
            }
            const ym = months[stop.index] ?? '';
            const isEdge = stop.index === 0 || stop.index === count - 1;
            return (
              <div
                key={stop.index}
                aria-hidden="true"
                className="absolute inset-x-0 flex -translate-y-1/2 items-center justify-end pr-1"
                style={{ top: `${stopPct.toFixed(2)}%` }}
              >
                <span
                  className={`whitespace-nowrap font-mono text-micro font-semibold leading-none ${
                    active ? 'text-amber' : 'text-ink-secondary'
                  }`}
                >
                  {formatMonthRailLabel(ym, isEdge)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {balloonVisible && currentMonth && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-0 z-30 mr-2 -translate-y-1/2"
          style={{ top: `${pct.toFixed(2)}%` }}
        >
          <div className="relative whitespace-nowrap rounded-card border border-line bg-surface px-2.5 py-1.5 font-mono text-xs font-semibold leading-none text-amber shadow-lg">
            <span className="absolute inset-x-0 top-0 h-[2px] bg-amber shadow-led-amber" />
            {formatMonthBalloon(currentMonth)}
          </div>
        </div>
      )}
    </div>
  );
}
