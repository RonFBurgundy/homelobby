import type { SeerrDiscoverRow } from '@homelobby/shared';

export interface SeerrSplit {
  trendingMovies: SeerrDiscoverRow | null;
  popularMovies: SeerrDiscoverRow | null;
  trendingTv: SeerrDiscoverRow | null;
  popularTv: SeerrDiscoverRow | null;
  extras: SeerrDiscoverRow[];
}

export function splitSeerrRows(rows: readonly SeerrDiscoverRow[]): SeerrSplit {
  const trendingRow = rows.find((r) => r.key === 'trending');
  const trendingMovieItems = trendingRow
    ? trendingRow.items.filter((item) => item.mediaType === 'movie')
    : [];
  const trendingTvItems = trendingRow
    ? trendingRow.items.filter((item) => item.mediaType === 'tv')
    : [];

  const trendingMovies: SeerrDiscoverRow | null =
    trendingMovieItems.length > 0
      ? {
          key: 'trending_movies',
          feed: 'movies',
          title: 'Trending movies',
          items: trendingMovieItems,
        }
      : null;

  const trendingTv: SeerrDiscoverRow | null =
    trendingTvItems.length > 0
      ? {
          key: 'trending_tv',
          feed: 'tv',
          title: 'Trending TV',
          items: trendingTvItems,
        }
      : null;

  const explicitPopularMovies =
    rows.find((r) => r.key === 'movies' && r.items.length > 0) ??
    rows.find(
      (r) =>
        r.key !== 'trending' &&
        r.items.length > 0 &&
        (r.feed === 'movies' || r.key.toLowerCase().includes('movie')),
    ) ??
    null;

  const explicitPopularTv =
    rows.find((r) => r.key === 'tv' && r.items.length > 0) ??
    rows.find(
      (r) =>
        r.key !== 'trending' &&
        r.items.length > 0 &&
        (r.feed === 'tv' || r.key.toLowerCase().includes('tv')),
    ) ??
    null;

  const knownKeys = new Set(['trending', 'movies', 'tv', 'upcoming_movies', 'upcoming_tv']);
  const extras = rows.filter(
    (r) =>
      r.items.length > 0 &&
      !knownKeys.has(r.key) &&
      r !== explicitPopularMovies &&
      r !== explicitPopularTv,
  );

  return {
    trendingMovies,
    popularMovies: explicitPopularMovies,
    trendingTv,
    popularTv: explicitPopularTv,
    extras,
  };
}
