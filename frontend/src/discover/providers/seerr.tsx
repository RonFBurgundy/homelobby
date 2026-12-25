import { useMemo, useState } from 'react';
import type { SeerrDiscoverRow } from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { MediaPosterCard, SeeMoreCard } from '../../components/media';
import { fetchSeerrHome } from '../../services/seerrApi';
import { splitSeerrRows, type SeerrSplit } from '../utils';
import type { DiscoverLoadStep, UnifiedRowEntry, UnifiedRowsActions } from './types';

type SeerrHomeResult = Awaited<ReturnType<typeof fetchSeerrHome>>;

export function buildSeerrRows(
  seerrConfigured: boolean,
  seerrSplit: SeerrSplit,
  actions: Pick<UnifiedRowsActions, 'openSeerrDetail' | 'setFilter'>,
): UnifiedRowEntry[] {
  const { openSeerrDetail, setFilter } = actions;
  const entries: UnifiedRowEntry[] = [];

  const seerrEntries: Array<{ key: string; row: SeerrDiscoverRow | null }> = [
    { key: 'trending_movies', row: seerrSplit.trendingMovies },
    { key: 'popular_movies', row: seerrSplit.popularMovies },
    { key: 'trending_tv', row: seerrSplit.trendingTv },
    { key: 'popular_tv', row: seerrSplit.popularTv },
    ...seerrSplit.extras.map((row) => ({ key: `seerr_${row.key}`, row })),
  ];

  if (seerrConfigured) {
    for (const { key, row } of seerrEntries) {
      if (!row || row.items.length === 0) continue;
      const isTvRow = key.includes('tv');
      entries.push({
        key,
        title: row.title,
        render: (isFocused, registerRow) => (
          <FeedRowFrame
            key={key}
            rowKey={key}
            title={row.title}
            isFocused={isFocused}
            registerRowRef={registerRow}
            cardDensity="poster"
            fullWidth
          >
            {row.items.map((item) => (
              <MediaPosterCard
                key={`${key}-${item.id}`}
                item={item}
                onOpen={(selected) => openSeerrDetail(selected.mediaType, selected.id)}
              />
            ))}
            <SeeMoreCard
              variant="poster"
              label={isTvRow ? 'Browse TV' : 'Browse movies'}
              subtitle="Filter & genres"
              onClick={() => setFilter(isTvRow ? 'tv' : 'movies')}
            />
          </FeedRowFrame>
        ),
      });
    }
  }

  return entries;
}

export interface SeerrDiscoverState {
  readonly load: DiscoverLoadStep<SeerrHomeResult>;
  readonly configured: boolean;
  readonly rows: SeerrDiscoverRow[];
  readonly split: SeerrSplit;
}

export function useSeerrDiscover(): SeerrDiscoverState {
  const [configured, setConfigured] = useState<boolean>(false);
  const [rows, setRows] = useState<SeerrDiscoverRow[]>([]);

  const load = useMemo<DiscoverLoadStep<SeerrHomeResult>>(
    () => ({
      start: (options) => fetchSeerrHome(options?.fresh ? { fresh: true } : undefined),
      apply: (seerrRes) => {
        if (seerrRes.status === 'fulfilled') {
          setConfigured(seerrRes.value.configured);
          setRows(seerrRes.value.rows);
        } else {
          setConfigured(false);
          setRows([]);
        }
      },
    }),
    [],
  );

  const split = useMemo(() => splitSeerrRows(rows), [rows]);

  return { load, configured, rows, split };
}
