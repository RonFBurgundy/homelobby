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
  readonly ariaExpanded?: boolean;
  readonly ariaControls?: string;
  readonly ariaLabel?: string;
  readonly ariaPressed?: boolean;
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
  ariaExpanded,
  ariaControls,
  ariaLabel,
  ariaPressed,
}: ToolButtonProps) {
  const shown = busy ? (busyLabel ?? label) : label;
  return (
    <button
      type="button"
      aria-label={ariaLabel ?? label}
      aria-busy={busy ? 'true' : undefined}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      aria-pressed={ariaPressed}
      disabled={disabled || busy}
      onClick={onClick}
      className={`tape-deck-btn inline-flex min-h-[40px] sm:min-h-0 items-center gap-1 px-2.5 py-1 text-[11px] disabled:opacity-50 ${VARIANT_CLASSES[variant]}`}
    >
      <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">
        {icon}
      </span>
      <span className="hidden sm:inline">{shown}</span>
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
