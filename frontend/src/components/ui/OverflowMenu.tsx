import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { MoreVertical } from 'lucide-react';

export interface OverflowMenuItem {
  readonly key: string;
  readonly label: string;
  /** Longer explanation, shown as a tooltip. */
  readonly title?: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface OverflowMenuProps {
  /** Accessible name of the trigger. */
  readonly label: string;
  readonly items: readonly OverflowMenuItem[];
  readonly className?: string;
}

/**
 * Small "more actions" menu. The trigger has a 44px touch target; the list opens on Enter, Space or tap,
 * moves with the arrow keys and closes on Escape or an outside tap.
 */
export function OverflowMenu({ label, items, className = '' }: OverflowMenuProps): JSX.Element | null {
  const [open, setOpen] = useState<boolean>(false);
  const [placement, setPlacement] = useState<CSSProperties>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const dismiss = (): void => setOpen(false);
    document.addEventListener('pointerdown', onPointerDown);
    // Fixed placement follows the trigger only at open time, so any scroll or resize closes the list.
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    itemRefs.current.find((el) => el && !el.disabled)?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  if (items.length === 0) return null;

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
    enabled[next]?.focus();
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          const rect = triggerRef.current?.getBoundingClientRect();
          if (rect) {
            const width = Math.min(224, window.innerWidth * 0.7);
            const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
            setPlacement({ top: rect.bottom + 2, left, width });
          }
          setOpen((prev) => !prev);
        }}
        className="flex h-11 w-11 items-center justify-center focus:outline-none focus-visible:ring-1 focus-visible:ring-amber"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-[3px] border border-line-subtle bg-obsidian/90 text-ink-secondary backdrop-blur-sm hover:text-amber">
          <MoreVertical className="h-4 w-4" aria-hidden="true" />
        </span>
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          style={placement}
          className="fixed z-50 rounded-[4px] border border-line bg-surface py-1 shadow-xl"
        >
          {items.map((item, index) => (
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
              className="flex min-h-[44px] w-full items-center gap-2 px-3 py-2 text-left text-xs text-white hover:bg-card-hover focus:bg-card-hover focus:outline-none disabled:opacity-50 sm:min-h-[36px]"
            >
              {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
              <span className="min-w-0 flex-1 break-words">{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
