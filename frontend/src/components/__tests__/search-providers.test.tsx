import { createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  countDomainItems,
  createDefaultSearchRegistry,
  createSearchRegistry,
  createSearchSession,
  executeSearch,
  listSearchDomains,
  type SearchGroup,
  type SearchProvider,
  type SearchProviderDeps,
} from '../../search';
import { FEATURE_IDS } from '@homelobby/shared';
import { DiscoverSearchResults } from '../views/DiscoverSearchResults';
import { ALL_FEATURES } from './all-features';
import { buildSearchState } from './search-test-utils';

function provider(
  id: string,
  order: number,
  search: SearchProvider['search'],
  domain = 'media',
): SearchProvider {
  return { id, label: id, domain, order, search };
}

function group(providerId: string, id: string, items: readonly unknown[], title = id): SearchGroup {
  return { id, title, providerId, items, render: () => <span>{`rendered-${id}`}</span> };
}

const live = new AbortController().signal;

describe('search registry', () => {
  it('rejects non-slug ids and duplicates', () => {
    const registry = createSearchRegistry();
    expect(() => registry.register(provider('Bad_Id', 1, async () => []))).toThrow(/slug/);
    registry.register(provider('ok-id', 1, async () => []));
    expect(() => registry.register(provider('ok-id', 2, async () => []))).toThrow(/already/);
  });

  it('lists enabled providers by order', () => {
    const registry = createSearchRegistry();
    registry.register(provider('late', 20, async () => []));
    registry.register({ ...provider('off', 5, async () => []), isEnabled: () => false });
    registry.register(provider('early', 10, async () => []));
    expect(registry.list(ALL_FEATURES).map((p) => p.id)).toEqual(['early', 'late']);
  });

  it('builds domain chips from providers with a label fallback', () => {
    const registry = createDefaultSearchRegistry();
    expect(listSearchDomains(registry.list(ALL_FEATURES)).map((c) => c.label)).toEqual([
      'People',
      'Movies & TV',
      'Music',
      'Books',
      'Audiobooks',
      'Comics',
      'Podcasts',
    ]);
    const custom = [{ ...provider('fakeflix', 1, async () => [], 'streaming'), label: 'Fakeflix' }];
    expect(listSearchDomains(custom)).toEqual([{ id: 'streaming', label: 'Fakeflix' }]);
  });
});

describe('executeSearch', () => {
  it('returns groups in provider order regardless of completion order', async () => {
    const registry = createSearchRegistry();
    registry.register(
      provider('slow', 1, () => new Promise((r) => setTimeout(() => r([group('slow', 'slow', [1])]), 20))),
    );
    registry.register(provider('fast', 2, async () => [group('fast', 'fast', [1])]));
    const outcome = await executeSearch('query', live, registry, ALL_FEATURES);
    expect(outcome.groups.map((g) => g.id)).toEqual(['slow', 'fast']);
  });

  it('skips a failing provider without hiding the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const registry = createSearchRegistry();
    registry.register(provider('bad', 1, async () => Promise.reject(new Error('boom'))));
    registry.register(provider('good', 2, async () => [group('good', 'good', [1, 2])]));
    const outcome = await executeSearch('query', live, registry, ALL_FEATURES);
    expect(outcome.error).toBeNull();
    expect(outcome.groups.map((g) => g.id)).toEqual(['good']);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('reports an error only when every provider failed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const registry = createSearchRegistry();
    registry.register(provider('a', 1, async () => Promise.reject(new Error('a down'))));
    registry.register(provider('b', 2, async () => Promise.reject(new Error('b down'))));
    const outcome = await executeSearch('query', live, registry, ALL_FEATURES);
    expect(outcome.error).toBe('a down');
    expect(outcome.groups).toEqual([]);
    warn.mockRestore();
  });

  it('skips providers for queries under 2 characters', async () => {
    const search = vi.fn(async () => [] as SearchGroup[]);
    const registry = createSearchRegistry();
    registry.register(provider('a', 1, search));
    await executeSearch(' a ', live, registry, ALL_FEATURES);
    expect(search).not.toHaveBeenCalled();
  });
});

describe('createSearchSession', () => {
  it('aborts the previous query when a new one starts', async () => {
    const signals: AbortSignal[] = [];
    const registry = createSearchRegistry();
    registry.register(
      provider('a', 1, (_q, signal) => {
        signals.push(signal);
        return new Promise((r) => setTimeout(() => r([group('a', 'a', [1])]), 10));
      }),
    );
    const session = createSearchSession(registry, ALL_FEATURES);
    const first = session.run('first');
    const second = session.run('second');
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second).resolves.toMatchObject({ error: null });
  });
});

describe('extension without core edits (fakeflix)', () => {
  it('shows a newly registered provider under all and its own domain chip', async () => {
    const registry = createDefaultSearchRegistry({
      searchPeopleFn: vi.fn().mockResolvedValue({ people: [], sources: [] }),
      fetchMediaDiscoverFn: vi.fn().mockResolvedValue({ configured: false }),
      searchMusicUnifiedFn: vi.fn().mockResolvedValue({ configured: false }),
      fetchMusicLibraryAlbumsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
      fetchMusicLibraryArtistsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
      fetchBooksFn: vi.fn().mockResolvedValue({ configured: false }),
      fetchAudiobooksFn: vi.fn().mockResolvedValue({ configured: false }),
      searchRequestableBooksFn: vi.fn().mockResolvedValue({ results: [] }),
      fetchComicsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false, libraries: [] }),
      fetchPodcastsFn: vi.fn().mockResolvedValue({ configured: false, items: [], hasMore: false }),
    });
    registry.register({
      id: 'fakeflix',
      label: 'Fakeflix',
      domain: 'streaming',
      order: 60,
      async search() {
        return [group('fakeflix', 'fakeflix-titles', ['Dune on Fakeflix'], 'On Fakeflix')];
      },
    });

    const state = await buildSearchState(registry);
    expect(state.totalCount).toBe(1);
    expect(countDomainItems(state.groups, state.providers, 'streaming')).toBe(1);
    expect(countDomainItems(state.groups, state.providers, 'media')).toBe(0);

    const props = {
      query: 'dune',
      search: state,
      onChangeDomainFilter: vi.fn(),
      onClearSearch: vi.fn(),
      scrollContainerRef: createRef<HTMLDivElement>(),
      onOpenSeerrDetail: vi.fn(),
      onOpenMusicDetail: vi.fn(),
      onRequestMusicItem: vi.fn().mockResolvedValue(undefined),
      musicRequestingId: null,
      onOpenLibraryBook: vi.fn(),
      onOpenAudiobook: vi.fn(),
      onRequestBook: vi.fn().mockResolvedValue(undefined),
      requestingBookId: null,
      requestedBookIds: new Set<string>(),
      bookRequestError: null,
      canRequest: true,
    };
    const all = renderToStaticMarkup(<DiscoverSearchResults {...props} domainFilter="all" />);
    expect(all).toContain('rendered-fakeflix-titles');
    expect(all).toContain('Fakeflix (1)');

    const own = renderToStaticMarkup(<DiscoverSearchResults {...props} domainFilter="streaming" />);
    expect(own).toContain('rendered-fakeflix-titles');

    const other = renderToStaticMarkup(<DiscoverSearchResults {...props} domainFilter="music" />);
    expect(other).not.toContain('rendered-fakeflix-titles');
  });
});

describe('feature-gated search providers', () => {
  const features = (...ids: string[]): ReadonlySet<string> => new Set(ids);
  const listed = (available: ReadonlySet<string>): string[] =>
    createDefaultSearchRegistry()
      .list(available)
      .map((p) => p.id);

  it.each([
    ['no features (Plex only)', features(), []],
    ['movies_tv', features(FEATURE_IDS.moviesTv), ['people', 'seerr-media']],
    ['music', features(FEATURE_IDS.music), ['people', 'trackseerr-music']],
    ['music_library', features(FEATURE_IDS.musicLibrary), ['people', 'music-library']],
    ['books', features(FEATURE_IDS.books), ['people', 'calibre-web-books', 'book-requests']],
    ['audiobooks', features(FEATURE_IDS.audiobooks), ['people', 'audiobookshelf', 'book-requests']],
    ['comics', features(FEATURE_IDS.comics), ['library-comics']],
    ['podcasts', features(FEATURE_IDS.podcasts), ['library-podcasts']],
    ['stats only', features(FEATURE_IDS.stats), []],
  ])('lists the right providers with %s', (_name, available, expected) => {
    expect(listed(available)).toEqual(expected);
  });

  it('lists everything when every feature is available', () => {
    expect(listed(ALL_FEATURES)).toEqual([
      'people',
      'seerr-media',
      'trackseerr-music',
      'music-library',
      'calibre-web-books',
      'audiobookshelf',
      'book-requests',
      'library-comics',
      'library-podcasts',
    ]);
  });

  it('never calls the search of an unavailable provider', async () => {
    const fns = {
      searchPeopleFn: vi.fn(),
      fetchMediaDiscoverFn: vi.fn(),
      searchMusicUnifiedFn: vi.fn(),
      fetchMusicLibraryAlbumsFn: vi.fn(),
      fetchMusicLibraryArtistsFn: vi.fn(),
      fetchBooksFn: vi.fn(),
      fetchAudiobooksFn: vi.fn(),
      searchRequestableBooksFn: vi.fn(),
      fetchComicsFn: vi.fn(),
      fetchPodcastsFn: vi.fn(),
    };
    const outcome = await executeSearch(
      'dune',
      live,
      createDefaultSearchRegistry(fns as unknown as SearchProviderDeps),
      new Set<string>(),
    );
    expect(outcome).toEqual({ groups: [], error: null });
    for (const fn of Object.values(fns)) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it('shows a fake provider requiring "comics" only when comics is available', async () => {
    const search = vi.fn(async () => [group('comics', 'comics', [1])]);
    const registry = createSearchRegistry();
    registry.register({ ...provider('comics', 1, search, 'comics'), requiresAnyFeature: ['comics'] });
    registry.register(provider('always', 2, async () => []));
    expect(registry.list(new Set<string>()).map((p) => p.id)).toEqual(['always']);
    expect(registry.list(new Set(['comics'])).map((p) => p.id)).toEqual(['comics', 'always']);
    await executeSearch('query', live, registry, new Set<string>());
    expect(search).not.toHaveBeenCalled();
    const outcome = await executeSearch('query', live, registry, new Set(['comics']));
    expect(outcome.groups.map((g) => g.id)).toEqual(['comics']);
    expect(listSearchDomains(registry.list(new Set(['comics']))).map((c) => c.id)).toEqual([
      'comics',
      'media',
    ]);
  });

  it('keeps isEnabled working alongside the feature requirement', () => {
    const registry = createSearchRegistry();
    registry.register({
      ...provider('off', 1, async () => [], 'comics'),
      requiresAnyFeature: ['comics'],
      isEnabled: () => false,
    });
    expect(registry.list(new Set(['comics']))).toEqual([]);
  });
});
