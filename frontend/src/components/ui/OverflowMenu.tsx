import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, MoreVertical } from 'lucide-react';
import { ConfirmButton } from './ConfirmButton';
import { ToolButton } from './ToolButton';

export interface OverflowMenuItem {
  readonly key: string;
  readonly label: string;
  /** Longer explanation, shown as a tooltip. */
  readonly title?: string;
  readonly icon?: ReactNode;
  readonly variant?: 'default' | 'accent' | 'danger';
  readonly confirm?: boolean;
  readonly confirmLabel?: string;
  readonly disabled?: boolean;
  readonly onSelect: () => void | Promise<void>;
}

export interface OverflowMenuProps {
  /** Accessible name of the trigger. */
  readonly label: string;
  readonly items: readonly OverflowMenuItem[];
  /** Optional text label rendered inside a tactile button trigger instead of the vertical dots icon. */
  readonly triggerLabel?: string;
  /** Trigger style: vertical dots (default) or compact tape-deck chevron key for split buttons. */
  readonly triggerVariant?: 'dots' | 'caret';
  /** Keep a 1-item list as a dropdown menu instead of collapsing into a standalone ToolButton. */
  readonly allowSingleItemMenu?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly triggerClassName?: string;
  /** Starts open; used by static-render tests and callers that need a pre-opened list. */
  readonly initialOpen?: boolean;
  /** Optional controlled open state (e.g. when a split button's main half also toggles the menu). */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

/** Trigger movement (px) beyond which a scroll is treated as moving the menu's anchor away. */
export const MENU_SCROLL_TOLERANCE_PX = 4;

interface RectLike {
  readonly top: number;
  readonly left: number;
}

/**
 * Whether a scroll event should dismiss an open menu: only when the trigger actually moved,
 * never for scrolling inside the menu list itself.
 */
export function shouldCloseOnScroll(
  openRect: RectLike,
  currentRect: RectLike,
  eventTargetInsideMenu: boolean,
): boolean {
  if (eventTargetInsideMenu) return false;
  return (
    Math.abs(currentRect.top - openRect.top) > MENU_SCROLL_TOLERANCE_PX ||
    Math.abs(currentRect.left - openRect.left) > MENU_SCROLL_TOLERANCE_PX
  );
}

/**
 * Small "more actions" menu. The trigger has a 44px touch target; the list opens on Enter, Space or tap,
 * moves with the arrow keys and closes on Escape or an outside tap.
 */
export function OverflowMenu({
  label,
  items,
  triggerLabel,
  triggerVariant = 'dots',
  allowSingleItemMenu = false,
  disabled = false,
  className = '',
  triggerClassName = '',
  initialOpen = false,
  open: controlledOpen,
  onOpenChange,
}: OverflowMenuProps): JSX.Element | null {
  const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(initialOpen);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)): void => {
    const resolved = typeof next === 'function' ? next(open) : next;
    if (controlledOpen === undefined) {
      setUncontrolledOpen(resolved);
    }
    onOpenChange?.(resolved);
  };
  const [placement, setPlacement] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const minMenuItems = allowSingleItemMenu ? 1 : 2;

  const computePlacement = (): CSSProperties => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return {};
    const width = Math.min(224, window.innerWidth * 0.7);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const maxHeightCap = Math.max(120, Math.min(280, window.innerHeight - 16));
    if (spaceBelow < 180 && spaceAbove > spaceBelow) {
      return {
        bottom: window.innerHeight - rect.top + 2,
        left,
        width,
        maxHeight: Math.min(maxHeightCap, Math.max(120, spaceAbove)),
      };
    }
    return {
      top: rect.bottom + 2,
      left,
      width,
      maxHeight: Math.min(maxHeightCap, Math.max(120, spaceBelow)),
    };
  };

  useEffect(() => {
    if (!open || items.length < minMenuItems) return undefined;
    setPlacement(computePlacement());
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return;
      const inside =
        (rootRef.current?.contains(event.target) ?? false) ||
        (listRef.current?.contains(event.target) ?? false);
      if (!inside) setOpen(false);
    };
    const dismiss = (): void => setOpen(false);
    const openRect = triggerRef.current?.getBoundingClientRect();
    const onScroll = (event: Event): void => {
      const current = triggerRef.current?.getBoundingClientRect();
      if (!openRect || !current) {
        setOpen(false);
        return;
      }
      const inside = event.target instanceof Node && (listRef.current?.contains(event.target) ?? false);
      if (shouldCloseOnScroll(openRect, current, inside)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    // Fixed placement follows the trigger only at open time, so close when a scroll moves the trigger.
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', dismiss);
    itemRefs.current.find((el) => el && !el.disabled)?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open, items.length, minMenuItems]);

  if (items.length === 0) return null;

  if (!allowSingleItemMenu && items.length === 1) {
    const only = items[0]!;
    if (only.confirm) {
      return (
        <ConfirmButton
          size="sm"
          variant={only.variant ?? 'default'}
          confirmLabel={only.confirmLabel ?? 'Are you sure?'}
          ariaLabel={only.label}
          title={only.title}
          disabled={disabled || Boolean(only.disabled)}
          onConfirm={only.onSelect}
          className={`tape-deck-btn inline-flex items-center gap-1 text-tiny disabled:opacity-50 h-8 min-h-0 shrink-0 px-2 sm:px-2.5 ${
            only.variant === 'danger'
              ? 'text-ink-secondary hover:text-status-error'
              : only.variant === 'accent'
                ? 'text-amber'
                : 'text-ink-secondary hover:text-amber'
          }${className ? ` ${className}` : ''}`}
        >
          {only.icon ? (
            <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">
              {only.icon}
            </span>
          ) : null}
          <span className="hidden sm:inline">{only.label}</span>
        </ConfirmButton>
      );
    }
    return (
      <ToolButton
        compact
        icon={only.icon ?? null}
        label={only.label}
        ariaLabel={only.label}
        title={only.title}
        disabled={disabled || Boolean(only.disabled)}
        onClick={only.onSelect}
        className={className}
      />
    );
  }

  const close = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const enabled = itemRefs.current.filter((el): el is HTMLButtonElement => el !== null && !el.disabled);
    if (enabled.length === 0) return;
    const at = enabled.findIndex((el) => el === document.activeElement);
    let next = at;
    if (event.key === 'ArrowDown') next = (at + 1) % enabled.length;
    else if (event.key === 'ArrowUp') next = (at - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') next = 0;
    else next = enabled.length - 1;
    enabled[next]?.focus({ preventScroll: true });
  };

  const openMenu = (): void => {
    setPlacement(computePlacement());
    setOpen((prev) => !prev);
  };

  // The list is `fixed`, but card rails use layout containment (`container-type`) and overflow clipping,
  // which turn the nearest ancestor into its containing block and clip it. Portal it to <body> so it is
  // always positioned against the viewport and its focus() never scrolls (and so dismisses) the rail.
  const renderList = (list: JSX.Element): ReactNode =>
    typeof document === 'undefined' ? list : createPortal(list, document.body);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      {triggerLabel ? (
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          disabled={disabled}
          onClick={openMenu}
          className={`tape-deck-btn inline-flex h-8 items-center gap-1 whitespace-nowrap px-2.5 text-micro text-ink disabled:opacity-50${triggerClassName ? ` ${triggerClassName}` : ''}`}
        >
          <span>{triggerLabel}</span>
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
        </button>
      ) : triggerVariant === 'caret' ? (
        <button
          ref={triggerRef}
          type="button"
          title={label}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          disabled={disabled}
          onClick={openMenu}
          className={`tape-deck-btn inline-flex h-9 w-8 shrink-0 items-center justify-center px-0 text-ink-secondary hover:text-amber disabled:opacity-50${triggerClassName ? ` ${triggerClassName}` : ''}`}
        >
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          disabled={disabled}
          onClick={openMenu}
          className="flex h-11 w-11 items-center justify-center focus:outline-none focus-visible:ring-1 focus-visible:ring-amber disabled:opacity-50"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-ctl border border-line-subtle bg-obsidian/90 text-ink-secondary backdrop-blur-sm hover:text-amber">
            <MoreVertical className="h-4 w-4" aria-hidden="true" />
          </span>
        </button>
      )}
      {open ? renderList(
        <div
          ref={listRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          style={placement}
          className="fixed z-50 overflow-y-auto rounded-card border border-line bg-surface py-1 shadow-xl"
        >
          {items.map((item, index) => {
            const itemToneClass =
              item.variant === 'danger'
                ? 'text-status-error hover:bg-status-error/10 focus:bg-status-error/10'
                : item.variant === 'accent'
                  ? 'text-amber hover:bg-card-hover focus:bg-card-hover'
                  : 'text-ink hover:bg-card-hover focus:bg-card-hover';
            const itemClass = `flex min-h-[44px] w-full items-center gap-2 px-3 py-2 text-left text-xs focus:outline-none disabled:opacity-50 sm:min-h-[36px] ${itemToneClass}`;
            if (item.confirm) {
              return (
                <ConfirmButton
                  key={item.key}
                  ref={(el) => {
                    itemRefs.current[index] = el;
                  }}
                  role="menuitem"
                  align="start"
                  variant={item.variant ?? 'danger'}
                  confirmLabel={item.confirmLabel ?? 'Are you sure?'}
                  title={item.title}
                  disabled={item.disabled}
                  onConfirm={() => {
                    const result = item.onSelect();
                    if (result instanceof Promise) {
                      return result.then(() => {
                        close();
                      });
                    }
                    close();
                    return undefined;
                  }}
                  className={itemClass}
                >
                  {item.icon ? <span className="shrink-0" aria-hidden="true">{item.icon}</span> : null}
                  <span className="min-w-0 flex-1 break-words">{item.label}</span>
                </ConfirmButton>
              );
            }
            return (
              <button
                key={item.key}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitem"
                title={item.title}
                disabled={item.disabled}
                onClick={() => {
                  item.onSelect();
                  close();
                }}
                className={itemClass}
              >
                {item.icon ? <span className="shrink-0" aria-hidden="true">{item.icon}</span> : null}
                <span className="min-w-0 flex-1 break-words">{item.label}</span>
              </button>
            );
          })}
        </div>,
      ) : null}
    </div>
  );
}
