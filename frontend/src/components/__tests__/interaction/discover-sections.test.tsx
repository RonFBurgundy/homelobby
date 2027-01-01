// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Library, ListMusic } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import {
  createDefaultDiscoverRegistry,
  createDiscoverSectionRegistry,
  filterDiscoverRegistry,
  getDefaultDiscoverSections,
  unavailableFilterRedirect,
  type DiscoverSectionRegistry,
} from '../../../discover';
import { FeaturesProvider } from '../../../features';
import type { BooksSnapshot } from '../../../hooks/useBooks';
import { parseRoute } from '../../../navigation';
import type { PageContext } from '../../../pages';
import '../../../pages/builtin';
import { getDefaultSearchRegistry, type SearchProvider } from '../../../search';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import type { DiscoverViewProps } from '../../views/DiscoverView';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';
import { openViewOptions, pick } from '../../../test/viewOptions';

const FEATURES: ReadonlySet<string> = new Set<string>([FEATURE_IDS.moviesTv, FEATURE_IDS.music]);
const LABELS = ['Playlists & mixes', 'Music library'];

function fakeSections(): DiscoverSectionRegistry {
  const registry = createDiscoverSectionRegistry();
  registry.register({
    filterId: 'music',
    id: 'playlists',
    label: 'Playlists & mixes',
    icon: ListMusic,
    order: 10,
    render: () => <div>Fake playlists page</div>,
  });
  registry.register({
    filterId: 'music',
    id: 'library',
    label: 'Music library',
    icon: Library,
    order: 20,
    render: () => <div>Fake library page</div>,
  });
  return registry;
}

const PAGE_CONTEXT: PageContext = {
  user: { id: 7, username: 'sam', role: 'user' },
  isAdmin: false,
  csrfToken: 'csrf',
  availableFeatures: FEATURES,
  featureKey: 'k',
  navigate: vi.fn(),
  refreshFeatures: vi.fn(),
  refreshAppInfo: vi.fn(),
  filter: 'all',
  status: {
    available: false,
    state: {
      overview: null,
      statusByServiceId: new Map(),
      loading: false,
      refreshing: false,
      error: null,
      refreshNow: () => Promise.resolve(),
    },
  },
  initialSearch: '',
  pageState: { get: () => undefined, set: () => undefined },
};

function mount(props: Partial<DiscoverViewProps> = {}, routes: FetchRoutes = {}) {
  // Feed data is not under test: unmatched requests fail and the rows stay empty.
  stubFetch({
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/search': { groups: [] },
    ...routes,
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  return renderWithProviders(
    <FeaturesProvider available={props.availableFeatures ?? FEATURES}>
      <TitleActionsProvider csrfToken="csrf" userId={7} isAdmin={false} navigate={vi.fn()}>
        <DiscoverWithTypeKeys
          active
          isAdmin={false}
          csrfToken="csrf"
          userId={7}
          availableFeatures={FEATURES}
          onNavigate={vi.fn()}
          pageContext={PAGE_CONTEXT}
          sections={fakeSections()}
          {...props}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

const key = (name: string): HTMLElement => screen.getByRole('button', { name });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Books and audiobooks section keys', () => {
  const BOOKISH: ReadonlySet<string> = new Set<string>([FEATURE_IDS.books, FEATURE_IDS.audiobooks]);
  const context: PageContext = { ...PAGE_CONTEXT, availableFeatures: BOOKISH };

  function mountBooks(props: Partial<DiscoverViewProps> = {}) {
    return mount({
      availableFeatures: BOOKISH,
      pageContext: context,
      sections: getDefaultDiscoverSections(),
      ...props,
    });
  }

  it('shows the library and saved keys on Books and the library key on Audiobooks', async () => {
    const { user } = mountBooks();
    await user.click(typeKey('Books'));
    expect(key('Books library').getAttribute('title')).toBe('Books library');
    expect(key('Saved books')).toBeTruthy();

    await user.click(typeKey('Audiobooks'));
    expect(key('Audiobooks library')).toBeTruthy();
    expect(key('Saved audiobooks').getAttribute('title')).toBe('Saved audiobooks');
    expect(screen.queryByRole('button', { name: 'Saved books' })).toBeNull();
    await user.click(key('Audiobooks library'));
    expect(await screen.findByRole('button', { name: 'Refresh audiobooks' })).toBeTruthy();
  });

  it('opens Saved books on the saved tab and leaves the library on its own tab', async () => {
    const stored = new Map<string, unknown>();
    const pageState = {
      get: (slot: string) => stored.get(slot),
      set: (slot: string, value: unknown) => void stored.set(slot, value),
    };
    const { user } = mountBooks({
      initialFilter: 'books',
      pageContext: { ...context, pageState },
    });
    // BooksView's own feed pills, behind the eye.
    const mode = async (name: string): Promise<string | null> => {
      const popover = await openViewOptions(user);
      const pressed = within(popover)
        .getByRole('button', { name })
        .getAttribute('aria-pressed');
      await user.keyboard('{Escape}');
      return pressed;
    };

    await user.click(key('Books library'));
    expect(await mode('New')).toBe('true');

    await user.click(key('Saved books'));
    expect(await mode('Saved')).toBe('true');
    expect(key('Saved books').getAttribute('aria-pressed')).toBe('true');

    await user.click(key('Books library'));
    expect(await mode('New')).toBe('true');
  });

  it('registers the saved section with the saved mode override', () => {
    const section = getDefaultDiscoverSections().get('books', 'saved', BOOKISH);
    const element = section?.render(context) as ReactElement<{ initialModeOverride?: string }>;
    expect(element.props.initialModeOverride).toBe('saved');
  });
});

describe('Music with a library but no TrackSeerr', () => {
  const LIBRARY_ONLY: ReadonlySet<string> = new Set<string>([FEATURE_IDS.musicLibrary]);

  it('keeps the Music chip with only the library key, over an unconfigured feed', async () => {
    const { user } = mount({
      availableFeatures: LIBRARY_ONLY,
      pageContext: { ...PAGE_CONTEXT, availableFeatures: LIBRARY_ONLY },
      sections: getDefaultDiscoverSections(),
    });
    await user.click(typeKey('Music'));
    expect(key('Music library')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Playlists & mixes' })).toBeNull();
    expect(await screen.findByText('TrackSeerr music discovery is not configured.')).toBeTruthy();
  });

  it('lands #/music-library on the library section without redirecting away', () => {
    const route = parseRoute('#/music-library');
    expect(route).toEqual({ tab: 'discover', filter: 'music', section: 'library' });
    const registry = filterDiscoverRegistry(createDefaultDiscoverRegistry(), LIBRARY_ONLY);
    expect(unavailableFilterRedirect(route, registry)).toBeNull();
  });
});

describe('Music saved key', () => {
  it('shows a Saved music key on Music that opens favourites in place', async () => {
    const { user } = mount(
      { sections: getDefaultDiscoverSections() },
      {
        'GET /api/account/music/favorite-artists': {
          configured: false,
          accountLinked: false,
          artists: [],
          onboardingDone: false,
          shareRatings: false,
          ratingServers: [],
        },
      },
    );
    expect(screen.queryByRole('button', { name: 'Saved music' })).toBeNull();
    await user.click(typeKey('Music'));
    await user.click(key('Saved music'));
    expect(
      await screen.findByText(
        "Your account isn't linked to TrackSeerr yet. Ask the server admin to add you.",
      ),
    ).toBeTruthy();
    expect(key('Saved music').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Discover section keys', () => {
  it('offers none on All and two on Music', async () => {
    const { user } = mount();
    for (const label of LABELS) {
      expect(screen.queryByRole('button', { name: label })).toBeNull();
    }
    await user.click(typeKey('Music'));
    for (const label of LABELS) {
      expect(key(label).getAttribute('aria-pressed')).toBe('false');
      expect(key(label).getAttribute('title')).toBe(label);
    }
    expect(screen.queryByRole('button', { name: 'Concerts' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh discover feed' })).toBeTruthy();

    await user.click(typeKey('All'));
    expect(screen.queryByRole('button', { name: 'Music library' })).toBeNull();
  });

  it('opens a section on tap and returns to the feed on a second tap', async () => {
    const { user } = mount({ initialFilter: 'music' });
    expect(screen.queryByText('Fake library page')).toBeNull();

    await user.click(key('Music library'));
    expect(screen.getByText('Fake library page')).toBeTruthy();
    expect(key('Music library').getAttribute('aria-pressed')).toBe('true');
    expect(key('Playlists & mixes').getAttribute('aria-pressed')).toBe('false');

    await user.click(key('Music library'));
    expect(screen.queryByText('Fake library page')).toBeNull();
    expect(key('Music library').getAttribute('aria-pressed')).toBe('false');
  });

  it('lets a typed search replace the section, and a key tap bring the section back', async () => {
    const { user } = mount({ initialFilter: 'music' });
    await user.click(key('Music library'));

    const box = screen.getByRole('searchbox');
    await user.type(box, 'du');
    expect(screen.queryByText('Fake library page')).toBeNull();
    expect(key('Music library').getAttribute('aria-pressed')).toBe('false');

    await user.click(key('Music library'));
    expect((box as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Fake library page')).toBeTruthy();
  });

  it('reports each tap to the route and follows the section it is given', async () => {
    const onSectionChange = vi.fn();
    const { user } = mount({ initialFilter: 'music', initialSection: 'playlists', onSectionChange });
    expect(screen.getByText('Fake playlists page')).toBeTruthy();

    await user.click(key('Music library'));
    expect(onSectionChange).toHaveBeenLastCalledWith('music', 'library');
    await user.click(key('Playlists & mixes'));
    expect(onSectionChange).toHaveBeenLastCalledWith('music', undefined);
  });

  it('shows the feed for a section id nobody registered', () => {
    mount({ initialFilter: 'music', initialSection: 'nope' });
    expect(screen.queryByText(/Fake .* page/)).toBeNull();
    expect(key('Music library').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('a book title window opened from a recent request', () => {
  const BOOKISH: ReadonlySet<string> = new Set<string>([FEATURE_IDS.books, FEATURE_IDS.audiobooks]);

  it.each([
    ['audiobook'],
    ['ebook'],
  ] as const)('has no hop to the library section for an available %s', async (kind) => {
    const onSectionChange = vi.fn();
    const onNavigate = vi.fn();
    const { user } = mount(
      {
        availableFeatures: BOOKISH,
        pageContext: { ...PAGE_CONTEXT, availableFeatures: BOOKISH },
        sections: getDefaultDiscoverSections(),
        onSectionChange,
        onNavigate,
      },
      {
        'GET /api/requests/recent': {
          items: [
            {
              id: 'books:5',
              sourceId: 'books',
              domain: 'books',
              mediaType: kind,
              externalId: 'ol-5',
              title: 'The Long Shelf',
              subtitle: null,
              imageUrl: null,
              status: 'available',
              requestedBy: null,
              requestedByViewer: true,
              createdAt: '2026-12-01T00:00:00Z',
              book: { requestId: 5, kind, authors: ['A. Writer'], publishYear: 2020, isbn: null },
            },
          ],
        },
      },
    );
    await user.click(await screen.findByRole('button', { name: /The Long Shelf/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Available')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Open in library' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'View request' })).toBeNull();
    expect(onSectionChange).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

/** A provider with one row holding one named button, so row order is visible on screen. */
function fakeProvider(
  id: string,
  domain: string,
  order: number,
  kind?: SearchProvider['kind'],
): SearchProvider {
  return {
    id,
    label: id,
    domain,
    order,
    ...(kind !== undefined ? { kind } : {}),
    search: async () => [
      {
        id,
        title: id,
        providerId: id,
        items: [id],
        render: () => <button type="button">{`row ${id}`}</button>,
      },
    ],
  };
}

describe('library pages use the one search bar', () => {
  const OWNED: ReadonlySet<string> = new Set<string>([
    FEATURE_IDS.books,
    FEATURE_IDS.audiobooks,
    FEATURE_IDS.musicLibrary,
  ]);
  const releases: Array<() => void> = [];

  afterEach(() => {
    releases.splice(0).forEach((release) => release());
  });

  /** Registered so that provider order alone would put the movie first and the library last. */
  function registerFakes(domain: string): void {
    const registry = getDefaultSearchRegistry();
    releases.push(
      registry.register(fakeProvider('fake-movie', 'media', 1, 'catalogue')),
      registry.register(fakeProvider('fake-request', domain, 2, 'catalogue')),
      registry.register(fakeProvider('fake-library', domain, 3, 'library')),
    );
  }

  const rowNames = (): string[] =>
    screen.getAllByRole('button', { name: /^row fake-/ }).map((row) => row.textContent ?? '');

  function mountOwned(props: Partial<DiscoverViewProps> = {}, routes: FetchRoutes = {}) {
    return mount(
      {
        availableFeatures: OWNED,
        pageContext: { ...PAGE_CONTEXT, availableFeatures: OWNED },
        sections: getDefaultDiscoverSections(),
        ...props,
      },
      routes,
    );
  }

  it.each([
    ['Books', 'books', 'Books library', 'Refresh eBooks'],
    ['Books', 'books', 'Saved books', 'Refresh eBooks'],
    ['Audiobooks', 'audiobooks', 'Audiobooks library', 'Refresh audiobooks'],
    ['Audiobooks', 'audiobooks', 'Saved audiobooks', 'Refresh audiobooks'],
    ['Music', 'music', 'Music library', 'Refresh music library'],
  ])(
    '%s: %s > %s has one search box and lists library results first',
    async (chip, domain, section, refresh) => {
      registerFakes(domain);
      const { user } = mountOwned();
      await user.click(typeKey(chip));
      await user.click(key(section));
      expect(await screen.findByRole('button', { name: refresh })).toBeTruthy();
      expect(screen.getAllByRole('searchbox')).toHaveLength(1);

      await user.type(screen.getByRole('searchbox'), 'du');
      await screen.findByRole('button', { name: 'row fake-library' });
      expect(rowNames()).toEqual(['row fake-library', 'row fake-request', 'row fake-movie']);
    },
  );

  it('keeps plain type-first order with no section open', async () => {
    registerFakes('books');
    const { user } = mountOwned({ initialFilter: 'books' });
    await user.type(screen.getByRole('searchbox'), 'du');
    await screen.findByRole('button', { name: 'row fake-library' });
    expect(rowNames()).toEqual(['row fake-request', 'row fake-library', 'row fake-movie']);
  });

  it('does not let search text kept by the books page filter the embedded library', async () => {
    const kept: BooksSnapshot = {
      featureKey: 'k',
      mode: 'new',
      query: 'dune',
      listMode: 'new',
      listQuery: 'dune',
      configured: true,
      books: [],
      hasMore: false,
      nextOffset: null,
      downloads: [],
      smtpConfigured: false,
      ereaderDevices: [],
    };
    const stored = new Map<string, unknown>([['books', kept]]);
    const { user } = mountOwned({
      initialFilter: 'books',
      pageContext: {
        ...PAGE_CONTEXT,
        availableFeatures: OWNED,
        pageState: {
          get: (slot: string) => stored.get(slot),
          set: (slot: string, value: unknown) => void stored.set(slot, value),
        },
      },
    });
    await user.click(key('Books library'));
    await screen.findByRole('button', { name: 'Refresh eBooks' });
    await waitFor(() => expect((stored.get('books') as BooksSnapshot).query).toBe(''));
    const bookRequests = vi
      .mocked(fetch)
      .mock.calls.map(([input]) => String(input))
      .filter((url) => url.includes('/api/books?'));
    expect(bookRequests.length).toBeGreaterThan(0);
    expect(bookRequests.some((url) => url.includes('q=dune'))).toBe(false);
  });
});

describe('one tool row for library pages', () => {
  const BOOKISH: ReadonlySet<string> = new Set<string>([FEATURE_IDS.books, FEATURE_IDS.audiobooks]);

  const feed = (name: string) => ({
    configured: true,
    feed: name,
    query: '',
    books: [],
    hasMore: false,
    nextOffset: null,
  });

  function mountLibrary() {
    return mount(
      {
        initialFilter: 'books',
        availableFeatures: BOOKISH,
        pageContext: { ...PAGE_CONTEXT, availableFeatures: BOOKISH },
        sections: getDefaultDiscoverSections(),
      },
      {
        'GET /api/books?feed=new': feed('new'),
        'GET /api/books?feed=hot': feed('hot'),
        'GET /api/books/activity': { bookmarks: [], downloads: [] },
        'GET /api/saved': { items: [] },
        'GET /api/books/collections': {
          configured: true,
          shelves: [{ id: '1', kind: 'shelf', name: 'Sci-Fi Classics', itemCount: 2 }],
          series: [],
        },
        'GET /api/books/collections/shelf/1': feed('all'),
      },
    );
  }

  const reads = (url: string): number =>
    vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === url).length;

  it('puts the eye in the Discover tool row beside the only Refresh, which reloads books', async () => {
    const { user } = mountLibrary();
    await user.click(key('Books library'));
    const eye = await screen.findByRole('button', { name: 'View options' });
    const refresh = await screen.findByRole('button', { name: 'Refresh eBooks' });

    expect(screen.getAllByRole('button', { name: /^Refresh/ })).toHaveLength(1);
    const row = screen.getByRole('searchbox').closest('form')?.parentElement;
    expect(row?.contains(eye)).toBe(true);
    expect(row?.contains(refresh)).toBe(true);
    expect(screen.queryByRole('group', { name: 'Book views' })).toBeNull();

    await waitFor(() => expect((refresh as HTMLButtonElement).disabled).toBe(false));
    const before = reads('/api/books?feed=new');
    await user.click(refresh);
    await waitFor(() => expect(reads('/api/books?feed=new')).toBeGreaterThan(before));
  });

  it('switches feed and shelf from the eye', async () => {
    const { user } = mountLibrary();
    await user.click(key('Books library'));

    await pick(user, 'Popular');
    await waitFor(() => expect(reads('/api/books?feed=hot')).toBeGreaterThan(0));

    const popover = await openViewOptions(user);
    await user.click(await within(popover).findByRole('button', { name: 'Sci-Fi Classics (2)' }));
    expect(screen.getByRole('button', { name: 'View options (1)' }).textContent).toContain('(1)');
    await waitFor(() => expect(reads('/api/books/collections/shelf/1')).toBeGreaterThan(0));
  });

  it('gives Refresh back to the feed when the section closes', async () => {
    const { user } = mountLibrary();
    await user.click(key('Books library'));
    await screen.findByRole('button', { name: 'Refresh eBooks' });
    await user.click(key('Books library'));
    expect(screen.getByRole('button', { name: 'Refresh discover feed' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View options' })).toBeNull();
  });
});

describe('Music feed key over an open section', () => {
  it('stays visible, and Map closes the section and shows the map', async () => {
    const { user } = mount(
      { initialFilter: 'music' },
      {
        'GET /api/taste/sources': {
          sources: [{ id: 'spotify', label: 'Spotify', signals: ['recent'] }],
        },
        'GET /api/taste/map?window=365d': {
          genres: [],
          artists: [],
          links: [],
          window: '365d',
          builtAt: '2026-01-01T00:00:00Z',
          status: 'ready',
          name: 'sam',
          deezerId: '',
          imageUrl: '',
        },
      },
    );
    const map = await screen.findByRole('button', { name: 'Taste map' });
    // The key holds its place from first paint and comes alive once the sources are in.
    await vi.waitFor(() => expect(map.getAttribute('aria-disabled')).toBe('false'));
    expect(map.textContent).toBe('');
    expect(map.getAttribute('title')).toBe('Taste map');
    expect(screen.queryByRole('button', { name: 'Rows view' })).toBeNull();

    await user.click(key('Playlists & mixes'));
    expect(screen.getByText('Fake playlists page')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Taste map' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Taste map' }));
    expect(screen.queryByText('Fake playlists page')).toBeNull();
    expect(screen.getByRole('button', { name: 'Taste map' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(key('Playlists & mixes').getAttribute('aria-pressed')).toBe('false');
  });
});

describe.each([
  {
    chip: 'Comics',
    section: 'Comics library',
    refresh: 'Refresh comics',
    feature: FEATURE_IDS.comics,
    rowTitle: 'Recently added comics',
    empty: 'No comics to show yet.',
    path: 'GET /api/comics/recent',
    seeMore: /Browse comics/,
    target: 'comics',
    item: {
      id: 's1',
      sourceId: 'komga',
      libraryId: 'l1',
      title: 'Saga',
      publisher: null,
      summary: null,
      status: null,
      genres: [],
      authors: [],
      bookCount: 3,
      coverUrl: null,
    },
  },
  {
    chip: 'Podcasts',
    section: 'Podcasts library',
    refresh: 'Refresh podcasts',
    feature: FEATURE_IDS.podcasts,
    rowTitle: 'New podcast episodes',
    empty: 'No podcast episodes to show yet.',
    path: 'GET /api/podcasts/recent-episodes',
    seeMore: /Browse podcasts/,
    target: 'podcasts',
    item: {
      id: 'e1',
      podcastId: 'p1',
      sourceId: 'audiobookshelf',
      title: 'Episode One',
      podcastTitle: 'The Show',
      description: null,
      publishedAt: null,
      durationSeconds: null,
      sizeBytes: null,
      season: null,
      episode: null,
      downloadUrl: '/api/podcasts/audiobookshelf/p1/episodes/e1/download',
      coverUrl: null,
    },
  },
])('$chip as a Discover type', (type) => {
  const ON: ReadonlySet<string> = new Set<string>([type.feature]);

  function mountType(items: readonly unknown[], props: Partial<DiscoverViewProps> = {}) {
    return mount(
      {
        availableFeatures: ON,
        pageContext: { ...PAGE_CONTEXT, availableFeatures: ON },
        sections: getDefaultDiscoverSections(),
        ...props,
      },
      { [type.path]: { configured: true, items } },
    );
  }

  it('has no header key when the feature is off', () => {
    mount({ sections: getDefaultDiscoverSections() });
    expect(screen.queryByRole('button', { name: type.chip })).toBeNull();
  });

  it('shows its row, and its library key opens the section with one search box', async () => {
    const onNavigate = vi.fn();
    const { user } = mountType([type.item], { onNavigate });
    await user.click(typeKey(type.chip));
    expect(await screen.findByText(type.rowTitle)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: type.seeMore }));
    expect(onNavigate).toHaveBeenCalledWith(type.target);

    await user.click(key(type.section));
    expect(await screen.findByRole('button', { name: type.refresh })).toBeTruthy();
    expect(screen.getAllByRole('searchbox')).toHaveLength(1);
  });

  it('says so when there is nothing recent', async () => {
    const { user } = mountType([]);
    await user.click(typeKey(type.chip));
    expect(await screen.findByText(type.empty)).toBeTruthy();
  });
});

describe('Music playlists inside the Discover tool row', () => {
  const routes = (maxMixes: number): FetchRoutes => ({
    'GET /api/requests/music/playlists': {
      configured: true,
      playlists: [],
      trackseerrUrl: 'https://trackseerr.example/',
    },
    'GET /api/requests/music/plex-playlists': { configured: true, playlists: [] },
    'GET /api/requests/music/mixes': { configured: true, mixes: [], maxMixes },
  });

  const toolRow = (): HTMLElement => {
    const row = screen.getByRole('searchbox').closest('form')?.parentElement;
    if (!row) throw new Error('no tool row');
    return row;
  };

  it('gives the page its own row of tabs, Add and Open, out of the tool row and the eye', async () => {
    const { user } = mount(
      { initialFilter: 'music', sections: getDefaultDiscoverSections() },
      routes(10),
    );
    await user.click(key('Playlists & mixes'));

    const add = await screen.findByRole('button', { name: 'Add playlist' });
    const link = await screen.findByRole('link', { name: 'Open in TrackSeerr' });
    expect(link.getAttribute('href')).toBe('https://trackseerr.example/');
    expect(link.textContent).toBe('');
    expect(toolRow().contains(add)).toBe(false);
    expect(toolRow().contains(link)).toBe(false);
    expect(screen.getAllByRole('button', { name: /^Refresh/ })).toHaveLength(1);
    expect(
      within(toolRow()).getAllByRole('button', { name: /^View options/ }),
    ).toHaveLength(1);

    const tabs = screen.getByRole('tablist', { name: 'TrackSeerr sections' });
    expect(within(tabs).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Playlists',
      'Mixes',
    ]);
    expect(within(tabs).getByRole('tab', { name: 'Playlists' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    await user.click(add);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    await user.click(within(tabs).getByRole('tab', { name: 'Mixes' }));
    const addMix = await screen.findByRole('button', { name: 'Add mix' });
    expect(toolRow().contains(addMix)).toBe(false);
    expect(screen.queryByRole('button', { name: 'Add playlist' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open in TrackSeerr' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Refresh/ })).toHaveLength(1);
    await user.click(addMix);
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('disables Add mix at the mix limit and says why', async () => {
    const { user } = mount(
      { initialFilter: 'music', sections: getDefaultDiscoverSections() },
      routes(0),
    );
    await user.click(key('Playlists & mixes'));
    await user.click(await screen.findByRole('tab', { name: 'Mixes' }));
    expect(await screen.findByText(/Limit of 0 mixes reached/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add mix' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('asks to search everything on All and by type elsewhere', async () => {
    const { user } = mount();
    const box = screen.getByRole('searchbox') as HTMLInputElement;
    expect(box.placeholder).toBe('Search everything…');
    await user.click(typeKey('Music'));
    expect(box.placeholder).toBe('Search music…');
  });
});
