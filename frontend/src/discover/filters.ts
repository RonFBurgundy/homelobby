import { Sparkles } from 'lucide-react';

/** A Discover filter id. Built-ins are listed below; registered providers may add more. */
export type DiscoverFilter = string;

export const DISCOVER_FILTER_ALL = 'all';
/** Glyph for the "All" key; registered filters bring their own. */
export const DISCOVER_ALL_ICON = Sparkles;
export const DISCOVER_FILTER_MOVIES = 'movies';
export const DISCOVER_FILTER_TV = 'tv';
export const DISCOVER_FILTER_MUSIC = 'music';
export const DISCOVER_FILTER_BOOKS = 'books';
export const DISCOVER_FILTER_AUDIOBOOKS = 'audiobooks';
export const DISCOVER_FILTER_COMICS = 'comics';
export const DISCOVER_FILTER_PODCASTS = 'podcasts';

export const BUILTIN_DISCOVER_FILTERS: ReadonlyArray<DiscoverFilter> = [
  DISCOVER_FILTER_ALL,
  DISCOVER_FILTER_MOVIES,
  DISCOVER_FILTER_TV,
  DISCOVER_FILTER_MUSIC,
  DISCOVER_FILTER_BOOKS,
  DISCOVER_FILTER_AUDIOBOOKS,
  DISCOVER_FILTER_COMICS,
  DISCOVER_FILTER_PODCASTS,
];
