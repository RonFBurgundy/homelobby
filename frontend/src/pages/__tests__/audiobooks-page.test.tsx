import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { AudiobookIcon } from '../../components/media';
import { parseRoute } from '../../navigation';
import {
  createDefaultPageRegistry,
  prefetchPage,
  visibleNavItems,
  type PageContext,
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

describe('audiobooks and books top-level page decoupling', () => {
  it('offers each library as a Discover section only with its own feature, not in the menu', () => {
    const registry = createDefaultPageRegistry();
    const both = new Set<string>([FEATURE_IDS.books, FEATURE_IDS.audiobooks]);
    const menu = visibleNavItems(registry.list(), both, MEDIA_IDS, 'user').map((p) => p.id);
    expect(menu).not.toContain('books');
    expect(menu).not.toContain('audiobooks');

    const sections = getDefaultDiscoverSections();
    const audioOnly = new Set<string>([FEATURE_IDS.audiobooks]);
    const booksOnly = new Set<string>([FEATURE_IDS.books]);
    expect(sections.get('audiobooks', 'library', audioOnly)?.label).toBe('Audiobooks library');
    expect(sections.get('audiobooks', 'library', booksOnly)).toBeUndefined();
    expect(sections.forFilter('books', booksOnly).map((s) => s.id)).toEqual(['library', 'saved']);
    expect(sections.forFilter('books', audioOnly)).toEqual([]);
  });

  it('registers audiobooks with AudiobookIcon, mobile flag, and the #/audiobooks redirect', () => {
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

    const route = { tab: 'discover', filter: 'audiobooks', section: 'library' };
    expect(parseRoute('#/audiobooks')).toEqual(route);
    expect(parseRoute('#/AUDIOBOOKS')).toEqual(route);
  });

  it('renders AudiobooksView directly from the audiobooks page definition', async () => {
    const registry = createDefaultPageRegistry();
    await prefetchPage('audiobooks');
    const html = renderToStaticMarkup(<>{registry.get('audiobooks')?.render(context())}</>);

    expect(html).toContain('Search audiobooks…');
    expect(html).toContain('aria-label="Refresh audiobooks"');
    // The sort choices live behind the eye, closed until it is tapped.
    expect(html).toContain('aria-label="View options"');
    expect(html).not.toContain('aria-label="Books section"');
    expect(html).not.toContain('Search eBooks…');
  });
});
