import { Newspaper as FakeIcon } from 'lucide-react';
import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DiscoverWithTypeKeys } from '../../test/discoverKeys';
import { FEATURE_IDS } from '@homelobby/shared';
import {
  createDefaultDiscoverRegistry,
  createDiscoverRegistry,
  discoverViewKey,
  filterDiscoverRegistry,
  type DiscoverRegistry,
  type DiscoverRowProvider,
} from '../../discover';
import { computeFilterRowKeys } from '../../discover/activeRowKeys';
import { formatRoute, parseRoute } from '../../navigation';
import { ALL_FEATURES } from './all-features';

const FAKE_VIEW = discoverViewKey<{ readonly titles: readonly string[] }>('fakeflix');

/** A second integration, added with a registration only: row, chip, body, scope, focus keys. */
const fakeflix: DiscoverRowProvider = {
  id: 'fakeflix',
  order: 80,
  useProvider() {
    const [titles] = useState<readonly string[]>(['Fakeflix Originals']);
    return {
      load: { start: () => Promise.resolve(titles), apply: () => undefined },
      configured: true,
      view: { titles },
      buildRows: () =>
        titles.map((title) => ({
          key: 'fakeflix_originals',
          title,
          render: () => <section key="fakeflix_originals">{`ROW:${title}`}</section>,
        })),
    };
  },
  filters: [
    {
      id: 'fakeflix',
      label: 'Fakeflix',
      icon: FakeIcon,
      order: 60,
      recentScope: { domain: 'media', mediaType: 'movie' },
      searchPlaceholder: 'Search Fakeflix…',
      render: (ctx) => <div>{`BODY:${ctx.view(FAKE_VIEW).titles.join(',')}`}</div>,
      activeRowKeys: (ctx) => ctx.view(FAKE_VIEW).titles.map(() => 'fakeflix_originals'),
    },
  ],
};

const noop = (): void => undefined;

function renderDiscover(
  registry: ReturnType<typeof createDefaultDiscoverRegistry>,
  initialFilter: string,
): string {
  return renderToStaticMarkup(
    <DiscoverWithTypeKeys
      availableFeatures={ALL_FEATURES}
      active={false}
      isAdmin={false}
      csrfToken={null}
      userId={1}
      initialFilter={initialFilter}
      onNavigate={noop}
      registry={registry}
    />,
  );
}

describe('Discover registry rules', () => {
  const stub = (id: string, order: number, filterIds: string[] = []): DiscoverRowProvider => ({
    id,
    order,
    useProvider: () => ({
      load: { start: () => Promise.resolve(null), apply: noop },
      configured: false,
      buildRows: () => [],
    }),
    filters: filterIds.map((filterId, index) => ({
      id: filterId,
      label: filterId,
      icon: FakeIcon,
      order: 100 - index,
      render: () => null,
    })),
  });

  it('rejects bad and duplicate provider ids and bad or duplicate filter ids', () => {
    const registry = createDiscoverRegistry();
    registry.register(stub('one', 1, ['f1']));
    expect(() => registry.register(stub('Bad Id', 2))).toThrow(/Invalid discover provider id/);
    expect(() => registry.register(stub('one', 2))).toThrow(/Duplicate discover provider id/);
    expect(() => registry.register(stub('two', 2, ['f1']))).toThrow(/Duplicate discover filter id/);
    expect(() => registry.register(stub('three', 3, ['all']))).toThrow(/Invalid discover filter id/);
    expect(() => registry.register(stub('four', 4, ['Has Caps']))).toThrow(/Invalid discover filter id/);
    expect(registry.providers().map((p) => p.id)).toEqual(['one']);
  });

  it('orders providers and filters by order, ties by registration, and unregisters', () => {
    const registry = createDiscoverRegistry();
    registry.register(stub('late', 9, ['z1', 'z2']));
    const releaseEarly = registry.register(stub('early', 1, ['a1']));
    registry.register(stub('tie', 9));
    expect(registry.providers().map((p) => p.id)).toEqual(['early', 'late', 'tie']);
    expect(registry.filters().map((f) => f.id)).toEqual(['z2', 'a1', 'z1']);
    expect(registry.providers()).toBe(registry.providers());
    releaseEarly();
    expect(registry.providers().map((p) => p.id)).toEqual(['late', 'tie']);
    expect(registry.getFilter('a1')).toBeUndefined();
  });
});

describe('Default Discover registry', () => {
  it('registers the eleven built-in providers in feed order', () => {
    expect(createDefaultDiscoverRegistry().providers().map((p) => p.id)).toEqual([
      'recent',
      'watchlist',
      'recommendations',
      'seerr',
      'browse',
      'music',
      'concerts',
      'books',
      'audiobooks',
      'comics',
      'podcasts',
    ]);
  });

  it('keeps today\'s chips, labels and order after "All"', () => {
    const chips = createDefaultDiscoverRegistry()
      .filters()
      .map((f) => [f.id, f.label]);
    expect(chips).toEqual([
      ['movies', 'Movies'],
      ['tv', 'TV'],
      ['music', 'Music'],
      ['books', 'Books'],
      ['audiobooks', 'Audiobooks'],
      ['comics', 'Comics'],
      ['podcasts', 'Podcasts'],
    ]);
    const html = renderDiscover(createDefaultDiscoverRegistry(), 'all');
    const positions = ['All', 'Movies', 'TV', 'Music', 'Books', 'Audiobooks', 'Comics', 'Podcasts'].map(
      (label) => html.indexOf(`aria-label="${label}"`),
    );
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('keeps each built-in filter\'s recent scope', () => {
    const registry = createDefaultDiscoverRegistry();
    expect(registry.recentScopeFor('all')).toBeNull();
    expect(registry.recentScopeFor('movies')).toEqual({ domain: 'media', mediaType: 'movie' });
    expect(registry.recentScopeFor('tv')).toEqual({ domain: 'media', mediaType: 'tv' });
    expect(registry.recentScopeFor('music')).toEqual({ domain: 'music' });
    expect(registry.recentScopeFor('books')).toEqual({ domain: 'books' });
    expect(registry.recentScopeFor('audiobooks')).toEqual({ domain: 'books', mediaType: 'audiobook' });
  });
});

describe('A fake second integration (fakeflix) with no core edits', () => {
  it('contributes a unified row, a chip, a filter body, a recent scope and focus keys', () => {
    const registry = createDefaultDiscoverRegistry();
    const release = registry.register(fakeflix);

    const all = renderDiscover(registry, 'all');
    expect(all).toContain('ROW:Fakeflix Originals');
    expect(all).toContain('aria-label="Fakeflix"');
    expect(all).not.toContain('BODY:');

    const filtered = renderDiscover(registry, 'fakeflix');
    expect(filtered).toContain('BODY:Fakeflix Originals');
    expect(filtered).toContain('Search Fakeflix…');
    expect(filtered).not.toContain('ROW:Fakeflix Originals');

    expect(registry.recentScopeFor('fakeflix')).toEqual({ domain: 'media', mediaType: 'movie' });
    expect(
      computeFilterRowKeys({
        filter: 'fakeflix',
        visibleRowKeys: [],
        showFilteredRecentRow: true,
        filterKeys: () => ['fakeflix_originals'],
      }),
    ).toEqual(['recently_requested', 'fakeflix_originals']);
    release();
  });

  it('shows the unified feed for a filter id nobody registered', () => {
    const html = renderDiscover(createDefaultDiscoverRegistry(), 'fakeflix');
    expect(html).not.toContain('BODY:');
    expect(html).toContain('Search everything…');
  });

  it('round-trips #/discover/fakeflix only while registered', () => {
    expect(parseRoute('#/discover/fakeflix')).toEqual({ tab: 'discover', filter: 'all' });
    const registry = createDiscoverRegistry();
    const release = registry.register(fakeflix);
    const route = parseRoute('#/discover/fakeflix');
    expect(route).toEqual({ tab: 'discover', filter: 'fakeflix' });
    expect(formatRoute(route)).toBe('#/discover/fakeflix');
    release();
    expect(parseRoute('#/discover/fakeflix')).toEqual({ tab: 'discover', filter: 'all' });
  });
});

const featureSet = (...ids: string[]): ReadonlySet<string> => new Set(ids);

function renderWith(
  available: ReadonlySet<string>,
  initialFilter = 'all',
  registry: DiscoverRegistry = createDefaultDiscoverRegistry(),
): string {
  return renderToStaticMarkup(
    <DiscoverWithTypeKeys
      active={false}
      isAdmin={false}
      csrfToken={null}
      userId={1}
      initialFilter={initialFilter}
      onNavigate={noop}
      availableFeatures={available}
      registry={registry}
    />,
  );
}

const ids = (items: ReadonlyArray<{ readonly id: string }>): string[] => items.map((item) => item.id);

describe('Feature-filtered Discover registry', () => {
  const cases: ReadonlyArray<{
    readonly name: string;
    readonly available: ReadonlySet<string>;
    readonly providers: string[];
    readonly filters: string[];
  }> = [
    { name: 'Plex only (no features)', available: featureSet(), providers: ['recent'], filters: [] },
    {
      name: 'movies_tv',
      available: featureSet(FEATURE_IDS.moviesTv),
      providers: ['recent', 'watchlist', 'recommendations', 'seerr', 'browse'],
      filters: ['movies', 'tv'],
    },
    {
      name: 'music',
      available: featureSet(FEATURE_IDS.music),
      providers: ['recent', 'music', 'concerts'],
      filters: ['music'],
    },
    {
      name: 'books',
      available: featureSet(FEATURE_IDS.books),
      providers: ['recent', 'books', 'audiobooks'],
      filters: ['books'],
    },
    {
      name: 'audiobooks',
      available: featureSet(FEATURE_IDS.audiobooks),
      providers: ['recent', 'books', 'audiobooks'],
      filters: ['audiobooks'],
    },
    {
      name: 'stats and e-reader delivery only',
      available: featureSet(FEATURE_IDS.stats, FEATURE_IDS.ereaderDelivery),
      providers: ['recent'],
      filters: [],
    },
  ];

  it.each(cases)('keeps only what $name needs', ({ available, providers, filters }) => {
    const view = filterDiscoverRegistry(createDefaultDiscoverRegistry(), available);
    expect(ids(view.providers())).toEqual(providers);
    expect(ids(view.filters())).toEqual(filters);
    for (const hidden of ['movies', 'tv', 'music', 'concerts', 'books', 'audiobooks'].filter(
      (id) => !filters.includes(id),
    )) {
      expect(view.getFilter(hidden)).toBeUndefined();
      expect(view.recentScopeFor(hidden)).toBeNull();
    }
  });

  it('returns stable references, passes everything with all features and rejects register', () => {
    const source = createDefaultDiscoverRegistry();
    const view = filterDiscoverRegistry(source, featureSet(FEATURE_IDS.music));
    expect(view.providers()).toBe(view.providers());
    expect(view.filters()).toBe(view.filters());
    expect(view.recentScopeFor('music')).toEqual({ domain: 'music' });
    expect(() => view.register(fakeflix)).toThrow(/read-only/);
    const all = filterDiscoverRegistry(source, new Set(Object.values(FEATURE_IDS)));
    expect(ids(all.providers())).toEqual(ids(source.providers()));
    expect(ids(all.filters())).toEqual(ids(source.filters()));
  });

  it('shows a fake provider requiring "comics" only when comics is available', () => {
    const fakeComics: DiscoverRowProvider = {
      ...fakeflix,
      id: 'fake-comics',
      requiresAnyFeature: ['comics'],
      filters: [{ ...(fakeflix.filters ?? [])[0]!, id: 'fake-comics', label: 'Fake Comics', requiresAnyFeature: ['comics'] }],
    };
    const source = createDefaultDiscoverRegistry();
    const release = source.register(fakeComics);
    expect(ids(filterDiscoverRegistry(source, featureSet()).providers())).not.toContain('fake-comics');
    expect(ids(filterDiscoverRegistry(source, featureSet()).filters())).not.toContain('fake-comics');
    const withComics = filterDiscoverRegistry(source, featureSet('comics'));
    expect(ids(withComics.providers())).toContain('fake-comics');
    expect(ids(withComics.filters())).toContain('fake-comics');
    expect(renderWith(featureSet(), 'all', source)).not.toContain('aria-label="Fake Comics"');
    expect(renderWith(featureSet('comics'), 'all', source)).toContain('aria-label="Fake Comics"');
    release();
  });

  it('never runs the hook of a hidden provider', () => {
    const hook = vi.fn(fakeflix.useProvider);
    const hidden: DiscoverRowProvider = {
      ...fakeflix,
      id: 'hiddenflix',
      requiresAnyFeature: ['comics'],
      useProvider: hook,
      filters: [],
    };
    const source = createDefaultDiscoverRegistry();
    const release = source.register(hidden);
    renderWith(featureSet(FEATURE_IDS.moviesTv), 'all', source);
    expect(hook).not.toHaveBeenCalled();
    renderWith(featureSet('comics'), 'all', source);
    expect(hook).toHaveBeenCalled();
    release();
  });
});

describe('DiscoverView by available features', () => {
  it.each([
    ['no features', featureSet()],
    ['movies_tv', featureSet(FEATURE_IDS.moviesTv)],
    ['music', featureSet(FEATURE_IDS.music)],
    ['books without audiobooks', featureSet(FEATURE_IDS.books)],
    ['audiobooks without books', featureSet(FEATURE_IDS.audiobooks)],
    ['books and audiobooks', featureSet(FEATURE_IDS.books, FEATURE_IDS.audiobooks)],
  ])('renders with %s without throwing', (_name, available) => {
    expect(() => renderWith(available)).not.toThrow();
    for (const filter of ['movies', 'tv', 'music', 'concerts', 'books', 'audiobooks']) {
      expect(() => renderWith(available, filter)).not.toThrow();
    }
  });

  it('lists only the available chips and search topics', () => {
    const plexOnly = renderWith(featureSet());
    expect(plexOnly).toContain('aria-label="All"');
    for (const label of ['Movies', 'TV', 'Music', 'Books', 'Audiobooks']) {
      expect(plexOnly).not.toContain(`aria-label="${label}"`);
    }
    expect(plexOnly).toContain('placeholder="Search everything…"');
    expect(plexOnly).not.toContain('Seerr');

    const music = renderWith(featureSet(FEATURE_IDS.music));
    expect(music).toContain('aria-label="Music"');
    expect(music).not.toContain('aria-label="Movies"');
    expect(music).toContain('>Search music</label>');

    const books = renderWith(featureSet(FEATURE_IDS.books));
    expect(books).toContain('aria-label="Books"');
    expect(books).not.toContain('aria-label="Audiobooks"');

    const audiobooks = renderWith(featureSet(FEATURE_IDS.audiobooks));
    expect(audiobooks).toContain('aria-label="Audiobooks"');
    expect(audiobooks).not.toContain('aria-label="Books"');
    expect(audiobooks).toContain('>Search audiobooks</label>');
  });

  it('shows the unified feed for a filter whose service is missing', () => {
    const html = renderWith(featureSet(FEATURE_IDS.moviesTv), 'music');
    expect(html).toContain('Search everything…');
  });
});
