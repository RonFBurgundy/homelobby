import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DiscoverLayoutRowPref } from '@homelobby/shared';
import {
  filteredRecentCacheKey,
  readCachedHasFilteredRecent,
  useRecentRequestsRow,
} from '../providers/recentRequests';
import {
  computeRowSlots,
  discoverRowsCacheKey,
  planEmptyRowCollapse,
  readCachedRowSlots,
  writeCachedRowSlots,
  type CachedRowSlot,
  type ProviderDeclaredSlot,
  type RowRect,
  type RowSlotStorage,
} from '../rowSlots';

const DECLARED: readonly ProviderDeclaredSlot[] = [
  { key: 'recently_requested', title: 'Recently requested', density: 'poster', providerId: 'recent' },
  { key: 'trending_movies', title: 'Trending movies', density: 'poster', providerId: 'seerr' },
  { key: 'popular_movies', title: 'Popular Movies', density: 'poster', providerId: 'seerr' },
  { key: 'browse_seerr-networks', title: 'Networks', density: 'wide', providerId: 'browse' },
  { key: 'books_trending', title: 'Trending books', density: 'poster', providerId: 'books' },
];

const PROVIDER_ORDER = ['recent', 'seerr', 'browse', 'music', 'books'] as const;

function makeMemoryStorage(): RowSlotStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('computeRowSlots', () => {
  it('uses provider-declared order on a cold visit with no saved layout or cache', () => {
    const slots = computeRowSlots({
      savedLayout: [],
      declaredSlots: DECLARED,
      cachedSlots: [],
      providerOrder: PROVIDER_ORDER,
    });

    expect(slots.map((s) => s.key)).toEqual([
      'recently_requested',
      'trending_movies',
      'popular_movies',
      'browse_seerr-networks',
      'books_trending',
    ]);
    expect(slots.find((s) => s.key === 'browse_seerr-networks')?.density).toBe('wide');
  });

  it('orders slots by savedLayout and drops hidden rows', () => {
    const savedLayout: readonly DiscoverLayoutRowPref[] = [
      { key: 'browse_seerr-networks', hidden: false },
      { key: 'recently_requested', hidden: true },
      { key: 'popular_movies', hidden: false },
    ];

    const slots = computeRowSlots({
      savedLayout,
      declaredSlots: DECLARED,
      cachedSlots: [],
      providerOrder: PROVIDER_ORDER,
    });

    expect(slots.map((s) => s.key)).toEqual([
      'browse_seerr-networks',
      'popular_movies',
      'trending_movies',
      'books_trending',
    ]);
  });

  it('uses cachedSlots on first paint before savedLayout arrives and omits uncached empty rows', () => {
    const cachedSlots: readonly CachedRowSlot[] = [
      { key: 'trending_movies', title: 'Trending movies', density: 'poster', providerId: 'seerr' },
      { key: 'music-for_you', title: 'For You', density: 'square', providerId: 'music' },
      { key: 'browse_seerr-networks', title: 'Networks', density: 'wide', providerId: 'browse' },
    ];

    const slots = computeRowSlots({
      savedLayout: [],
      declaredSlots: DECLARED,
      cachedSlots,
      enabledProviderIds: new Set(PROVIDER_ORDER),
      providerOrder: PROVIDER_ORDER,
    });

    expect(slots.map((s) => s.key)).toEqual([
      'trending_movies',
      'music-for_you',
      'browse_seerr-networks',
    ]);
    expect(slots[1]).toEqual({
      key: 'music-for_you',
      title: 'For You',
      density: 'square',
      providerId: 'music',
    });
  });

  it('drops cached slots belonging to disabled providers', () => {
    const cachedSlots: readonly CachedRowSlot[] = [
      { key: 'trending_movies', title: 'Trending movies', density: 'poster', providerId: 'seerr' },
      { key: 'music-for_you', title: 'For You', density: 'square', providerId: 'music' },
    ];

    const slots = computeRowSlots({
      savedLayout: [],
      declaredSlots: DECLARED,
      cachedSlots,
      enabledProviderIds: new Set(['seerr']),
      providerOrder: ['seerr'],
    });

    expect(slots.map((s) => s.key)).toEqual(['trending_movies']);
  });

  it('interleaves dynamic resolved rows at their owning provider position on a cold load', () => {
    const slots = computeRowSlots({
      savedLayout: [],
      declaredSlots: DECLARED,
      cachedSlots: [],
      resolvedRows: [
        { key: 'music-hidden_gems', title: 'Hidden gems', density: 'square', providerId: 'music' },
        { key: 'seerr_genre_action', title: 'Action', density: 'poster', providerId: 'seerr' },
      ],
      providerOrder: PROVIDER_ORDER,
    });

    expect(slots.map((s) => s.key)).toEqual([
      'recently_requested',
      'trending_movies',
      'popular_movies',
      'seerr_genre_action',
      'browse_seerr-networks',
      'music-hidden_gems',
      'books_trending',
    ]);
  });

  it('updates slot title from live resolved rows (e.g. dynamic recommendations title)', () => {
    const slots = computeRowSlots({
      savedLayout: [],
      declaredSlots: [
        { key: 'recommendations_for_you', title: 'Recommended for you', density: 'poster', providerId: 'recommendations' },
      ],
      cachedSlots: [],
      resolvedRows: [
        { key: 'recommendations_for_you', title: 'Because you watched Dune', providerId: 'recommendations' },
      ],
    });

    expect(slots).toEqual([
      {
        key: 'recommendations_for_you',
        title: 'Because you watched Dune',
        density: 'poster',
        providerId: 'recommendations',
      },
    ]);
  });

  it('excludes likelyPresent: false slots on a cold load with no cache, preserving likelyPresent slots in order', () => {
    const mixedDeclared: readonly ProviderDeclaredSlot[] = [
      { key: 'recently_requested', title: 'Recently requested', density: 'poster', providerId: 'recent', likelyPresent: true },
      { key: 'seerr_watchlist', title: 'Your watchlist', density: 'poster', providerId: 'watchlist', likelyPresent: false },
      { key: 'recommendations_for_you', title: 'Recommended for you', density: 'poster', providerId: 'recommendations', likelyPresent: false },
      { key: 'trending_movies', title: 'Trending movies', density: 'poster', providerId: 'seerr', likelyPresent: true },
      { key: 'popular_movies', title: 'Popular Movies', density: 'poster', providerId: 'seerr', likelyPresent: true },
    ];
    const order = ['recent', 'watchlist', 'recommendations', 'seerr'] as const;

    const coldSlots = computeRowSlots({
      savedLayout: [],
      declaredSlots: mixedDeclared,
      cachedSlots: [],
      providerOrder: order,
    });

    expect(coldSlots.map((s) => s.key)).toEqual([
      'recently_requested',
      'trending_movies',
      'popular_movies',
    ]);

    // When an optional per-user row actually resolves with items, it inserts in provider order.
    const withResolvedOptional = computeRowSlots({
      savedLayout: [],
      declaredSlots: mixedDeclared,
      cachedSlots: [],
      resolvedRows: [
        { key: 'seerr_watchlist', title: 'Your watchlist', providerId: 'watchlist' },
      ],
      providerOrder: order,
    });

    expect(withResolvedOptional.map((s) => s.key)).toEqual([
      'recently_requested',
      'seerr_watchlist',
      'trending_movies',
      'popular_movies',
    ]);
  });

  it('keeps warm-load cachedSlots behaviour unchanged even for likelyPresent: false rows', () => {
    const mixedDeclared: readonly ProviderDeclaredSlot[] = [
      { key: 'recently_requested', title: 'Recently requested', density: 'poster', providerId: 'recent', likelyPresent: true },
      { key: 'seerr_watchlist', title: 'Your watchlist', density: 'poster', providerId: 'watchlist', likelyPresent: false },
      { key: 'trending_movies', title: 'Trending movies', density: 'poster', providerId: 'seerr', likelyPresent: true },
    ];
    const cachedSlots: readonly CachedRowSlot[] = [
      { key: 'seerr_watchlist', title: 'Your watchlist', density: 'poster', providerId: 'watchlist' },
      { key: 'trending_movies', title: 'Trending movies', density: 'poster', providerId: 'seerr' },
    ];

    const slots = computeRowSlots({
      savedLayout: [],
      declaredSlots: mixedDeclared,
      cachedSlots,
      enabledProviderIds: new Set(['recent', 'watchlist', 'seerr']),
      providerOrder: ['recent', 'watchlist', 'seerr'],
    });

    expect(slots.map((s) => s.key)).toEqual(['seerr_watchlist', 'trending_movies']);
  });
});

describe('localStorage row slot cache', () => {
  it('uses per-user cache key homelobby:discover-rows:<userId>', () => {
    expect(discoverRowsCacheKey(42)).toBe('homelobby:discover-rows:42');
    expect(discoverRowsCacheKey(null)).toBe('homelobby:discover-rows:anon');
  });

  it('round-trips cached slots per user without leaking between users', () => {
    const storage = makeMemoryStorage();
    const user1Slots: readonly CachedRowSlot[] = [
      { key: 'trending_movies', title: 'Trending movies', density: 'poster', providerId: 'seerr' },
      { key: 'browse_seerr-networks', title: 'Networks', density: 'wide', providerId: 'browse' },
    ];
    writeCachedRowSlots(1, user1Slots, storage);

    expect(readCachedRowSlots(1, storage)).toEqual(user1Slots);
    expect(readCachedRowSlots(2, storage)).toEqual([]);
  });

  it('handles legacy string-key arrays and ignores corrupt JSON safely', () => {
    const storage = makeMemoryStorage();
    storage.setItem(discoverRowsCacheKey(7), JSON.stringify(['trending_movies', 'popular_movies']));
    expect(readCachedRowSlots(7, storage)).toEqual([
      { key: 'trending_movies', title: 'trending_movies', density: 'poster', providerId: null },
      { key: 'popular_movies', title: 'popular_movies', density: 'poster', providerId: null },
    ]);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    storage.setItem(discoverRowsCacheKey(8), '{not-valid-json');
    expect(readCachedRowSlots(8, storage)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('planEmptyRowCollapse', () => {
  const viewport: RowRect = { top: 100, bottom: 700 };

  it('collapses directly when the empty row is strictly below the viewport', () => {
    const rects = new Map<string, RowRect>([
      ['row-1', { top: 120, bottom: 420 }],
      ['row-2', { top: 750, bottom: 1050 }],
    ]);

    expect(planEmptyRowCollapse('row-2', ['row-1', 'row-2'], rects, viewport)).toEqual({
      mode: 'direct',
    });
  });

  it('anchors on the first visible remaining row when an in-viewport or above-viewport row collapses', () => {
    const rects = new Map<string, RowRect>([
      ['row-0', { top: -200, bottom: 50 }],
      ['row-1', { top: 80, bottom: 380 }],
      ['row-2', { top: 400, bottom: 700 }],
    ]);

    expect(planEmptyRowCollapse('row-0', ['row-0', 'row-1', 'row-2'], rects, viewport)).toEqual({
      mode: 'anchored',
      anchorKey: 'row-1',
    });

    expect(
      planEmptyRowCollapse(
        'row-1',
        ['row-0', 'row-1', 'row-2'],
        rects,
        viewport,
        new Set(['row-0', 'row-1']),
      ),
    ).toEqual({
      mode: 'anchored',
      anchorKey: 'row-2',
    });
  });
});

describe('readCachedHasFilteredRecent (tri-state)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns null when missing, true for "1", false for "0", and null for unrecognized values', () => {
    const storage = makeMemoryStorage();
    const key = filteredRecentCacheKey(5, 'media', 'movie');

    expect(readCachedHasFilteredRecent(5, 'media', 'movie', storage)).toBeNull();

    storage.setItem(key, '1');
    expect(readCachedHasFilteredRecent(5, 'media', 'movie', storage)).toBe(true);

    storage.setItem(key, '0');
    expect(readCachedHasFilteredRecent(5, 'media', 'movie', storage)).toBe(false);

    storage.setItem(key, 'unexpected');
    expect(readCachedHasFilteredRecent(5, 'media', 'movie', storage)).toBeNull();

    expect(readCachedHasFilteredRecent(5, undefined, 'movie', storage)).toBeNull();
    expect(readCachedHasFilteredRecent(5, 'media', 'movie', null)).toBeNull();
  });

  it('returns null when storage.getItem throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const throwingStorage: RowSlotStorage = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => undefined,
    };

    expect(readCachedHasFilteredRecent(1, 'media', 'tv', throwingStorage)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('reserves the filtered recent row on unknown cache and skips only when cached "0"', () => {
    const storage = makeMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });

    const Probe = (): JSX.Element => {
      const state = useRecentRequestsRow({
        active: true,
        userId: 9,
        filterScope: { domain: 'media', mediaType: 'movie' },
        reloadTick: 0,
        savedLayout: [],
        onNavigate: () => undefined,
        openRecentRequest: () => undefined,
      });
      return createElement('div', { 'data-show': String(state.showFilteredRecentRow) });
    };

    // Missing cache (null) -> reserves skeleton row on first visit
    expect(renderToStaticMarkup(createElement(Probe))).toContain('data-show="true"');

    // Cached '1' -> reserves skeleton row
    storage.setItem(filteredRecentCacheKey(9, 'media', 'movie'), '1');
    expect(renderToStaticMarkup(createElement(Probe))).toContain('data-show="true"');

    // Cached '0' -> does not reserve skeleton row
    storage.setItem(filteredRecentCacheKey(9, 'media', 'movie'), '0');
    expect(renderToStaticMarkup(createElement(Probe))).toContain('data-show="false"');
  });
});
