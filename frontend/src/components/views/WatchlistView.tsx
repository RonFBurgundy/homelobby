import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark } from 'lucide-react';
import type { MediaRequestType } from '@homelobby/shared';
import {
  DetailHost,
  createDefaultDetailRegistry,
  seerrRef,
  useDetailHost,
  type DetailRef,
} from '../../detail';
import {
  renderWatchlistRelinkNotice,
  usePatchedWatchlist,
  useWatchlistRow,
  useWatchlistSignIn,
} from '../../discover/providers/watchlist';
import { MediaPosterCard } from '../media';
import { ToolRowContext, ViewToolbar, cardGridClass, useDensity } from '../ui';

export interface WatchlistViewProps {
  readonly mediaType: MediaRequestType;
  readonly csrfToken: string | null;
  readonly isAdmin?: boolean;
  readonly onNavigate?: (target: string) => void;
}

/** The viewer's whole watchlist for one media type, as a grid. */
export function WatchlistView({
  mediaType,
  csrfToken,
  isAdmin = false,
  onNavigate,
}: WatchlistViewProps): JSX.Element {
  const row = useWatchlistRow();
  const { relink, loaded } = row;
  const { items: watchlist, load, onItemChanged, onItemCancelled } = usePatchedWatchlist(row);
  const [refreshing, setRefreshing] = useState<boolean>(true);
  // Its own window host, so that a request or cancel made in a window reaches the cards.
  const detailHost = useDetailHost();
  const currentRef = useRef<DetailRef | null>(null);
  currentRef.current = detailHost.current?.ref ?? null;
  const callbacksRef = useRef({ onItemChanged, onItemCancelled, onNavigate });
  callbacksRef.current = { onItemChanged, onItemCancelled, onNavigate };
  const detailRegistry = useMemo(
    () =>
      createDefaultDetailRegistry({
        onChanged: () => {
          if (currentRef.current) callbacksRef.current.onItemChanged(currentRef.current);
        },
        onCancelled: () => {
          if (currentRef.current) callbacksRef.current.onItemCancelled(currentRef.current);
        },
      }),
    [],
  );
  const signInAgain = useWatchlistSignIn(csrfToken);
  const density = useDensity();
  const embedded = useContext(ToolRowContext) !== null;

  const refresh = useCallback(async (): Promise<void> => {
    setRefreshing(true);
    // A failed fetch leaves `loaded` false (or the last items in place); `apply` handles both.
    const [result] = await Promise.allSettled([load.start()]);
    load.apply(result);
    setRefreshing(false);
  }, [load]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const items = watchlist.filter((item) => item.mediaType === mediaType);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewToolbar
        onRefresh={() => void refresh()}
        refreshing={refreshing}
        refreshLabel="Refresh watchlist"
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${embedded ? '' : 'pt-4'}`}>
        {relink !== null && (
          <div className="mb-4">{renderWatchlistRelinkNotice(relink.label, signInAgain)}</div>
        )}
        {!loaded && refreshing ? (
          <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
            Loading watchlist…
          </div>
        ) : !loaded ? (
          <div
            role="alert"
            className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            Could not load your watchlist. Refresh to try again.
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-6 text-center">
            <Bookmark className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-ink">
              Nothing on your watchlist yet. Use Watchlist on any movie or show.
            </p>
          </div>
        ) : (
          <div className={cardGridClass(density, 'poster')}>
            {items.map((item) => (
              <MediaPosterCard
                key={`${item.mediaType}-${item.id}`}
                item={item}
                onOpen={(selected) =>
                  detailHost.openDetail(seerrRef(selected.mediaType, selected.id))
                }
              />
            ))}
          </div>
        )}
      </div>
      <DetailHost
        registry={detailRegistry}
        state={detailHost}
        csrfToken={csrfToken}
        isAdmin={isAdmin}
        onNavigate={onNavigate ?? (() => undefined)}
      />
    </div>
  );
}
