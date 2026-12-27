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

/** Short month label for the rail (e.g. "Jan", "Apr", "Jul", "Oct", "Dec"), without year. */
export function formatMonthRailLabel(ym: string): string {
  const parsed = parseYearMonth(ym);
  if (!parsed) return ym;
  return SHORT_MONTHS[parsed.monthIndex] ?? ym;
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

function cadenceStepForSlot(slotPx: number, minLabelGapPx: number): 3 | 6 | 12 {
  if (3 * slotPx >= minLabelGapPx) return 3;
  if (6 * slotPx >= minLabelGapPx) return 6;
  return 12;
}

function matchesCadence(ym: string, cadenceStep: 3 | 6 | 12): boolean {
  const parsed = parseYearMonth(ym);
  if (!parsed) return false;
  if (cadenceStep === 3) return parsed.monthIndex % 3 === 0;
  if (cadenceStep === 6) return parsed.monthIndex % 6 === 0;
  return parsed.monthIndex === 0;
}

/**
 * Decides which stops get a label and which collapse to a dot.
 * Labels quarter months (Jan/Apr/Jul/Oct) and the last stop; falls back to every 6 months
 * (Jan/Jul) then yearly (Jan) when the rail is too short for quarterly spacing. Drops any later
 * cadence label that would land closer than `minLabelGapPx` to the previous label or the last stop.
 * The first stop is labelled only if it matches the active cadence or has room before the next label.
 */
export function layoutMonthStops(
  months: readonly string[],
  heightPx: number,
  minLabelGapPx: number = MIN_LABEL_GAP_PX,
): MonthStop[] {
  const count = months.length;
  if (count <= 0) return [];
  if (count === 1) return [{ index: 0, kind: 'label' }];

  const safeHeight = heightPx > 0 ? heightPx : count * minLabelGapPx;
  const slot = safeHeight / count;
  const yOf = (i: number): number => (i + 0.5) * slot;
  const lastIndex = count - 1;
  const lastY = yOf(lastIndex);
  const cadenceStep = cadenceStepForSlot(slot, minLabelGapPx);

  const labelIndices = new Set<number>([lastIndex]);

  let firstSubsequentAnchor = lastIndex;
  for (let i = 1; i < lastIndex; i += 1) {
    if (matchesCadence(months[i] ?? '', cadenceStep)) {
      firstSubsequentAnchor = i;
      break;
    }
  }

  let lastLabelY = Number.NEGATIVE_INFINITY;
  const firstMatchesCadence = matchesCadence(months[0] ?? '', cadenceStep);
  if (
    lastY - yOf(0) >= minLabelGapPx &&
    (firstMatchesCadence || yOf(firstSubsequentAnchor) - yOf(0) >= minLabelGapPx)
  ) {
    labelIndices.add(0);
    lastLabelY = yOf(0);
  }

  for (let i = 1; i < lastIndex; i += 1) {
    if (!matchesCadence(months[i] ?? '', cadenceStep)) continue;
    const y = yOf(i);
    if (y - lastLabelY >= minLabelGapPx && lastY - y >= minLabelGapPx) {
      labelIndices.add(i);
      lastLabelY = y;
    }
  }

  return months.map((_, index) => ({
    index,
    kind: labelIndices.has(index) ? 'label' : 'dot',
  }));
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
 * Desktop (`sm:`+): transparent 44px column beside the map. Phone: transparent 44px overlay on the map's right edge.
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
    () => layoutMonthStops(months, height > 0 ? height : count * MIN_LABEL_GAP_PX, MIN_LABEL_GAP_PX),
    [months, count, height],
  );

  const clearLingerTimer = (): void => {
    if (lingerTimerRef.current !== null) {
      globalThis.clearTimeout(lingerTimerRef.current);
      lingerTimerRef.current = null;
    }
  };

  const scheduleBalloonHide = (): void => {
    clearLingerTimer();
    lingerTimerRef.current = globalThis.setTimeout(() => {
      lingerTimerRef.current = null;
      setBalloonVisible(false);
    }, BALLOON_LINGER_MS);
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
    scheduleBalloonHide();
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
      setBalloonVisible(true);
      scheduleBalloonHide();
      onChange(clamped);
    }
  };

  const currentMonth = months[clampedValue] ?? '';
  const pct = count > 0 ? ((clampedValue + 0.5) / count) * 100 : 0;

  return (
    <div className="absolute inset-y-0 right-0 z-10 w-[44px] sm:static sm:z-auto sm:h-full sm:w-[44px] sm:shrink-0">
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
        className={`h-full w-full select-none touch-none rounded-ctl bg-transparent py-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
          dragging ? 'cursor-grabbing' : 'cursor-pointer'
        }`}
      >
        <div ref={trackRef} className="relative h-full w-full">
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
            const ym = months[stop.index] ?? '';
            return (
              <div
                key={stop.index}
                aria-hidden="true"
                className="absolute inset-x-0 flex -translate-y-1/2 items-center justify-end pr-3.5"
                style={{ top: `${stopPct.toFixed(2)}%` }}
              >
                {stop.kind === 'label' && (
                  <span
                    className={`whitespace-nowrap font-mono text-micro leading-none tracking-wide ${
                      active ? 'text-amber' : 'text-amber/80'
                    }`}
                    style={{ textShadow: '0 1px 3px rgb(var(--c-black) / 0.9)' }}
                  >
                    {formatMonthRailLabel(ym)}
                  </span>
                )}
                <span
                  className={`absolute right-1.5 top-1/2 -translate-y-1/2 translate-x-1/2 rounded-full ${
                    active
                      ? 'h-[5px] w-[5px] bg-amber shadow-led-amber'
                      : 'h-[3px] w-[3px] bg-ink-muted/60'
                  }`}
                />
              </div>
            );
          })}
        </div>
      </div>

      {balloonVisible && currentMonth && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-full z-30 mr-2.5 -translate-y-1/2"
          style={{ top: `clamp(2rem, ${pct.toFixed(2)}%, calc(100% - 2rem))` }}
        >
          <div className="relative whitespace-nowrap rounded-card border border-line bg-surface/95 px-5 py-3 font-mono text-3xl font-bold leading-none text-amber shadow-lg">
            <span className="absolute inset-x-0 top-0 h-[2px] bg-amber shadow-led-amber" />
            {formatMonthBalloon(currentMonth)}
            <span className="absolute left-full top-1/2 h-0 w-0 -translate-y-1/2 border-y-[7px] border-l-[7px] border-y-transparent border-l-line" />
            <span className="absolute left-full top-1/2 -ml-px h-0 w-0 -translate-y-1/2 border-y-[6px] border-l-[6px] border-y-transparent border-l-surface/95" />
          </div>
        </div>
      )}
    </div>
  );
}
