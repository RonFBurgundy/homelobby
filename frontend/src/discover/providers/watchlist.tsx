import { useMemo, useState } from 'react';
import type { SeerrMediaItem } from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { MediaPosterCard } from '../../components/media';
import { fetchSeerrWatchlist } from '../../services/seerrApi';
import type { DiscoverLoadStep, UnifiedRowEntry, UnifiedRowsActions } from './types';

type WatchlistResult = Awaited<ReturnType<typeof fetchSeerrWatchlist>>;

export function buildWatchlistRows(
  watchlist: readonly SeerrMediaItem[],
  seerrConfigured: boolean,
  actions: Pick<UnifiedRowsActions, 'openSeerrDetail'>,
): UnifiedRowEntry[] {
  const { openSeerrDetail } = actions;
  const entries: UnifiedRowEntry[] = [];

  if (seerrConfigured && watchlist.length > 0) {
    entries.push({
      key: 'seerr_watchlist',
      title: 'Your watchlist',
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key="seerr_watchlist"
          rowKey="seerr_watchlist"
          title="Your watchlist"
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
      ),
    });
  }

  return entries;
}

export interface WatchlistRowState {
  readonly load: DiscoverLoadStep<WatchlistResult>;
  readonly watchlist: SeerrMediaItem[];
}

export function useWatchlistRow(): WatchlistRowState {
  const [watchlist, setWatchlist] = useState<SeerrMediaItem[]>([]);

  const load = useMemo<DiscoverLoadStep<WatchlistResult>>(
    () => ({
      start: () => fetchSeerrWatchlist(),
      apply: (watchlistRes) => {
        if (watchlistRes.status === 'fulfilled') {
          setWatchlist(watchlistRes.value.items);
        } else {
          setWatchlist([]);
        }
      },
    }),
    [],
  );

  return { load, watchlist };
}
