import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { LucideIcon } from 'lucide-react';

export interface TabStripItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly title?: string;
}

export interface TabStripProps {
  readonly items: readonly TabStripItem[];
  readonly activeId: string;
  readonly onSelect: (id: string) => void;
  readonly ariaLabel: string;
  readonly trailing?: ReactNode;
  readonly className?: string;
}

/**
 * Pure roving-tabindex navigation helper for `TabStrip`.
 * Returns the next tab index for ArrowLeft, ArrowRight, Home, or End; `null` otherwise.
 */
export function nextTabIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  const base = current >= 0 && current < count ? current : 0;
  switch (key) {
    case 'ArrowLeft':
      return (base - 1 + count) % count;
    case 'ArrowRight':
      return (base + 1) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

export function TabStrip({
  items,
  activeId,
  onSelect,
  ariaLabel,
  trailing,
  className = '',
}: TabStripProps): JSX.Element {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId),
  );

  const updateEdgeFades = useCallback((): void => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(maxScroll - el.scrollLeft > 1);
  }, []);

  useEffect(() => {
    updateEdgeFades();
    const el = scrollerRef.current;
    if (!el) return;

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => {
        updateEdgeFades();
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', updateEdgeFades);
      return () => window.removeEventListener('resize', updateEdgeFades);
    }
    return undefined;
  }, [items, activeId, updateEdgeFades]);

  useEffect(() => {
    const activeEl = tabRefs.current.get(activeId);
    if (!activeEl || typeof activeEl.scrollIntoView !== 'function') return;
    activeEl.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeId]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next = nextTabIndex(activeIndex, event.key, items.length);
    if (next === null) return;
    event.preventDefault();
    const targetItem = items[next];
    if (!targetItem) return;
    onSelect(targetItem.id);
    tabRefs.current.get(targetItem.id)?.focus();
  };

  return (
    <div
      className={`flex w-full min-w-0 max-w-full items-center justify-between gap-2 ${className}`.trim()}
    >
      <div className="relative min-w-0 max-w-full">
        <div
          ref={scrollerRef}
          role="tablist"
          aria-label={ariaLabel}
          onScroll={updateEdgeFades}
          onKeyDown={handleKeyDown}
          className="tape-transport-bay scrollbar-none flex max-w-full items-center gap-1 overflow-x-auto"
        >
          {items.map((item, index) => {
            const Icon = item.icon;
            const isSelected = item.id === activeId;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  if (node) {
                    tabRefs.current.set(item.id, node);
                  } else {
                    tabRefs.current.delete(item.id);
                  }
                }}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-active={isSelected ? 'true' : 'false'}
                tabIndex={index === activeIndex ? 0 : -1}
                title={item.title}
                onClick={() => onSelect(item.id)}
                className="tape-deck-btn relative inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-micro text-ink-secondary sm:text-xs"
              >
                {isSelected && <span className="tape-deck-indicator" aria-hidden="true" />}
                {Icon && <Icon className="h-3.5 w-3.5 text-amber" aria-hidden="true" />}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
        {canScrollLeft && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-[1px] left-[1px] w-6 rounded-l-card bg-gradient-to-r from-obsidian to-transparent"
          />
        )}
        {canScrollRight && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-[1px] right-[1px] w-6 rounded-r-card bg-gradient-to-l from-obsidian to-transparent"
          />
        )}
      </div>
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </div>
  );
}
