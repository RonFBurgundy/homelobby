import { useMemo, useState } from 'react';
import type { ComicSeries } from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { SeeMoreCard } from '../../components/media';
import { ComicSeriesCard } from '../../components/views/comics/ComicParts';
import { fetchRecentComics } from '../../services/comicsApi';
import {
  activeGenre,
  collectGenres,
  matchesGenre,
  useFeedFilters,
  type FeedFilterOption,
  type FeedFilters,
} from '../feedFilters';
import type { DiscoverLoadStep, UnifiedRowEntry, UnifiedRowsActions } from './types';

type RecentComicsResult = Awaited<ReturnType<typeof fetchRecentComics>>;

export const RECENT_COMICS_ROW_KEY = 'comics_recent';
const RECENT_COMICS_LIMIT = 20;

export function buildComicsRows(
  comicsConfigured: boolean,
  recentComics: readonly ComicSeries[],
  actions: Pick<UnifiedRowsActions, 'openComic' | 'onNavigate'>,
): UnifiedRowEntry[] {
  const { openComic, onNavigate } = actions;
  if (!comicsConfigured || recentComics.length === 0) {
    return [];
  }

  return [
    {
      key: RECENT_COMICS_ROW_KEY,
      title: 'Recently added comics',
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key={RECENT_COMICS_ROW_KEY}
          rowKey={RECENT_COMICS_ROW_KEY}
          title="Recently added comics"
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="poster"
          fullWidth
        >
          {recentComics.map((series) => (
            <ComicSeriesCard
              key={`${series.sourceId}:${series.id}`}
              series={series}
              onOpen={openComic}
            />
          ))}
          <SeeMoreCard
            variant="poster"
            label="Browse comics"
            subtitle="All series"
            onClick={() => onNavigate('comics')}
          />
        </FeedRowFrame>
      ),
    },
  ];
}

export interface ComicsDiscoverState {
  readonly load: DiscoverLoadStep<RecentComicsResult>;
  readonly configured: boolean;
  readonly recentComics: ComicSeries[];
  readonly filters: FeedFilters;
}

/** The Comics tab's series under its genre filter. */
export function filterComicsFeed(state: ComicsDiscoverState): {
  readonly options: FeedFilterOption[];
  readonly genre: string | null;
  readonly comics: ComicSeries[];
} {
  const options = collectGenres(state.recentComics, (series) => series.genres);
  const genre = activeGenre(state.filters.genre, options);
  return {
    options,
    genre,
    comics: state.recentComics.filter((series) => matchesGenre(series.genres, genre)),
  };
}

export function useComicsDiscover(): ComicsDiscoverState {
  const [configured, setConfigured] = useState<boolean>(false);
  const [recentComics, setRecentComics] = useState<ComicSeries[]>([]);

  const load = useMemo<DiscoverLoadStep<RecentComicsResult>>(
    () => ({
      start: () => fetchRecentComics(RECENT_COMICS_LIMIT),
      apply: (res) => {
        if (res.status === 'fulfilled') {
          setConfigured(res.value.configured);
          setRecentComics(res.value.items);
        } else {
          setConfigured(false);
          setRecentComics([]);
        }
      },
    }),
    [],
  );

  const filters = useFeedFilters();

  return { load, configured, recentComics, filters };
}
