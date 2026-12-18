/** A Discover filter id. Built-ins are listed below; registered providers may add more. */
export type DiscoverFilter = string;

export const DISCOVER_FILTER_ALL = 'all';
export const DISCOVER_FILTER_MOVIES = 'movies';
export const DISCOVER_FILTER_TV = 'tv';
export const DISCOVER_FILTER_MUSIC = 'music';
export const DISCOVER_FILTER_BOOKS = 'books';
export const DISCOVER_FILTER_AUDIOBOOKS = 'audiobooks';

export const BUILTIN_DISCOVER_FILTERS: ReadonlyArray<DiscoverFilter> = [
  DISCOVER_FILTER_ALL,
  DISCOVER_FILTER_MOVIES,
  DISCOVER_FILTER_TV,
  DISCOVER_FILTER_MUSIC,
  DISCOVER_FILTER_BOOKS,
  DISCOVER_FILTER_AUDIOBOOKS,
];
