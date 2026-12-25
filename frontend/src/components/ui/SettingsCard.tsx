import { useId, type ReactNode } from 'react';

export interface SettingsCardProps {
  readonly title: ReactNode;
  /** Pre-styled icon node (e.g. `<Bell className="h-4 w-4 text-amber" aria-hidden="true" />`). */
  readonly icon?: ReactNode;
  readonly description?: ReactNode;
  /** Right-aligned header controls (buttons, status chips). */
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
  readonly id?: string;
  /** Extra layout classes such as `xl:col-span-2`. */
  readonly className?: string;
}

const CARD_CLASS = 'rounded-card border border-line-subtle bg-surface p-4';
const HEADING_CLASS =
  'flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary';

/** Settings/account card: bordered surface with an uppercase icon heading and optional header actions. */
export function SettingsCard({
  title,
  icon,
  description,
  actions,
  children,
  id,
  className,
}: SettingsCardProps): JSX.Element {
  const headingId = useId();
  const heading = (
    <h2 id={headingId} className={actions ? HEADING_CLASS : `mb-3 ${HEADING_CLASS}`}>
      {icon}
      {title}
    </h2>
  );
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={className ? `${CARD_CLASS} ${className}` : CARD_CLASS}
    >
      {actions ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          {heading}
          {actions}
        </div>
      ) : (
        heading
      )}
      {description ? <p className="mb-3 text-xs text-ink-muted">{description}</p> : null}
      {children}
    </section>
  );
}
