import { useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface HorizontalRailProps {
  title: string;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
  itemGapClass?: string;
  className?: string;
}

/**
 * Reusable horizontal rail (native momentum scrolling, mouse-only snap) with a mono uppercase header and desktop scroll keys.
 */
export function HorizontalRail({
  title,
  count,
  action,
  children,
  itemGapClass = 'gap-3',
  className = '',
}: HorizontalRailProps): JSX.Element {
  const railRef = useRef<HTMLDivElement | null>(null);

  const scrollBy = (direction: -1 | 1): void => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <section className={className} aria-label={title}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
            {title}
          </h2>
          {count !== undefined && (
            <span className="rounded-[3px] border border-line bg-card px-1.5 py-0.5 font-mono text-micro font-bold text-neutral-300">
              {count}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {action}
          <div className="hidden items-center gap-1 sm:flex">
            <button
              type="button"
              onClick={() => scrollBy(-1)}
              aria-label={`Scroll ${title} left`}
              title="Scroll left"
              className="tape-deck-btn h-7 w-7 p-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollBy(1)}
              aria-label={`Scroll ${title} right`}
              title="Scroll right"
              className="tape-deck-btn h-7 w-7 p-0"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={railRef}
        className={`flex ${itemGapClass} rail-scroll pb-2`}
      >
        {children}
      </div>
    </section>
  );
}
