import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import { Header, NavHub } from '../../components/layout';
import { AudiobookIcon } from '../../components/media';
import { parseRoute } from '../../navigation';
import {
  createDefaultPageRegistry,
  isTabVisible,
  prefetchPage,
  visibleNavItems,
  type PageContext,
  type PageDef,
} from '..';

const MEDIA_IDS = [
  FEATURE_IDS.moviesTv,
  FEATURE_IDS.music,
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
];

function context(overrides: Partial<PageContext> = {}): PageContext {
  return {
    user: { id: 1, username: 'alice', role: 'user' },
    isAdmin: false,
    csrfToken: 'csrf',
    availableFeatures: new Set<string>([FEATURE_IDS.audiobooks]),
    featureKey: 'audiobooks',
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
    ...overrides,
  };
}

function renderHeader(items: ReadonlyArray<PageDef>, activeTab = 'services'): string {
  return renderToStaticMarkup(
    <Header
      appName="Home Lobby"
      appLogoUrl={null}
      username="alice"
      role="user"
      navItems={items}
      activeTab={activeTab}
      onTabChange={vi.fn()}
      isMenuOpen={false}
      onToggleMenu={vi.fn()}
      onSignOut={vi.fn()}
      health={null}
      healthError={null}
      csrfToken="csrf"
      userId={1}
      availableFeatures={new Set<string>()}
      onOpenAccountSection={vi.fn()}
      homeTab="services"
    />,
  );
}

function renderHub(items: ReadonlyArray<PageDef>): string {
  return renderToStaticMarkup(
    <NavHub
      isOpen
      navItems={items}
      onClose={vi.fn()}
      activeTab="services"
      onTabChange={vi.fn()}
      appName="Home Lobby"
      username="alice"
      role="user"
      health={null}
      healthError={null}
      onSignOut={vi.fn()}
    />,
  );
}

describe('audiobooks and books top-level page decoupling', () => {
  it('shows audiobooks only when the audiobooks feature is available', () => {
    const registry = createDefaultPageRegistry();
    const pages = registry.list();

    const none = visibleNavItems(pages, new Set<string>(), MEDIA_IDS, 'user');
    const booksOnly = visibleNavItems(pages, new Set<string>([FEATURE_IDS.books]), MEDIA_IDS, 'user');
    const audioOnly = visibleNavItems(
      pages,
      new Set<string>([FEATURE_IDS.audiobooks]),
      MEDIA_IDS,
      'user',
    );
    const both = visibleNavItems(
      pages,
      new Set<string>([FEATURE_IDS.books, FEATURE_IDS.audiobooks]),
      MEDIA_IDS,
      'user',
    );

    expect(none.map((p) => p.id)).not.toContain('audiobooks');
    expect(none.map((p) => p.id)).not.toContain('books');

    expect(booksOnly.map((p) => p.id)).toContain('books');
    expect(booksOnly.map((p) => p.id)).not.toContain('audiobooks');

    expect(audioOnly.map((p) => p.id)).toContain('audiobooks');
    expect(audioOnly.map((p) => p.id)).not.toContain('books');

    expect(both.map((p) => p.id)).toContain('books');
    expect(both.map((p) => p.id)).toContain('audiobooks');
    expect(both.findIndex((p) => p.id === 'books')).toBeLessThan(
      both.findIndex((p) => p.id === 'audiobooks'),
    );

    expect(isTabVisible('audiobooks', booksOnly, registry)).toBe(false);
    expect(isTabVisible('audiobooks', audioOnly, registry)).toBe(true);
    expect(isTabVisible('books', audioOnly, registry)).toBe(false);
    expect(isTabVisible('books', booksOnly, registry)).toBe(true);
  });

  it('registers audiobooks with AudiobookIcon, mobile flag, and #/audiobooks route', () => {
    const registry = createDefaultPageRegistry();
    const audiobooksDef = registry.get('audiobooks');
    const booksDef = registry.get('books');

    expect(audiobooksDef).toBeDefined();
    expect(audiobooksDef?.label).toBe('Audiobooks');
    expect(audiobooksDef?.description).toBe('Audiobooks library');
    expect(audiobooksDef?.icon).toBe(AudiobookIcon);
    expect(audiobooksDef?.order).toBe(31);
    expect(audiobooksDef?.mobile).toBe(true);
    expect(audiobooksDef?.requiresAnyFeature).toEqual([FEATURE_IDS.audiobooks]);

    expect(booksDef?.description).toBe('eBooks library');
    expect(booksDef?.requiresAnyFeature).toEqual([FEATURE_IDS.books]);

    expect(parseRoute('#/audiobooks')).toEqual({ tab: 'audiobooks', filter: 'all' });
    expect(parseRoute('#/AUDIOBOOKS')).toEqual({ tab: 'audiobooks', filter: 'all' });
  });

  it('renders Audiobooks in desktop bar, mobile bar, and NavHub only when available', () => {
    const registry = createDefaultPageRegistry();
    const audioOnly = visibleNavItems(
      registry.list(),
      new Set<string>([FEATURE_IDS.audiobooks]),
      MEDIA_IDS,
      'user',
    );
    const booksOnly = visibleNavItems(
      registry.list(),
      new Set<string>([FEATURE_IDS.books]),
      MEDIA_IDS,
      'user',
    );

    // Desktop bar and mobile bar each render one key when mobile: true.
    expect(renderHeader(audioOnly).split('aria-label="Audiobooks"').length - 1).toBe(2);
    expect(renderHeader(audioOnly)).not.toContain('aria-label="Books"');
    expect(renderHub(audioOnly)).toContain('>Audiobooks</span>');
    expect(renderHub(audioOnly)).toContain('Audiobooks library');
    expect(renderHub(audioOnly)).not.toContain('>Books</span>');

    expect(renderHeader(booksOnly)).not.toContain('aria-label="Audiobooks"');
    expect(renderHeader(booksOnly).split('aria-label="Books"').length - 1).toBe(2);
    expect(renderHub(booksOnly)).toContain('>Books</span>');
    expect(renderHub(booksOnly)).toContain('eBooks library');
    expect(renderHub(booksOnly)).not.toContain('>Audiobooks</span>');
  });

  it('renders AudiobooksView directly from the audiobooks page definition', async () => {
    const registry = createDefaultPageRegistry();
    await prefetchPage('audiobooks');
    const html = renderToStaticMarkup(<>{registry.get('audiobooks')?.render(context())}</>);

    expect(html).toContain('Search audiobooks…');
    expect(html).toContain('aria-label="Refresh audiobooks"');
    expect(html).toContain('aria-label="Audiobook sort"');
    expect(html).toContain('Newest');
    expect(html).toContain('Title');
    expect(html).toContain('Author');
    expect(html).not.toContain('aria-label="Books section"');
    expect(html).not.toContain('Search eBooks…');
  });
});
