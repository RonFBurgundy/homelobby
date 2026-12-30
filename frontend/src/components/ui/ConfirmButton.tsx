import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { Check, Loader2 } from 'lucide-react';

export type ConfirmButtonVariant = 'default' | 'danger' | 'accent';
export type ConfirmButtonSize = 'sm' | 'md';

export interface ConfirmButtonProps {
  readonly onConfirm: () => void | Promise<void>;
  readonly children: ReactNode;
  readonly confirmLabel?: string;
  readonly shortConfirmLabel?: string;
  readonly className?: string;
  readonly variant?: ConfirmButtonVariant;
  readonly size?: ConfirmButtonSize;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly ariaLabel?: string;
  readonly ariaDescribedBy?: string;
  readonly title?: string;
  readonly iconOnly?: boolean;
  readonly align?: 'center' | 'start';
  readonly role?: string;
  readonly timeoutMs?: number;
  readonly onError?: (error: unknown) => void;
  readonly onArmedChange?: (armed: boolean) => void;
}

const DEFAULT_CONFIRM_TIMEOUT_MS = 5000;

const VARIANT_CLASSES: Record<ConfirmButtonVariant, string> = {
  default: 'text-ink-secondary hover:text-amber',
  danger: 'text-ink-secondary hover:text-status-error',
  accent: 'text-amber',
};

const ARMED_TONE_CLASSES: Record<ConfirmButtonVariant, string> = {
  default: 'text-status-error',
  danger: 'text-status-error',
  accent: 'text-amber',
};

/**
 * Inline Seerr-style two-tap confirmation button for irreversible actions.
 *
 * - First tap arms the control and slides the idle content up while sliding in `confirmLabel`
 *   (respecting `prefers-reduced-motion`).
 * - Second tap invokes `onConfirm` once, holds `busy` until any returned promise settles, and
 *   disarms on completion or failure (invoking `onError` on rejection).
 * - Disarms automatically on pointer-down outside, Escape, blur, disabling, or after `timeoutMs` (5 s).
 * - For `iconOnly` buttons, the armed state displays `shortConfirmLabel` (default `"Sure?"`, or
 *   `confirmLabel` when 7 characters or fewer) inside the fixed-size box while setting both
 *   `aria-label` and `title` to `confirmLabel` (default `"Are you sure?"`) so the accessible name
 *   matches the confirmation prompt without overflowing small square buttons.
 * - For centered text buttons, if `confirmLabel` overflows the button width when armed, it falls
 *   back to `shortConfirmLabel` while keeping `confirmLabel` for `aria-label`, `title`, and `aria-live`.
 */
export const ConfirmButton = forwardRef<HTMLButtonElement, ConfirmButtonProps>(
  function ConfirmButton(
    {
      onConfirm,
      children,
      confirmLabel = 'Are you sure?',
      shortConfirmLabel = 'Sure?',
      className,
      variant = 'danger',
      size = 'sm',
      disabled = false,
      busy = false,
      busyLabel,
      ariaLabel,
      ariaDescribedBy,
      title,
      iconOnly = false,
      align = 'center',
      role,
      timeoutMs = DEFAULT_CONFIRM_TIMEOUT_MS,
      onError,
      onArmedChange,
    },
    forwardedRef,
  ): JSX.Element {
    const [armed, setArmed] = useState(false);
    const [pending, setPending] = useState(false);
    const [overflowState, setOverflowState] = useState<{ label: string; overflows: boolean }>({
      label: confirmLabel,
      overflows: false,
    });
    const [measureTick, setMeasureTick] = useState(0);
    const internalRef = useRef<HTMLButtonElement | null>(null);
    const overlayRef = useRef<HTMLSpanElement | null>(null);
    const mountedRef = useRef(true);
    const onArmedChangeRef = useRef(onArmedChange);
    onArmedChangeRef.current = onArmedChange;

    const isBusy = busy || pending;
    const isOverflowing = armed && overflowState.label === confirmLabel && overflowState.overflows;

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    const setRef = useCallback(
      (node: HTMLButtonElement | null): void => {
        internalRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef !== null) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const disarm = useCallback((): void => {
      if (!mountedRef.current) return;
      setArmed((prev) => {
        if (!prev) return prev;
        onArmedChangeRef.current?.(false);
        return false;
      });
    }, []);

    useEffect(() => {
      if (disabled && armed && !pending) {
        disarm();
      }
    }, [armed, disabled, disarm, pending]);

    useLayoutEffect(() => {
      if (!armed || iconOnly || align === 'start') {
        setOverflowState((prev) =>
          prev.overflows || prev.label !== confirmLabel
            ? { label: confirmLabel, overflows: false }
            : prev,
        );
        return;
      }
      const btn = internalRef.current;
      const overlay = overlayRef.current;
      if (!btn || !overlay) return;
      const doesOverflow = overlay.scrollWidth > btn.clientWidth;
      setOverflowState({ label: confirmLabel, overflows: doesOverflow });
    }, [armed, confirmLabel, iconOnly, align, measureTick]);

    useEffect(() => {
      if (!armed || iconOnly || align === 'start') return undefined;
      if (typeof ResizeObserver === 'undefined') return undefined;
      const btn = internalRef.current;
      if (!btn) return undefined;

      let initial = true;
      const observer = new ResizeObserver(() => {
        if (initial) {
          initial = false;
          return;
        }
        setOverflowState({ label: confirmLabel, overflows: false });
        setMeasureTick((t) => t + 1);
      });
      observer.observe(btn);
      return () => {
        observer.disconnect();
      };
    }, [armed, iconOnly, align, confirmLabel]);

    useEffect(() => {
      if (!armed || isBusy) {
        return undefined;
      }

      const onPointerDown = (event: PointerEvent): void => {
        if (!(event.target instanceof Node)) return;
        if (internalRef.current?.contains(event.target)) return;
        disarm();
      };

      const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          disarm();
        }
      };

      const timer = window.setTimeout(disarm, timeoutMs);
      document.addEventListener('pointerdown', onPointerDown, true);
      document.addEventListener('keydown', onKeyDown, true);

      return () => {
        window.clearTimeout(timer);
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('keydown', onKeyDown, true);
      };
    }, [armed, disarm, isBusy, timeoutMs]);

    const handleClick = (): void => {
      if (disabled || isBusy) return;
      if (!armed) {
        setArmed(true);
        onArmedChangeRef.current?.(true);
        return;
      }

      setPending(true);
      try {
        const result = onConfirm();
        if (result instanceof Promise) {
          void result
            .then(() => {
              if (!mountedRef.current) return;
              setArmed(false);
              onArmedChangeRef.current?.(false);
            })
            .catch((err: unknown) => {
              if (mountedRef.current) {
                setArmed(false);
                onArmedChangeRef.current?.(false);
              }
              onError?.(err);
            })
            .finally(() => {
              if (mountedRef.current) {
                setPending(false);
              }
            });
        } else {
          setPending(false);
          setArmed(false);
          onArmedChangeRef.current?.(false);
        }
      } catch (err: unknown) {
        setPending(false);
        setArmed(false);
        onArmedChangeRef.current?.(false);
        onError?.(err);
      }
    };

    const handleBlur = (event: FocusEvent<HTMLButtonElement>): void => {
      if (!armed || isBusy) return;
      if (
        event.relatedTarget instanceof Node &&
        event.currentTarget.contains(event.relatedTarget)
      ) {
        return;
      }
      disarm();
    };

    const sizeClass = iconOnly
      ? size === 'md'
        ? 'h-9 w-9 shrink-0 justify-center px-0'
        : 'h-8 w-8 min-h-0 shrink-0 justify-center px-0'
      : size === 'md'
        ? 'h-9 px-3 text-xs'
        : 'h-8 min-h-0 shrink-0 px-2 sm:px-2.5 text-tiny';

    const baseClass =
      className !== undefined
        ? `${className} relative overflow-hidden`
        : `tape-deck-btn relative inline-flex items-center justify-center gap-1 overflow-hidden disabled:opacity-50 ${sizeClass} ${VARIANT_CLASSES[variant]}`;

    const effectiveAriaLabel = armed ? confirmLabel : ariaLabel;
    const effectiveTitle = armed ? confirmLabel : title ?? (iconOnly ? ariaLabel : undefined);
    const armedToneClass = ARMED_TONE_CLASSES[variant];
    const alignClass = align === 'start' ? 'justify-start' : 'justify-center';
    const iconOnlyLabel = confirmLabel.length <= 7 ? confirmLabel : shortConfirmLabel;
    const centeredLabel = isOverflowing ? shortConfirmLabel : confirmLabel;

    return (
      <>
        <button
          ref={setRef}
          type="button"
          role={role}
          disabled={disabled || isBusy}
          aria-label={effectiveAriaLabel}
          aria-busy={isBusy ? 'true' : undefined}
          aria-describedby={ariaDescribedBy}
          title={effectiveTitle}
          data-armed={armed ? 'true' : undefined}
          onClick={handleClick}
          onBlur={handleBlur}
          className={baseClass}
        >
          <span
            aria-hidden={armed || undefined}
            className={`inline-flex items-center ${alignClass} gap-1 transition-all duration-150 motion-reduce:transition-none ${
              align === 'start' ? 'w-full' : ''
            } ${armed ? '-translate-y-full opacity-0' : 'translate-y-0 opacity-100'}`}
          >
            {isBusy && !armed ? (
              <>
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                {busyLabel ? <span>{busyLabel}</span> : iconOnly ? null : children}
              </>
            ) : (
              children
            )}
          </span>
          <span
            ref={overlayRef}
            aria-hidden={!armed || undefined}
            className={`absolute inset-0 inline-flex items-center ${alignClass} gap-1 whitespace-nowrap transition-all duration-150 motion-reduce:transition-none ${
              align === 'start' ? 'px-3' : 'px-1'
            } ${armed ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0'} ${armedToneClass}`}
          >
            {isBusy && armed ? (
              <>
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                {iconOnly ? null : (
                  <span className={align === 'start' ? undefined : 'text-micro font-semibold leading-none normal-case tracking-normal'}>
                    {busyLabel ?? centeredLabel}
                  </span>
                )}
              </>
            ) : iconOnly ? (
              <span className="text-micro font-semibold leading-none normal-case tracking-normal whitespace-nowrap">
                {iconOnlyLabel}
              </span>
            ) : align === 'start' ? (
              <>
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words">{confirmLabel}</span>
              </>
            ) : (
              <span className="text-micro font-semibold leading-none normal-case tracking-normal">
                {centeredLabel}
              </span>
            )}
          </span>
        </button>
        <span className="sr-only" aria-live="polite">
          {armed ? confirmLabel : ''}
        </span>
      </>
    );
  },
);
