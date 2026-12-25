import { useId, type ReactNode } from 'react';

/**
 * boxed: bordered row, label left / checkbox right. bare: same layout without chrome (inside a parent box).
 * inline: checkbox then label. compact: small checkbox then label (tables of per-event toggles).
 */
export type ToggleRowVariant = 'boxed' | 'bare' | 'inline' | 'compact';

export interface ToggleRowProps {
  readonly label: ReactNode;
  readonly description?: ReactNode;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly name?: string;
  readonly variant?: ToggleRowVariant;
}

const ROW_CLASS: Readonly<Record<ToggleRowVariant, string>> = {
  boxed:
    'flex items-center justify-between gap-3 rounded-ctl border border-line-subtle bg-card px-3 py-2 text-xs text-ink',
  bare: 'flex items-center justify-between gap-3 text-xs text-ink',
  inline: 'flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink',
  compact: 'flex items-center gap-1.5 text-ink-secondary',
};

/** Labelled checkbox row. The whole row is the label, so the control is keyboard- and pointer-accessible. */
export function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  id,
  name,
  variant = 'boxed',
}: ToggleRowProps): JSX.Element {
  const autoId = useId();
  const inputId = id ?? autoId;
  const descriptionId = `${inputId}-description`;
  const input = (
    <input
      id={inputId}
      name={name}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-describedby={description ? descriptionId : undefined}
      onChange={(e) => onChange(e.target.checked)}
      className={`${variant === 'compact' ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 accent-amber disabled:opacity-50`}
    />
  );
  const text = description ? (
    <span className="min-w-0 flex-1">
      <span className="block">{label}</span>
      <span id={descriptionId} className="mt-0.5 block text-tiny font-normal normal-case tracking-normal text-ink-muted">
        {description}
      </span>
    </span>
  ) : (
    <span>{label}</span>
  );
  const checkboxFirst = variant === 'inline' || variant === 'compact';
  return (
    <label htmlFor={inputId} className={ROW_CLASS[variant]}>
      {checkboxFirst ? input : text}
      {checkboxFirst ? text : input}
    </label>
  );
}
