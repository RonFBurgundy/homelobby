import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import {
  FOCUSABLE_SELECTOR,
  isTopModal,
  lockScroll,
  nextFocusIndex,
  registerModal,
  restoreFocus,
  shouldCloseOnBackdrop,
  shouldCloseOnEscape,
} from './modalCore';

declare module 'react' {
  interface HTMLAttributes<T> {
    inert?: '' | boolean;
  }
}

/**
 * True when another stacked modal currently covers this one. A covered modal stays mounted
 * (preserving its state and history layer) but renders hidden/inert with no scrim, stops
 * trapping focus, and ignores Escape/backdrop dismissal until uncovered.
 */
export const ModalCoverContext = createContext(false);

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
};

export interface ModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: ReactNode;
  readonly titleIcon?: ReactNode;
  readonly headerActions?: ReactNode;
  readonly size?: ModalSize;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
  readonly closeLabel?: string;
  readonly initialFocusRef?: RefObject<HTMLElement>;
  /** When false, Escape, backdrop click and the header close button are inert. */
  readonly dismissible?: boolean;
  readonly bodyClassName?: string;
}

export interface ModalFrameProps extends Omit<ModalProps, 'open' | 'initialFocusRef'> {
  readonly titleId: string;
  readonly panelRef?: RefObject<HTMLDivElement>;
  readonly covered?: boolean;
}

/** Scrim + panel markup. Rendered through a portal by `Modal`. */
export function ModalFrame({
  onClose,
  title,
  titleIcon,
  headerActions,
  size = 'md',
  footer,
  children,
  closeLabel = 'Close',
  dismissible = true,
  bodyClassName = '',
  titleId,
  panelRef,
  covered,
}: ModalFrameProps): JSX.Element {
  const contextCovered = useContext(ModalCoverContext);
  const isCovered = covered ?? contextCovered;

  const handleBackdrop = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (shouldCloseOnBackdrop(event.target, event.currentTarget, dismissible, isCovered)) {
      onClose();
    }
  };

  return (
    <div
      role="presentation"
      hidden={isCovered}
      aria-hidden={isCovered || undefined}
      inert={isCovered ? '' : undefined}
      className={
        isCovered
          ? 'hidden'
          : 'fixed inset-0 z-50 flex items-center justify-center bg-scrim/80 p-0 sm:p-4'
      }
      onClick={handleBackdrop}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:rounded-card ${SIZE_CLASSES[size]}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line-subtle px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            {titleIcon}
            <h3
              id={titleId}
              className="truncate text-sm font-semibold uppercase tracking-wider text-ink"
            >
              {title}
            </h3>
          </div>
          {(headerActions !== undefined && headerActions !== null && headerActions !== false) || dismissible ? (
            <div className="flex shrink-0 items-center gap-1">
              {headerActions}
              {dismissible && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={closeLabel}
                  className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          ) : null}
        </div>
        <div className={`modal-body-scroll min-h-0 flex-1 overflow-y-auto p-5 ${bodyClassName}`}>
          {children}
        </div>
        {footer !== undefined && footer !== null && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line-subtle px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Shared dialog shell: portal, scrim, history layer, Escape/backdrop dismissal (topmost
 * modal only), ref-counted scroll lock, focus trap and focus restore.
 */
export function Modal(props: ModalProps): JSX.Element | null {
  const { open, onClose, initialFocusRef, dismissible = true, ...frameProps } = props;
  const covered = useContext(ModalCoverContext);
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const idRef = useRef<symbol>(Symbol('modal'));
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const savedScrollTopRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useHistoryLayer(open, onClose);

  // Open lifecycle: scroll lock and restoring focus to the original page trigger on close.
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockScroll(document.body);

    return () => {
      unlock();
      lastFocusRef.current = null;
      savedScrollTopRef.current = 0;
      if (previouslyFocused && document.contains(previouslyFocused)) {
        restoreFocus(previouslyFocused);
      }
    };
  }, [open]);

  // Active (uncovered) lifecycle: modal stack registration, focus trap, Escape handling,
  // scroll restoration and restoring focus into the panel when uncovered.
  useEffect(() => {
    if (!open || covered) {
      return undefined;
    }
    const id = idRef.current;
    const unregister = registerModal(id);

    const panel = panelRef.current;
    const bodyEl = panel?.querySelector<HTMLElement>('.modal-body-scroll') ?? null;
    if (bodyEl && savedScrollTopRef.current > 0) {
      bodyEl.scrollTop = savedScrollTopRef.current;
    }
    const handleScroll = (): void => {
      if (bodyEl) {
        savedScrollTopRef.current = bodyEl.scrollTop;
      }
    };
    bodyEl?.addEventListener('scroll', handleScroll, { passive: true });

    const focusables = (): HTMLElement[] =>
      panel ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) : [];
    const initialItems = focusables();
    const savedFocus = lastFocusRef.current;
    const initial =
      savedFocus !== null && initialItems.includes(savedFocus)
        ? savedFocus
        : (initialFocusRef?.current ?? initialItems[0] ?? panel);
    initial?.focus();

    const handleFocusIn = (event: FocusEvent): void => {
      if (event.target instanceof HTMLElement && panel?.contains(event.target)) {
        lastFocusRef.current = event.target;
      }
    };
    panel?.addEventListener('focusin', handleFocusIn);

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (shouldCloseOnEscape(event.key, id, dismissible, false)) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !isTopModal(id) || !panel) {
        return;
      }
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const current = items.findIndex((el) => el === document.activeElement);
      const next = nextFocusIndex(current, items.length, event.shiftKey);
      const target = items[next];
      if (target) {
        event.preventDefault();
        target.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      bodyEl?.removeEventListener('scroll', handleScroll);
      panel?.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('keydown', handleKeyDown);
      unregister();
    };
    // initialFocusRef is a stable ref object; only `open`/`covered`/`dismissible` change behaviour.
  }, [open, covered, dismissible, initialFocusRef]);

  if (!open) {
    return null;
  }
  const frame = (
    <ModalFrame
      {...frameProps}
      onClose={onClose}
      dismissible={dismissible}
      titleId={titleId}
      panelRef={panelRef}
      covered={covered}
    />
  );
  // No document (server render): emit the frame inline instead of portalling.
  return typeof document === 'undefined' ? frame : createPortal(frame, document.body);
}
