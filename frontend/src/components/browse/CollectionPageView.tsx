import { useEffect, useRef } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { ToolButton, ViewToolbar, cardGridClass, useDensity } from '../ui';
import { goBackOrHome } from '../../navigation';
import { useCollectionPage } from './useCollectionPage';
import type { BrowseCollectionSource, BrowseHost } from './types';

export interface CollectionPageViewProps {
  readonly source: BrowseCollectionSource;
  readonly entityId: string;
  readonly host: BrowseHost;
}

/** Generic page for one entity of a browse source: toolbar with back key plus an item grid. */
export function CollectionPageView({
  source,
  entityId,
  host,
}: CollectionPageViewProps): JSX.Element {
  const page = useCollectionPage(source, entityId);
  const density = useDensity();
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const { hasMore, loading, loadingMore, error, loadMore } = page;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || loading || loadingMore || error) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, error, loadMore, page.items.length]);

  const heading = page.title ?? source.rowTitle;
  const failedFirstPage = error !== null && page.items.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        left={
          <>
            <ToolButton
              icon={<ArrowLeft />}
              label="Back to Discover"
              onClick={goBackOrHome}
            />
            {page.logoUrl ? (
              <span className="inline-flex aspect-[16/9] h-7 shrink-0 items-center justify-center rounded-ctl bg-card p-1">
                <img
                  src={page.logoUrl}
                  alt=""
                  className="h-full w-full object-contain"
                />
              </span>
            ) : null}
            <h1 className="min-w-0 truncate text-sm font-black uppercase tracking-wide text-ink">
              {heading}
            </h1>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto pt-4 pr-1">
        {loading ? (
          <div
            role="status"
            className="flex flex-col items-center justify-center gap-3 py-16 text-ink-secondary"
          >
            <Loader2 className="h-6 w-6 animate-spin text-amber" aria-hidden="true" />
            <p className="font-mono text-xs uppercase tracking-wider">Loading {heading}…</p>
          </div>
        ) : failedFirstPage ? (
          <div
            role="alert"
            className="rounded-card border border-status-error/40 bg-surface p-6 text-center text-xs text-status-error"
          >
            <p>{error}</p>
            <button
              type="button"
              onClick={page.retry}
              className="tape-deck-btn mt-3 px-4 py-2 text-xs text-amber"
            >
              Try again
            </button>
          </div>
        ) : page.items.length === 0 ? (
          <div className="rounded-card border border-line-subtle bg-surface p-6 text-center text-xs text-ink-secondary">
            Nothing to show here yet.
          </div>
        ) : (
          <div className="space-y-4 pb-6">
            <div className={cardGridClass(density, 'poster')}>
              {page.items.map((item) => (
                <div key={source.itemKey(item)} className="min-w-0">
                  {source.renderItem(item, () => source.onOpenItem(item, host))}
                </div>
              ))}
            </div>
            {error !== null ? (
              <div role="alert" className="text-center text-xs text-status-error">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={page.retry}
                  className="tape-deck-btn mt-2 px-4 py-2 text-xs text-amber"
                >
                  Try again
                </button>
              </div>
            ) : null}
            {hasMore && error === null ? (
              <div ref={sentinelRef} className="flex justify-center py-2">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="tape-deck-btn px-4 py-2 text-xs text-amber disabled:opacity-50"
                >
                  {loadingMore ? 'Loading…' : 'Load more'}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
