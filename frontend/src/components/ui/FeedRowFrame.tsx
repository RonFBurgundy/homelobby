import { useRef, type ReactNode } from 'react';
import { FastForward, Rewind } from 'lucide-react';
import { useRowPager } from '../../hooks/useRowPager';
import { useDensity } from './density';

/** `wide` is for landscape logo tiles: about 1.5x the width of a poster card. */
export type FeedRowDensity = 'poster' | 'square' | 'wide';

export interface FeedRowFrameProps {
  readonly rowKey: string;
  readonly title: string;
  readonly isFocused: boolean;
  readonly registerRowRef: (key: string, el: HTMLElement | null) => void;
  readonly cardDensity?: FeedRowDensity;
  readonly fullWidth?: boolean;
  readonly onNearEnd?: () => void;
  readonly children: ReactNode;
}

const GRID_DENSITY_CLASSES: Record<FeedRowDensity, string> = {
  poster:
    'grid grid-flow-col auto-cols-[calc((100%-1.5rem)/2.3)] sm:auto-cols-[calc((100%-3rem)/4.2)] md:auto-cols-[calc((100%-3.75rem)/5.2)] lg:auto-cols-[calc((100%-4.5rem)/6.2)] xl:auto-cols-[calc((100%-5.25rem)/7.2)] gap-3',
  wide:
    'grid grid-flow-col auto-cols-[calc((100%-1.5rem)/1.6)] sm:auto-cols-[calc((100%-3rem)/2.9)] md:auto-cols-[calc((100%-3.75rem)/3.5)] lg:auto-cols-[calc((100%-4.5rem)/4.2)] xl:auto-cols-[calc((100%-5.25rem)/4.8)] gap-3',
  square:
    'grid grid-flow-col auto-cols-[calc((100%-1.5rem)/2.2)] sm:auto-cols-[calc((100%-2.25rem)/3.3)] md:auto-cols-[calc((100%-3rem)/4.3)] lg:auto-cols-[calc((100%-3.75rem)/5.3)] xl:auto-cols-[calc((100%-4.5rem)/6.3)] gap-3',
};

const COMPACT_GRID_DENSITY_CLASSES: Record<FeedRowDensity, string> = {
  poster:
    'grid grid-flow-col auto-cols-[calc((100%-1.5rem)/3.2)] sm:auto-cols-[calc((100%-2.5rem)/5.2)] md:auto-cols-[calc((100%-3rem)/6.2)] lg:auto-cols-[calc((100%-3.5rem)/7.2)] xl:auto-cols-[calc((100%-4rem)/8.2)] gap-2',
  wide:
    'grid grid-flow-col auto-cols-[calc((100%-1.5rem)/2.2)] sm:auto-cols-[calc((100%-2.5rem)/3.6)] md:auto-cols-[calc((100%-3rem)/4.2)] lg:auto-cols-[calc((100%-3.5rem)/4.9)] xl:auto-cols-[calc((100%-4rem)/5.6)] gap-2',
  square:
    'grid grid-flow-col auto-cols-[calc((100%-1.5rem)/3.2)] sm:auto-cols-[calc((100%-2rem)/4.3)] md:auto-cols-[calc((100%-2.5rem)/5.3)] lg:auto-cols-[calc((100%-3rem)/6.3)] xl:auto-cols-[calc((100%-3.5rem)/7.3)] gap-2',
};

/**
 * TrackSeerr signature focus-behind-title horizontal row frame.
 * Focused rows drop the oversized uppercase title behind the cards (z-0 text-white/10),
 * while unfocused rows float the title in front (z-20 text-white/80) over dimmed cards.
 */
export function FeedRowFrame({
  rowKey,
  title,
  isFocused,
  registerRowRef,
  cardDensity = 'poster',
  fullWidth = false,
  onNearEnd,
  children,
}: FeedRowFrameProps): JSX.Element {
  const density = useDensity();
  const gridClass = (density === 'compact' ? COMPACT_GRID_DENSITY_CLASSES : GRID_DENSITY_CLASSES)[cardDensity];
  const trackRef = useRef<HTMLDivElement | null>(null);
  const { canLeft, canRight, overflows, page } = useRowPager(trackRef, onNearEnd);

  const titleFontSize = `clamp(1.25rem, calc(100cqi / ${(Math.max(title.length, 9) * 0.72).toFixed(2)}), 3.75rem)`;

  return (
    <section
      ref={(el) => registerRowRef(rowKey, el)}
      aria-label={title}
      data-focused={isFocused ? 'true' : 'false'}
      className={`relative [container-type:inline-size] ${fullWidth ? 'w-full' : ''}`}
    >
      <h2
        style={{ fontSize: titleFontSize }}
        className={`relative select-none whitespace-nowrap overflow-hidden leading-none font-black uppercase tracking-tight transition-all duration-300 ${
          isFocused
            ? 'z-0 text-white/10'
            : 'pointer-events-none z-20 text-white/80 [text-shadow:0_2px_12px_rgb(var(--c-black)/0.85)]'
        }`}
      >
        {title}
      </h2>

      <div
        style={{ marginTop: `calc(-0.45 * ${titleFontSize})` }}
        className={`flex items-stretch gap-1 min-w-0 max-w-full relative z-10 transition-[opacity,color,filter] duration-300 ease-out ${
          isFocused ? 'opacity-100' : 'opacity-40 saturate-50'
        }`}
      >
        <button
          type="button"
          onClick={() => page('left')}
          disabled={!canLeft}
          aria-label={`Page ${title} left`}
          title="Previous"
          className="tape-deck-btn !hidden md:!inline-flex shrink-0 self-center h-9 w-8 p-0 disabled:opacity-35 disabled:pointer-events-none"
        >
          <Rewind className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="relative min-w-0 flex-1">
          {overflows && canLeft && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-20 w-10 bg-gradient-to-r from-obsidian to-transparent"
            />
          )}
          {overflows && canRight && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 z-20 w-10 bg-gradient-to-l from-obsidian to-transparent"
            />
          )}

          <div
            ref={trackRef}
            className={`${gridClass} rail-scroll pb-2 pt-1`}
          >
            {children}
          </div>
        </div>

        <button
          type="button"
          onClick={() => page('right')}
          disabled={!canRight}
          aria-label={`Page ${title} right`}
          title="Next"
          className="tape-deck-btn !hidden md:!inline-flex shrink-0 self-center h-9 w-8 p-0 disabled:opacity-35 disabled:pointer-events-none"
        >
          <FastForward className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
