import type { ReactNode } from 'react';

export type ToolButtonVariant = 'default' | 'danger' | 'accent';

export interface ToolButtonProps {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
  readonly variant?: ToolButtonVariant;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly compact?: boolean;
  /** Icon-only square button: the label stays as aria-label and tooltip. */
  readonly iconOnly?: boolean;
  readonly ariaExpanded?: boolean;
  readonly ariaControls?: string;
  readonly ariaDescribedBy?: string;
  readonly ariaLabel?: string;
  readonly ariaPressed?: boolean;
  readonly className?: string;
}

const VARIANT_CLASSES: Record<ToolButtonVariant, string> = {
  default: 'text-ink-secondary hover:text-amber',
  danger: 'text-ink-secondary hover:text-status-error',
  accent: 'text-amber',
};

export function ToolButton({
  icon,
  label,
  onClick,
  variant = 'default',
  busy = false,
  busyLabel,
  disabled = false,
  title,
  compact = false,
  iconOnly = false,
  ariaExpanded,
  ariaControls,
  ariaDescribedBy,
  ariaLabel,
  ariaPressed,
  className = '',
}: ToolButtonProps) {
  const shown = busy ? (busyLabel ?? label) : label;
  const sizeClass = iconOnly
    ? 'h-8 w-8 min-h-0 shrink-0 justify-center px-0'
    : compact
      ? 'h-8 min-h-0 shrink-0 px-2 sm:px-2.5'
      // 32px key like the toolbar refresh; the pseudo-element keeps a 40px touch target on phones.
      : "h-8 min-h-0 px-2.5 after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] sm:after:hidden";
  return (
    <button
      type="button"
      title={title ?? (iconOnly ? (ariaLabel ?? label) : undefined)}
      aria-label={ariaLabel ?? label}
      aria-busy={busy ? 'true' : undefined}
      aria-describedby={ariaDescribedBy}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      aria-pressed={ariaPressed}
      disabled={disabled || busy}
      onClick={onClick}
      className={`tape-deck-btn inline-flex items-center gap-1 text-tiny disabled:opacity-50 ${sizeClass} ${VARIANT_CLASSES[variant]}${className ? ` ${className}` : ''}`}
    >
      {icon !== null && icon !== undefined ? (
        <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {iconOnly ? null : <span className="hidden sm:inline">{shown}</span>}
    </button>
  );
}

export interface ToolTrayProps {
  readonly children: ReactNode;
  readonly className?: string;
}

export function ToolTray({ children, className }: ToolTrayProps) {
  return (
    <div className={`flex flex-wrap items-center justify-end gap-1.5${className ? ` ${className}` : ''}`}>
      {children}
    </div>
  );
}
