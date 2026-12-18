import { ArrowRight } from 'lucide-react';

export interface SeeMoreCardProps {
  readonly variant: 'poster' | 'square';
  readonly label: string;
  readonly subtitle?: string;
  readonly onClick: () => void;
  readonly className?: string;
}

/**
 * Tactile Obsidian end-cap card placed as the final card in horizontal discovery rails.
 * Replaces floating SEE ALL / FOCUS row action buttons.
 */
export function SeeMoreCard({
  variant,
  label,
  subtitle,
  onClick,
  className = '',
}: SeeMoreCardProps): JSX.Element {
  const aspectClass = variant === 'square' ? 'aspect-square' : 'aspect-[2/3]';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={subtitle ? `${label} — ${subtitle}` : label}
      className={`group snap-start flex flex-col overflow-hidden rounded-[4px] border border-line-subtle bg-card text-left transition-colors hover:border-amber/50 hover:bg-card-hover focus:outline-none focus-visible:ring-1 focus-visible:ring-amber ${className}`}
    >
      <div
        className={`flex ${aspectClass} w-full flex-col items-center justify-center gap-2.5 bg-obsidian p-4 text-center`}
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-[3px] border border-line bg-elevated text-amber transition-transform duration-150 group-hover:translate-x-0.5 group-hover:border-amber/50">
          <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="space-y-0.5">
          <p className="font-mono text-xs font-bold uppercase tracking-wider text-white group-hover:text-amber">
            {label}
          </p>
          {subtitle && (
            <p className="text-micro text-[var(--text-secondary)]">{subtitle}</p>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-center p-2.5">
        <span className="truncate font-mono text-micro font-semibold uppercase tracking-wider text-amber">
          {label} &rarr;
        </span>
      </div>
    </button>
  );
}
