import { useContext, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw } from 'lucide-react';
import { ToolRowContext } from './toolRow';
import { ViewOptionsButton, type ViewOptionsState } from './ViewOptions';

export interface ViewToolbarProps {
  left?: ReactNode;
  right?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshLabel?: string;
  className?: string;
  /** With no `left`, the right group takes the whole row (a full-width search). */
  fill?: boolean;
  /** The page's filters, shown in the popover of the eye key. */
  filters?: ReactNode;
  filtersActiveCount?: number;
  filtersLabel?: string;
  /** Passing this declares that the page has filters, so the eye is drawn even with none to show. */
  filtersState?: ViewOptionsState;
  /** Popover text when `filtersState` is `empty`. */
  filtersEmptyMessage?: string;
}

/**
 * Canonical view toolbar shared across Discover, Music, Books, My Requests,
 * Issues, and Account views. Keeps segmented transport bays, search/actions,
 * and the icon-only amber refresh key visually identical.
 *
 * Under a `ToolRowContext` the tools move into the host's row and Refresh is the
 * host's; only a `left` group stays in place.
 */
export function ViewToolbar({
  left,
  right,
  onRefresh,
  refreshing = false,
  refreshLabel = 'Refresh',
  className = '',
  fill = false,
  filters,
  filtersActiveCount,
  filtersLabel,
  filtersState,
  filtersEmptyMessage,
}: ViewToolbarProps) {
  const toolRow = useContext(ToolRowContext);
  const setRefresh = toolRow?.setRefresh;
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const refreshable = onRefresh !== undefined;

  useEffect(() => {
    if (!setRefresh || !refreshable) return undefined;
    setRefresh({ onRefresh: () => refreshRef.current?.(), refreshing, label: refreshLabel });
    return () => setRefresh(null);
  }, [setRefresh, refreshable, refreshing, refreshLabel]);

  const hasEye = Boolean(filters) || filtersState !== undefined;

  const tools = (
    <>
      {right}
      {hasEye ? (
        <ViewOptionsButton
          {...(filtersState !== undefined ? { state: filtersState } : {})}
          {...(filtersLabel !== undefined ? { label: filtersLabel } : {})}
          {...(filtersActiveCount !== undefined ? { activeCount: filtersActiveCount } : {})}
          {...(filtersEmptyMessage !== undefined ? { emptyMessage: filtersEmptyMessage } : {})}
        >
          {filters}
        </ViewOptionsButton>
      ) : null}
    </>
  );

  if (toolRow) {
    return (
      <>
        {toolRow.target ? createPortal(tools, toolRow.target) : null}
        {left ? (
          <div
            className={`flex shrink-0 flex-wrap items-center gap-2 border-b border-line-subtle pb-2.5 ${className}`.trim()}
          >
            {left}
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div
      className={`flex shrink-0 flex-col gap-2.5 border-b border-line-subtle pb-2.5 sm:flex-row sm:items-center sm:justify-between ${className}`.trim()}
    >
      {left ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">{left}</div>
      ) : (
        !fill && <div />
      )}

      {(right || hasEye || onRefresh) && (
        <div
          className={`flex w-full min-w-0 flex-nowrap items-center justify-end gap-2 ${fill ? '' : 'sm:w-auto'}`}
        >
          {tools}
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
