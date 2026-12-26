import { describe, expect, it, vi } from 'vitest';
import {
  anySourceHasMore,
  MAX_FOCUS_EXTRA_PAGES,
  mergePage,
  mergeRefresh,
  mergeUniqueById,
  nextFocusSearchAction,
  refreshPageCount,
  sourcesToAdvance,
  visibleHorizon,
  type SourceCursor,
} from '../views/requests/requestPaging';
import { fetchBookRequests, fetchMusicRequests, fetchSeerrRequests } from '../../services';

function cursor(oldestTime: number | null, hasMore: boolean, loaded = 20): SourceCursor {
  return { loaded, hasMore, oldestTime };
}

describe('visibleHorizon', () => {
  it('is -Infinity when no source has more', () => {
    expect(
      visibleHorizon({ media: cursor(100, false), music: cursor(50, false), books: cursor(10, false) }),
    ).toBe(Number.NEGATIVE_INFINITY);
  });

  it('hides items older than the newest oldestTime of a source with more', () => {
    const cursors = {
      media: cursor(100, true),
      music: cursor(20, false),
      books: cursor(60, false),
    };
    const horizon = visibleHorizon(cursors);
    expect(horizon).toBe(100);
    const times = [150, 100, 60, 20];
    expect(times.filter((t) => t >= horizon)).toEqual([150, 100]);
  });

  it('uses the max across multiple sources with more', () => {
    expect(visibleHorizon({ media: cursor(100, true), music: cursor(40, true) })).toBe(100);
  });

  it('ignores null oldestTime when computing the horizon', () => {
    expect(visibleHorizon({ media: cursor(null, true, 0), music: cursor(40, true) })).toBe(40);
    expect(visibleHorizon({ media: cursor(null, true, 0) })).toBe(Number.NEGATIVE_INFINITY);
  });

  it('handles scoped (partial) cursors', () => {
    expect(visibleHorizon({ music: cursor(40, true) })).toBe(40);
    expect(visibleHorizon({})).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('sourcesToAdvance', () => {
  it('is empty when nothing has more', () => {
    expect(sourcesToAdvance({ media: cursor(1, false), music: cursor(2, false) })).toEqual([]);
  });

  it('advances only the source with the newest oldestTime', () => {
    expect(
      sourcesToAdvance({ media: cursor(100, true), music: cursor(40, true), books: cursor(5, false) }),
    ).toEqual(['media']);
  });

  it('advances every source tied at the horizon', () => {
    expect(sourcesToAdvance({ media: cursor(100, true), music: cursor(100, true) })).toEqual([
      'media',
      'music',
    ]);
  });

  it('always advances a source with more and nothing loaded', () => {
    expect(sourcesToAdvance({ media: cursor(null, true, 0), music: cursor(40, true) })).toEqual([
      'media',
      'music',
    ]);
  });
});

describe('paging utilities', () => {
  it('anySourceHasMore reflects cursors', () => {
    expect(anySourceHasMore({ media: cursor(1, false) })).toBe(false);
    expect(anySourceHasMore({ media: cursor(1, false), books: cursor(1, true) })).toBe(true);
  });

  it('mergeUniqueById keeps existing rows and appends only new ids', () => {
    const merged = mergeUniqueById([{ id: 1, v: 'a' }, { id: 2, v: 'b' }], [{ id: 2, v: 'x' }, { id: 3, v: 'c' }]);
    expect(merged).toEqual([
      { id: 1, v: 'a' },
      { id: 2, v: 'b' },
      { id: 3, v: 'c' },
    ]);
  });

  it('refreshPageCount caps the refresh depth at 100 items', () => {
    expect(refreshPageCount(0)).toBe(1);
    expect(refreshPageCount(3)).toBe(3);
    expect(refreshPageCount(9)).toBe(5);
  });
});

describe('mergePage', () => {
  it('appends new rows and keeps hasMore', () => {
    const res = mergePage([{ id: 1 }], [{ id: 2 }], true);
    expect(res.items).toEqual([{ id: 1 }, { id: 2 }]);
    expect(res.hasMore).toBe(true);
  });

  it('ends paging when a page adds no new rows', () => {
    expect(mergePage([{ id: 1 }], [{ id: 1 }], true)).toEqual({ items: [{ id: 1 }], hasMore: false });
    expect(mergePage([{ id: 1 }], [], true).hasMore).toBe(false);
  });

  it('keeps hasMore false when upstream says so', () => {
    expect(mergePage([{ id: 1 }], [{ id: 2 }], false).hasMore).toBe(false);
  });
});

describe('mergeRefresh', () => {
  it('replaces refreshed rows, prepends new ones and keeps older loaded rows', () => {
    const existing = [
      { id: 3, s: 'old' },
      { id: 2, s: 'old' },
      { id: 1, s: 'old' },
    ];
    const refreshed = [
      { id: 4, s: 'new' },
      { id: 3, s: 'updated' },
    ];
    expect(mergeRefresh(existing, refreshed)).toEqual([
      { id: 4, s: 'new' },
      { id: 3, s: 'updated' },
      { id: 2, s: 'old' },
      { id: 1, s: 'old' },
    ]);
  });

  it('never shrinks the list', () => {
    const existing = Array.from({ length: 120 }, (_, i) => ({ id: i }));
    expect(mergeRefresh(existing, existing.slice(0, 100))).toHaveLength(120);
  });
});

describe('paged request service URLs', () => {
  function okFetch(body: unknown): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
  }

  it('fetchMusicRequests builds page and pageSize query', async () => {
    const mockFetch = okFetch({ configured: true, scope: 'mine', requests: [] });
    await fetchMusicRequests({ page: 2, pageSize: 20 }, mockFetch);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/requests/music/requests?page=2&pageSize=20');
  });

  it('fetchBookRequests builds limit and offset query', async () => {
    const mockFetch = okFetch({ requests: [], shelfmarkUrl: null });
    await fetchBookRequests({ limit: 20, offset: 20 }, mockFetch);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/requests/books?limit=20&offset=20');
  });

  it('omits the query string when no params are given', async () => {
    const mockFetch = okFetch({ requests: [], shelfmarkUrl: null });
    await fetchBookRequests({}, mockFetch);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/requests/books');
  });

  it('passes scope=all across Seerr, Music, and Books request fetchers', async () => {
    const seerrFetch = okFetch({
      configured: true,
      scope: 'all',
      totalResults: 0,
      requests: [],
    });
    await fetchSeerrRequests({ take: 20, skip: 0, scope: 'all' }, seerrFetch);
    expect(seerrFetch.mock.calls[0]?.[0]).toBe('/api/requests/media/requests?take=20&scope=all');

    const musicFetch = okFetch({ configured: true, scope: 'all', requests: [] });
    await fetchMusicRequests({ page: 1, pageSize: 20, scope: 'all' }, musicFetch);
    expect(musicFetch.mock.calls[0]?.[0]).toBe(
      '/api/requests/music/requests?page=1&pageSize=20&scope=all',
    );

    const bookFetch = okFetch({ scope: 'all', requests: [], shelfmarkUrl: null });
    await fetchBookRequests({ limit: 20, offset: 0, scope: 'all' }, bookFetch);
    expect(bookFetch.mock.calls[0]?.[0]).toBe('/api/requests/books?limit=20&offset=0&scope=all');
  });
});

describe('nextFocusSearchAction (multi-page jump/highlight)', () => {
  const base = {
    found: false,
    loading: false,
    loadingMore: false,
    loadGeneration: 1,
    minGeneration: 1,
    advanceable: true,
    loadMoreError: null,
    pagesLoaded: 0,
  };

  it('highlights immediately when the target row is rendered', () => {
    expect(nextFocusSearchAction({ ...base, found: true })).toBe('highlight');
  });

  it('waits while loading, loadingMore, or before the initial scope load settles', () => {
    expect(nextFocusSearchAction({ ...base, loading: true })).toBe('wait');
    expect(nextFocusSearchAction({ ...base, loadingMore: true })).toBe('wait');
    expect(nextFocusSearchAction({ ...base, loadGeneration: 0, minGeneration: 1 })).toBe('wait');
  });

  it('loads further pages up to MAX_FOCUS_EXTRA_PAGES when advanceable', () => {
    expect(nextFocusSearchAction(base)).toBe('load-more');
    expect(nextFocusSearchAction({ ...base, pagesLoaded: MAX_FOCUS_EXTRA_PAGES - 1 })).toBe(
      'load-more',
    );
  });

  it('returns not-found when capped, exhausted, or errored', () => {
    expect(nextFocusSearchAction({ ...base, pagesLoaded: MAX_FOCUS_EXTRA_PAGES })).toBe('not-found');
    expect(nextFocusSearchAction({ ...base, advanceable: false })).toBe('not-found');
    expect(nextFocusSearchAction({ ...base, loadMoreError: 'Network error' })).toBe('not-found');
  });
});
