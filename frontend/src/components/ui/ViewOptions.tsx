import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Eye, Loader2 } from 'lucide-react';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]';
const POPOVER_WIDTH_PX = 320;
const EDGE_PX = 8;

/** `loading`: the options are still coming. `empty`: loaded, with nothing to offer. */
export type ViewOptionsState = 'ready' | 'loading' | 'empty';

export interface ViewOptionsButtonProps {
  /** The key is always drawn; this only decides what the popover holds. Defaults to `ready`. */
  readonly state?: ViewOptionsState;
  /** Popover text when `state` is `empty`. */
  readonly emptyMessage?: string;
  /** Accessible name of the key and of the popover. */
  readonly label?: string;
  /** Filters narrowing the page right now; lights the key when above zero. */
  readonly activeCount?: number;
  /** A function gets `close`, for an item that leaves the popover (e.g. opens a window). */
  readonly children: ReactNode | ((close: () => void) => ReactNode);
}

/** The eye key: every filter of a page lives in the popover it opens. */
export function ViewOptionsButton({
  label = 'View options',
  activeCount = 0,
  state = 'ready',
  emptyMessage = 'Nothing to filter here yet.',
  children,
}: ViewOptionsButtonProps): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const [placement, setPlacement] = useState<CSSProperties>({});
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();
  const active = state === 'ready' && activeCount > 0;

  const close = useCallback((): void => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  // Back closes the popover instead of leaving the page.
  useHistoryLayer(open, close);

  const place = useCallback((): void => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(POPOVER_WIDTH_PX, window.innerWidth - EDGE_PX * 2);
    const left = Math.max(
      EDGE_PX,
      Math.min(rect.right - width, window.innerWidth - width - EDGE_PX),
    );
    const top = rect.bottom + 6;
    setPlacement({ top, left, width, maxHeight: Math.max(160, window.innerHeight - top - EDGE_PX) });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const popover = popoverRef.current;
    (popover?.querySelector<HTMLElement>(FOCUSABLE) ?? popover)?.focus({ preventScroll: true });

    const isInside = (node: EventTarget | null): boolean =>
      node instanceof Node &&
      ((popoverRef.current?.contains(node) ?? false) ||
        (buttonRef.current?.contains(node) ?? false));
    const onPointerDown = (event: Event): void => {
      if (isInside(event.target)) return;
      setOpen(false);
      // A click on empty space would leave focus on the body; a clicked control keeps it.
      window.setTimeout(() => {
        if (document.activeElement === document.body) buttonRef.current?.focus();
      }, 0);
    };
    const onFocusIn = (event: Event): void => {
      if (!isInside(event.target)) setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', place);
    };
  }, [open, close, place]);

  // The popover sits at the end of <body>, so tabbing off either end returns to the key.
  const onTab = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const items = popoverRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
    if (!items || items.length === 0) return;
    const edge = event.shiftKey ? items[0] : items[items.length - 1];
    if (document.activeElement === edge) {
      event.preventDefault();
      close();
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-active={active}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={active ? `${label} (${activeCount})` : label}
        title={label}
        onClick={() => setOpen((current) => !current)}
        className={`tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-2.5 text-micro sm:text-xs ${
          active ? 'border-amber text-amber' : ''
        }`}
      >
        {active && <span className="tape-deck-indicator" aria-hidden="true" />}
        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        {active && <span className="tabular-nums">({activeCount})</span>}
      </button>
      {open &&
        createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="dialog"
            aria-label={label}
            tabIndex={-1}
            onKeyDown={onTab}
            style={placement}
            className="fixed z-50 flex flex-col gap-3 overflow-y-auto rounded-card border border-line bg-elevated p-2.5 shadow-lg focus:outline-none"
          >
            {state === 'loading' ? (
              <div
                role="status"
                className="flex items-center justify-center gap-2 py-4 text-xs text-ink-secondary"
              >
                <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
                <span>Loading filters…</span>
              </div>
            ) : state === 'empty' ? (
              <p className="py-4 text-center text-xs text-ink-secondary">{emptyMessage}</p>
            ) : typeof children === 'function' ? (
              children(close)
            ) : (
              children
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

export function ViewOptionsGroup({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): JSX.Element {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-1.5">
      <h3
        id={titleId}
        className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted"
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

export interface ViewOptionsPillItem {
  readonly id: string;
  readonly label: string;
}

export function ViewOptionsPills({
  items,
  activeId,
  onSelect,
  ariaLabel,
}: {
  readonly items: ReadonlyArray<ViewOptionsPillItem>;
  /** Null when none of these is the current choice. */
  readonly activeId: string | null;
  readonly onSelect: (id: string) => void;
  readonly ariaLabel: string;
}): JSX.Element {
  return (
    <div role="group" aria-label={ariaLabel} className="tape-transport-bay flex flex-wrap gap-1">
      {items.map((item) => {
        const selected = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(item.id)}
            className={`rounded-ctl px-2.5 py-1 font-mono text-micro font-semibold uppercase tracking-wider transition-colors ${
              selected
                ? 'bg-card-hover text-amber shadow-[inset_0_1px_0_rgb(var(--c-white)/0.06)]'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
