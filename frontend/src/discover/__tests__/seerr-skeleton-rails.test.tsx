import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SEERR_SKELETON_RAILS,
  readCachedSeerrRails,
  resolveSeerrSkeletonRails,
  seerrRailsCacheKey,
  writeCachedSeerrRails,
  type SeerrRailStorage,
  type SeerrSkeletonRail,
} from '../seerrSkeletonRails';
import { SeerrRequestsPanel } from '../../components/views/requests/SeerrRequestsPanel';

function makeMemoryStorage(): SeerrRailStorage & {
  readonly map: Map<string, string>;
  removeItem(key: string): void;
  clear(): void;
  key(index: number): string | null;
  readonly length: number;
} {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
    key: (index) => Array.from(map.keys())[index] ?? null,
  };
}

describe('resolveSeerrSkeletonRails', () => {
  it('prefers cached rails over known rows and defaults', () => {
    const cached: readonly SeerrSkeletonRail[] = [
      { key: 'movies', title: 'Popular movies' },
      { key: 'upcoming_movies', title: 'Upcoming movies' },
    ];
    const known: readonly SeerrSkeletonRail[] = [
      { key: 'trending-movie', title: 'Trending movies' },
    ];

    expect(
      resolveSeerrSkeletonRails({
        mediaType: 'movie',
        cachedRails: cached,
        knownRows: known,
      }),
    ).toEqual(cached);
  });

  it('falls back to known rows when cache is empty', () => {
    const known: readonly SeerrSkeletonRail[] = [
      { key: 'trending-tv', title: 'Trending TV' },
      { key: 'tv', title: 'Popular TV' },
    ];

    expect(
      resolveSeerrSkeletonRails({
        mediaType: 'tv',
        cachedRails: [],
        knownRows: known,
      }),
    ).toEqual(known);
  });

  it('falls back to media-type defaults when both cache and known rows are empty', () => {
    expect(
      resolveSeerrSkeletonRails({
        mediaType: 'movie',
        cachedRails: [],
        knownRows: [],
      }),
    ).toEqual(DEFAULT_SEERR_SKELETON_RAILS.movie);

    expect(
      resolveSeerrSkeletonRails({
        mediaType: 'tv',
        cachedRails: [],
      }),
    ).toEqual(DEFAULT_SEERR_SKELETON_RAILS.tv);
  });
});

describe('Seerr rails localStorage cache', () => {
  it('keys per user and media type and isolates entries', () => {
    expect(seerrRailsCacheKey(7, 'movie')).toBe('homelobby:seerr-rails:7:movie');
    expect(seerrRailsCacheKey(7, 'tv')).toBe('homelobby:seerr-rails:7:tv');
    expect(seerrRailsCacheKey(null, 'movie')).toBe('homelobby:seerr-rails:anon:movie');

    const storage = makeMemoryStorage();
    const movieRails: readonly SeerrSkeletonRail[] = [
      { key: 'trending-movie', title: 'Trending movies' },
      { key: 'movies', title: 'Popular movies' },
    ];
    const tvRails: readonly SeerrSkeletonRail[] = [
      { key: 'tv', title: 'Popular TV' },
    ];

    writeCachedSeerrRails(7, 'movie', movieRails, storage);
    writeCachedSeerrRails(7, 'tv', tvRails, storage);

    expect(readCachedSeerrRails(7, 'movie', storage)).toEqual(movieRails);
    expect(readCachedSeerrRails(7, 'tv', storage)).toEqual(tvRails);
    expect(readCachedSeerrRails(8, 'movie', storage)).toEqual([]);
  });

  it('deduplicates keys and ignores corrupt JSON safely', () => {
    const storage = makeMemoryStorage();
    storage.setItem(
      seerrRailsCacheKey(3, 'movie'),
      JSON.stringify([
        { key: 'movies', title: 'Popular movies' },
        { key: 'movies', title: 'Duplicate' },
        { key: 'upcoming_movies', title: '' },
        { bad: true },
      ]),
    );
    expect(readCachedSeerrRails(3, 'movie', storage)).toEqual([
      { key: 'movies', title: 'Popular movies' },
      { key: 'upcoming_movies', title: 'upcoming_movies' },
    ]);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    storage.setItem(seerrRailsCacheKey(4, 'tv'), '{not-json');
    expect(readCachedSeerrRails(4, 'tv', storage)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('SeerrRequestsPanel skeleton markup parity', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders a single rails container using FeedRowFrame and cached rail order on initial load', () => {
    const storage = makeMemoryStorage();
    writeCachedSeerrRails(
      11,
      'movie',
      [
        { key: 'movies', title: 'Popular movies' },
        { key: 'upcoming_movies', title: 'Upcoming movies' },
      ],
      storage,
    );
    vi.stubGlobal('window', { localStorage: storage });

    const html = renderToStaticMarkup(
      <SeerrRequestsPanel
        active={true}
        csrfToken="csrf-1"
        userId={11}
        mediaType="movie"
        hideToolbar
      />,
    );

    // Genre strip skeleton uses the exact h-8 height of the loaded strip.
    expect(html).toContain('aria-label="Loading genres"');
    expect(html).toContain('h-8');

    // Single rails container (never a duplicate sibling space-y-6 pb-2 container).
    expect(html.match(/class="space-y-6 pb-2"/g)).toHaveLength(1);

    // Uses cached rail order & titles rendered inside FeedRowFrame sections.
    expect(html).toContain('aria-label="Popular movies"');
    expect(html).toContain('aria-label="Upcoming movies"');
    expect(html).not.toContain('aria-label="Trending movies"');
    expect(html.indexOf('aria-label="Popular movies"')).toBeLessThan(
      html.indexOf('aria-label="Upcoming movies"'),
    );
  });
});
