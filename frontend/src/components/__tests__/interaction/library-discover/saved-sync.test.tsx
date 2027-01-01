// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS, SaveItemRequestSchema, type SavedItem } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { useBooks } from '../../../../hooks';
import {
  errorResponse,
  renderWithProviders,
  stubFetch,
  type FetchCall,
  type FetchRoutes,
} from '../../../../test/dom';
import { AudiobooksView } from '../../../views/AudiobooksView';
import { BooksView } from '../../../views/BooksView';
import { ComicsView } from '../../../views/ComicsView';
import { openViewOptions, pick } from '../../../../test/viewOptions';

const FEATURES = new Set<string>([
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
  FEATURE_IDS.comics,
]);

const BOOK = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: [],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  hasAudiobook: true,
};

const AUDIOBOOK = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: [],
  seriesName: null,
  genres: [],
  publishedYear: '2021',
  description: 'Space rescue.',
  durationSeconds: 3600,
  numChapters: 12,
  coverUrl: '/api/audiobooks/ab-1/cover',
  addedAt: '2026-01-10T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-1/download',
  hasEbook: true,
};

const COMIC = {
  sourceId: 'komga',
  id: 'series-1',
  libraryId: 'lib-1',
  title: 'Saga',
  summary: 'Space opera.',
  publisher: 'Image',
  status: 'ONGOING',
  genres: [],
  authors: ['Brian K. Vaughan'],
  bookCount: 0,
  coverUrl: '/api/comics/komga/series-1/cover',
};

/** A saved list that behaves like the server: every call returns what is stored right now. */
function savedRoutes(deletePath: string): FetchRoutes {
  let stored: SavedItem[] = [];
  return {
    'GET /api/saved': () => ({ items: stored }),
    'PUT /api/saved': (init: RequestInit | undefined) => {
      const request = SaveItemRequestSchema.parse(JSON.parse(String(init?.body)));
      stored = [{ ...request, savedAt: '2026-02-01T00:00:00.000Z' }];
      return { items: stored };
    },
    [`DELETE ${deletePath}`]: () => {
      stored = [];
      return { items: stored };
    },
  };
}

function inProvider(node: JSX.Element): JSX.Element {
  return (
    <FeaturesProvider available={FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialQuotas={[]}
        initialIssueProviders={[]}
        initialEreaders={{ smtpConfigured: false, devices: [] }}
      >
        {node}
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

function BooksPage(): JSX.Element {
  const state = useBooks(true, 'csrf-1', 1);
  return (
    <BooksView state={state} availableFeatures={FEATURES} csrfToken="csrf-1" userId={1} />
  );
}

interface Case {
  readonly name: string;
  readonly page: () => JSX.Element;
  readonly routes: FetchRoutes;
  readonly card: string;
  readonly save: string;
  readonly close: string;
}

const CASES: readonly Case[] = [
  {
    name: 'Books',
    page: () => <BooksPage />,
    routes: {
      ...savedRoutes('/api/saved/book/7'),
      'GET /api/books?feed=new': {
        configured: true,
        feed: 'new',
        query: '',
        books: [BOOK],
        hasMore: false,
        nextOffset: null,
      },
      'GET /api/books/activity': { bookmarks: [], downloads: [] },
      'GET /api/books/collections': { configured: true, shelves: [], series: [] },
      'GET /api/library/items/calibre-web/7': {
        format: 'ebook',
        sourceId: 'calibre-web',
        item: BOOK,
      },
      'POST /api/library/formats': { results: {}, itemResults: [] },
    },
    card: 'Dune',
    save: 'Save book',
    close: 'Close book details',
  },
  {
    name: 'Audiobooks',
    page: () => (
      <AudiobooksView availableFeatures={FEATURES} userId={1} csrfToken="csrf-1" isAdmin={false} />
    ),
    routes: {
      ...savedRoutes('/api/saved/audiobook/ab-1'),
      'GET /api/audiobooks?sort=newest': { configured: true, items: [AUDIOBOOK], total: 1 },
      'GET /api/audiobooks/collections': { configured: true, collections: [], series: [] },
      'GET /api/library/items/audiobookshelf/ab-1': {
        format: 'audiobook',
        sourceId: 'audiobookshelf',
        item: AUDIOBOOK,
      },
      'POST /api/library/formats': { results: {}, itemResults: [] },
    },
    card: 'Project Hail Mary',
    save: 'Save audiobook',
    close: 'Close audiobook details',
  },
  {
    name: 'Comics',
    page: () => <ComicsView userId={1} csrfToken="csrf-1" />,
    routes: {
      ...savedRoutes('/api/saved/comic/komga%3Aseries-1'),
      'GET /api/comics?limit=24': {
        configured: true,
        items: [COMIC],
        hasMore: false,
        libraries: [],
      },
      'GET /api/comics/komga/series-1?limit=50': {
        series: COMIC,
        books: [],
        totalBooks: 0,
        hasMore: false,
      },
      'GET /api/library/items/komga/series-1': {
        format: 'comic',
        sourceId: 'komga',
        item: { ...COMIC, books: [], totalBooks: 0 },
      },
    },
    card: 'Saga',
    save: 'Save comic',
    close: 'Close series details',
  },
];

const savedReads = (calls: readonly FetchCall[]): number =>
  calls.filter((c) => c.method === 'GET' && c.path === '/api/saved').length;

describe('saved lists stay in sync with the title window', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(CASES)(
    '$name: save and unsave in the window show on the Saved tab without refetching',
    async ({ page, routes, card, save, close }) => {
      const { calls } = stubFetch(routes);
      const { user } = renderWithProviders(inProvider(page()));

      const clickInWindow = async (action: string): Promise<void> => {
        await user.click(await screen.findByRole('button', { name: card }));
        const dialog = await screen.findByRole('dialog');
        await user.click(await within(dialog).findByRole('button', { name: action }));
        await within(dialog).findByRole('button', {
          name: action === save ? 'Remove from saved' : save,
        });
        await user.click(within(dialog).getByRole('button', { name: close }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      };

      await clickInWindow(save);
      await pick(user, 'Saved (1)');
      expect(await screen.findByRole('button', { name: card })).toBeTruthy();
      expect(savedReads(calls)).toBe(1);

      await clickInWindow('Remove from saved');
      await waitFor(() => expect(screen.queryByRole('button', { name: card })).toBeNull());
      const tabs = await openViewOptions(user);
      expect(within(tabs).queryByRole('button', { name: 'Saved (1)' })).toBeNull();
      expect(savedReads(calls)).toBe(1);
    },
  );

  it('shows the shared load error on the page Saved tab', async () => {
    const comics = CASES[2]!;
    stubFetch({
      ...comics.routes,
      'GET /api/saved': () => errorResponse(500, 'Saved list unavailable'),
    });
    const { user } = renderWithProviders(inProvider(comics.page()));

    await pick(user, 'Saved (0)');

    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((a) => a.textContent?.includes('Saved list unavailable'))).toBe(true);
  });
});
