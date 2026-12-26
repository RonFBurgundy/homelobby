import { useMemo, useState } from 'react';
import type { SeerrMediaItem, WatchlistResponse } from '@homelobby/shared';
import { useSharedWatchlist } from '../../actions';
import { FeedRowFrame } from '../../components/ui';
import { MediaPosterCard } from '../../components/media';
import { fetchWatchlist } from '../../services/watchlistApi';
import type { DiscoverLoadStep, UnifiedRowEntry, UnifiedRowsActions } from './types';

type WatchlistResult = Awaited<ReturnType<typeof fetchWatchlist>>;

export type WatchlistRowActions = Pick<UnifiedRowsActions, 'openSeerrDetail'> & {
  readonly signInAgain: () => void;
};

export function buildWatchlistRows(
  watchlist: readonly SeerrMediaItem[],
  provider: WatchlistResponse['provider'] | null,
  relink: WatchlistResponse['relink'],
  actions: WatchlistRowActions,
): UnifiedRowEntry[] {
  const { openSeerrDetail, signInAgain } = actions;
  const entries: UnifiedRowEntry[] = [];

  if (watchlist.length > 0 || relink !== null) {
    const title = provider?.synced ? `Your ${provider.label} watchlist` : 'Your watchlist';
    entries.push({
      // Key kept for saved Discover layouts.
      key: 'seerr_watchlist',
      title,
      render: (isFocused, registerRow) => {
        const relinkNotice =
          relink !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-amber/30 bg-amber/10 px-3 py-2">
              <p className="font-mono text-micro uppercase tracking-wider text-ink-secondary">
                Sign in with {relink.label} again to keep your watchlist synced
              </p>
              <button
                type="button"
                onClick={signInAgain}
                className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber"
              >
                Sign in again
              </button>
            </div>
          ) : null;

        if (watchlist.length === 0) {
          return (
            <section
              key="seerr_watchlist"
              ref={(el) => registerRow('seerr_watchlist', el)}
              aria-label={title}
              data-focused={isFocused ? 'true' : 'false'}
              className="w-full"
            >
              {relinkNotice}
            </section>
          );
        }

        const row = (
          <FeedRowFrame
            key="seerr_watchlist"
            rowKey="seerr_watchlist"
            title={title}
            isFocused={isFocused}
            registerRowRef={registerRow}
            cardDensity="poster"
            fullWidth
          >
            {watchlist.map((item) => (
              <MediaPosterCard
                key={`seerr_watchlist-${item.mediaType}-${item.id}`}
                item={item}
                onOpen={(selected) => openSeerrDetail(selected.mediaType, selected.id)}
              />
            ))}
          </FeedRowFrame>
        );

        return relinkNotice ? (
          <div key="seerr_watchlist" className="w-full space-y-2">
            {relinkNotice}
            {row}
          </div>
        ) : (
          row
        );
      },
    });
  }

  return entries;
}

export interface WatchlistRowState {
  readonly load: DiscoverLoadStep<WatchlistResult | void>;
  readonly watchlist: readonly SeerrMediaItem[];
  readonly provider: WatchlistResponse['provider'] | null;
  readonly relink: WatchlistResponse['relink'];
}

export function useWatchlistRow(): WatchlistRowState {
  const shared = useSharedWatchlist();
  const [watchlist, setWatchlist] = useState<SeerrMediaItem[]>([]);
  const [provider, setProvider] = useState<WatchlistResponse['provider'] | null>(null);
  const [relink, setRelink] = useState<WatchlistResponse['relink']>(null);

  const sharedReload = shared?.reload;
  const load = useMemo<DiscoverLoadStep<WatchlistResult | void>>(
    () =>
      sharedReload !== undefined
        ? {
            start: () => sharedReload(),
            apply: () => undefined,
          }
        : {
            start: () => fetchWatchlist(),
            apply: (watchlistRes) => {
              if (watchlistRes.status === 'fulfilled' && watchlistRes.value !== undefined) {
                setWatchlist(watchlistRes.value.items);
                setProvider(watchlistRes.value.provider);
                setRelink(watchlistRes.value.relink);
              } else {
                setWatchlist([]);
                setProvider(null);
                setRelink(null);
              }
            },
          },
    [sharedReload],
  );

  if (shared !== null) {
    return {
      load,
      watchlist: shared.items,
      provider: shared.provider,
      relink: shared.relink,
    };
  }

  return { load, watchlist, provider, relink };
}
