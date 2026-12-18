import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

export interface ViewToolbarProps {
  left?: ReactNode;
  right?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshLabel?: string;
  className?: string;
}

/**
 * Canonical view toolbar shared across Discover, Music, Books, My Requests,
 * Issues, and Account views. Keeps segmented transport bays, search/actions,
 * and the icon-only amber refresh key visually identical.
 */
export function ViewToolbar({
  left,
  right,
  onRefresh,
  refreshing = false,
  refreshLabel = 'Refresh',
  className = '',
}: ViewToolbarProps) {
  return (
    <div
      className={`flex shrink-0 flex-col gap-2.5 border-b border-line-subtle pb-2.5 sm:flex-row sm:items-center sm:justify-between ${className}`.trim()}
    >
      {left ? <div className="flex min-w-0 flex-wrap items-center gap-2">{left}</div> : <div />}

      {(right || onRefresh) && (
        <div className="flex w-full min-w-0 flex-nowrap items-center justify-end gap-2 sm:w-auto">
          {right}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label={refreshLabel}
              title={refreshLabel}
              className="tape-deck-btn inline-flex h-8 w-8 shrink-0 items-center justify-center p-0 text-amber disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
