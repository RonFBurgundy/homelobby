import type { ComponentType, ReactNode } from 'react';
import { Bookmark, BookmarkCheck } from 'lucide-react';
import type { LibrarySaveControl } from './registry';

export interface FormatRowProps {
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  /** Short facts shown beside the label (duration, chapters, ...). */
  readonly meta?: ReactNode;
  readonly saveLabel: string;
  readonly save?: LibrarySaveControl | null;
  readonly children: ReactNode;
}

/** Shared row chrome for one library format: label, optional save toggle, and the action buttons. */
export function FormatRow({
  label,
  icon: Icon,
  meta,
  saveLabel,
  save,
  children,
}: FormatRowProps): JSX.Element {
  return (
    <div
      data-library-format={label.toLowerCase()}
      className="flex flex-col gap-2 rounded-ctl border border-line bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
        <span className="text-xs font-semibold uppercase tracking-wider text-ink">
          {label}
        </span>
        {meta ? (
          <span className="min-w-0 truncate font-mono text-micro text-ink-muted">{meta}</span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {save ? (
          <button
            type="button"
            disabled={save.disabled}
            aria-pressed={save.saved}
            data-active={save.saved}
            onClick={save.onToggle}
            className="tape-deck-btn h-9 px-3 text-xs disabled:opacity-50"
          >
            {save.saved && <span className="tape-deck-indicator" aria-hidden="true" />}
            {save.saved ? (
              <BookmarkCheck
                className="h-3.5 w-3.5 fill-amber/25 text-amber"
                aria-hidden="true"
              />
            ) : (
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{save.saved ? 'Saved' : saveLabel}</span>
          </button>
        ) : null}
        {children}
      </div>
    </div>
  );
}
