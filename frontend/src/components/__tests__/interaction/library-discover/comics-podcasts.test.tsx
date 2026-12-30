// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  SaveItemRequestSchema,
  type ComicBook,
  type ComicLibrary,
  type ComicSeries,
  type LibraryGenre,
  type LibraryGenreItem,
  type PodcastEpisode,
  type PodcastSummary,
  type SavedItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { ComicsView, SavedComicsGrid } from '../../../views/ComicsView';
import { PodcastsView, SavedPodcastsGrid } from '../../../views/PodcastsView';
import { ComicSeriesDetailModal } from '../../../views/comics/ComicParts';
import { PodcastDetailModal } from '../../../views/podcasts/PodcastParts';

const FEATURES = new Set<string>([
  FEATURE_IDS.comics,
  FEATURE_IDS.podcasts,
  FEATURE_IDS.issues,
]);

const COMIC_LIBRARIES: readonly ComicLibrary[] = [
  { sourceId: 'komga', id: 'lib-1', name: 'Main Comics' },
  { sourceId: 'komga', id: 'lib-2', name: 'Manga' },
];

const COMIC_SERIES_1: ComicSeries = {
  sourceId: 'komga',
  id: 'series-1',
  libraryId: 'lib-1',
  title: 'Saga',
  summary: 'Space opera.',
  publisher: 'Image',
  status: 'ONGOING',
  genres: ['Sci-Fi'],
  authors: ['Brian K. Vaughan'],
  bookCount: 2,
  coverUrl: '/api/comics/komga/series-1/cover',
};

const COMIC_SERIES_2: ComicSeries = {
  sourceId: 'komga',
  id: 'series-2',
  libraryId: 'lib-2',
  title: 'Akira',
  summary: 'Neo-Tokyo.',
  publisher: 'Kodansha',
  status: 'ENDED',
  genres: ['Sci-Fi'],
  authors: ['Katsuhiro Otomo'],
  bookCount: 6,
  coverUrl: '/api/comics/komga/series-2/cover',
};

const COMIC_BOOK_1: ComicBook = {
  id: 'book-1',
  title: 'Saga #1',
  number: '1',
  pageCount: 44,
  sizeBytes: 12_000_000,
  fileType: 'CBZ',
  coverUrl: '/api/comics/komga/books/book-1/cover',
  downloadUrl: '/api/comics/komga/books/book-1/download',
};

const COMIC_BOOK_2: ComicBook = {
  id: 'book-2',
  title: 'Saga #2',
  number: '2',
  pageCount: 24,
  sizeBytes: 9_000_000,
  fileType: 'CBZ',
  coverUrl: '/api/comics/komga/books/book-2/cover',
  downloadUrl: '/api/comics/komga/books/book-2/download',
};

const COMIC_GENRES: readonly LibraryGenre[] = [
  { name: 'Sci-Fi', itemCount: 2, format: 'comic' },
];

const COMIC_GENRE_ITEMS: readonly LibraryGenreItem[] = [
  {
    externalId: 'komga:series-1',
    title: 'Saga',
    authors: ['Brian K. Vaughan'],
    coverUrl: '/api/comics/komga/series-1/cover',
    format: 'comic',
  },
];

const PODCAST_1: PodcastSummary = {
  sourceId: 'audiobookshelf',
  id: 'pod-1',
  title: 'Hardcore History',
  author: 'Dan Carlin',
  description: 'Deep dives into history.',
  episodeCount: 68,
  genres: ['History'],
  coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
};

const PODCAST_2: PodcastSummary = {
  sourceId: 'audiobookshelf',
  id: 'pod-2',
  title: '99% Invisible',
  author: 'Roman Mars',
  description: 'Design and architecture.',
  episodeCount: 500,
  genres: ['Design'],
  coverUrl: '/api/podcasts/audiobookshelf/pod-2/cover',
};

const PODCAST_EPISODE_1: PodcastEpisode = {
  id: 'ep-99',
  title: 'Twilight of the Aesir',
  description: 'Viking age.',
  publishedAt: '2026-02-15T12:00:00.000Z',
  durationSeconds: 14400,
  sizeBytes: 120 * 1024 * 1024,
  season: null,
  episode: '68',
  downloadUrl: '/api/podcasts/audiobookshelf/pod-1/episodes/ep-99/download',
};

const PODCAST_GENRES: readonly LibraryGenre[] = [
  { name: 'History', itemCount: 1, format: 'podcast' },
];

const PODCAST_GENRE_ITEMS: readonly LibraryGenreItem[] = [
  {
    externalId: 'audiobookshelf:pod-1',
    title: 'Hardcore History',
    authors: ['Dan Carlin'],
    coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
    format: 'podcast',
  },
];

function renderWithActions(
  node: JSX.Element,
  initialSavedItems: readonly SavedItem[] = [],
) {
  return renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={initialSavedItems}
        initialQuotas={[]}
        skipFetch
      >
        {node}
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

describe('ComicsView interactions', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('browses comics, filters by search and library, opens series with issue download links, and toggles save', async () => {
    const savedComicRecord: SavedItem = {
      kind: 'comic',
      itemId: 'komga:series-1',
      title: 'Saga',
      authors: ['Brian K. Vaughan'],
      coverUrl: '/api/comics/komga/series-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const { calls } = stubFetch({
      'GET /api/comics?limit=24': {
        configured: true,
        items: [COMIC_SERIES_1],
        hasMore: false,
        libraries: COMIC_LIBRARIES,
      },
      'GET /api/comics?limit=24&library=komga%3Alib-2': {
        configured: true,
        items: [COMIC_SERIES_2],
        hasMore: false,
        libraries: COMIC_LIBRARIES,
      },
      'GET /api/comics?q=saga&limit=24': {
        configured: true,
        items: [COMIC_SERIES_1],
        hasMore: false,
        libraries: COMIC_LIBRARIES,
      },
      'GET /api/comics/komga/series-1?limit=50': {
        series: COMIC_SERIES_1,
        books: [COMIC_BOOK_1, COMIC_BOOK_2],
        totalBooks: 2,
        hasMore: false,
      },
      'GET /api/library/items/komga/series-1': {
        format: 'comic',
        sourceId: 'komga',
        item: { ...COMIC_SERIES_1, books: [COMIC_BOOK_1, COMIC_BOOK_2], totalBooks: 2 },
      },
      'GET /api/saved': { items: [] },
      'PUT /api/saved': { items: [savedComicRecord] },
      'DELETE /api/saved/comic/komga%3Aseries-1': { items: [] },
      'GET /api/onboarding/cards?placement=comics': { cards: [] },
    });

    const { user } = renderWithActions(<ComicsView userId={1} csrfToken="csrf-1" />);

    expect(await screen.findByRole('button', { name: 'Saga' })).toBeTruthy();

    // Filter by library select
    const libSelect = screen.getByRole('combobox', { name: 'Library' });
    await user.selectOptions(libSelect, 'komga:lib-2');
    expect(await screen.findByRole('button', { name: 'Akira' })).toBeTruthy();

    // Reset library filter and search
    await user.selectOptions(libSelect, '');
    const searchInput = screen.getByRole('searchbox', { name: 'Search comics' });
    await user.type(searchInput, 'saga');
    expect(await screen.findByRole('button', { name: 'Saga' })).toBeTruthy();

    // Open series detail modal
    await user.click(screen.getByRole('button', { name: 'Saga' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'Saga' })).toBeTruthy();

    // Download link per issue
    const dl1 = await within(dialog).findByRole('link', { name: 'Download Saga #1' });
    expect(dl1.getAttribute('href')).toBe('/api/comics/komga/books/book-1/download');
    const dl2 = within(dialog).getByRole('link', { name: 'Download Saga #2' });
    expect(dl2.getAttribute('href')).toBe('/api/comics/komga/books/book-2/download');

    // Save toggle (PUT then DELETE)
    await user.click(within(dialog).getByRole('button', { name: 'Save comic' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/saved')).toBe(true);
    });
    const unsaveBtn = await within(dialog).findByRole('button', { name: 'Remove from saved' });
    await user.click(unsaveBtn);
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'DELETE' && c.path === '/api/saved/comic/komga%3Aseries-1'),
      ).toBe(true);
    });
  });

  it('saves a series with 25 creators by sending only the first 20', async () => {
    const series: ComicSeries = {
      ...COMIC_SERIES_1,
      authors: Array.from({ length: 25 }, (_, i) => `Creator ${i + 1}`),
    };
    const { calls } = stubFetch({
      'GET /api/library/items/komga/series-1': {
        format: 'comic',
        sourceId: 'komga',
        item: { ...series, books: [COMIC_BOOK_1], totalBooks: 1 },
      },
      'PUT /api/saved': { items: [] },
    });

    const { user } = renderWithActions(
      <ComicSeriesDetailModal
        series={series}
        books={[COMIC_BOOK_1]}
        totalBooks={1}
        loading={false}
        error={null}
        hasMore={false}
        onLoadMore={vi.fn()}
        onClose={vi.fn()}
        csrfToken="csrf-1"
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Save comic' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.method === 'PUT');
    const body = SaveItemRequestSchema.parse(JSON.parse(String(put?.init?.body)));
    expect(body.authors).toEqual(series.authors.slice(0, 20));
  });

  it('opens Saved comics grid and Genres tab and opens a series from each', async () => {
    const savedComicRecord: SavedItem = {
      kind: 'comic',
      itemId: 'komga:series-1',
      title: 'Saga',
      authors: ['Brian K. Vaughan'],
      coverUrl: '/api/comics/komga/series-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const { calls } = stubFetch({
      'GET /api/comics?limit=24': {
        configured: true,
        items: [COMIC_SERIES_1],
        hasMore: false,
        libraries: [],
      },
      'GET /api/comics/komga/series-1?limit=50': {
        series: COMIC_SERIES_1,
        books: [COMIC_BOOK_1],
        totalBooks: 1,
        hasMore: false,
      },
      'GET /api/library/items/komga/series-1': {
        format: 'comic',
        sourceId: 'komga',
        item: { ...COMIC_SERIES_1, books: [COMIC_BOOK_1], totalBooks: 1 },
      },
      'GET /api/saved': { items: [savedComicRecord] },
      'GET /api/library/genres': { genres: COMIC_GENRES },
      'GET /api/library/genres/Sci-Fi': { genre: 'Sci-Fi', items: COMIC_GENRE_ITEMS },
      'GET /api/onboarding/cards?placement=comics': { cards: [] },
    });

    const { user } = renderWithActions(<ComicsView userId={1} csrfToken="csrf-1" />, [
      savedComicRecord,
    ]);
    await screen.findByRole('button', { name: 'Saga' });

    await user.click(await screen.findByRole('button', { name: 'Saved (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Saga' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'Saga' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Close series details' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Genres' }));
    await user.click(await screen.findByRole('button', { name: 'Browse Sci-Fi (2)' }));
    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'GET' && c.path === '/api/library/genres/Sci-Fi'),
      ).toBe(true);
    });
    await user.click(await screen.findByRole('button', { name: 'Saga' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('shows an error alert when loading comics fails', async () => {
    stubFetch({
      'GET /api/comics?limit=24': errorResponse(502, 'Komga offline'),
      'GET /api/saved': { items: [] },
      'GET /api/onboarding/cards?placement=comics': { cards: [] },
    });

    renderWithActions(<ComicsView userId={1} csrfToken="csrf-1" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Komga offline');
  });

  it('supports SavedComicsGrid and ComicSeriesDetailModal directly', async () => {
    const savedComicRecord: SavedItem = {
      kind: 'comic',
      itemId: 'komga:series-1',
      title: 'Saga',
      authors: ['Brian K. Vaughan'],
      coverUrl: '/api/comics/komga/series-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    stubFetch({
      'GET /api/library/items/komga/series-1': {
        format: 'comic',
        sourceId: 'komga',
        item: { ...COMIC_SERIES_1, books: [COMIC_BOOK_1], totalBooks: 1 },
      },
    });
    const onOpen = vi.fn();
    const { user, unmount } = renderWithActions(
      <SavedComicsGrid items={[savedComicRecord]} onOpen={onOpen} />,
    );
    await user.click(screen.getByRole('button', { name: 'Saga' }));
    expect(onOpen).toHaveBeenCalledWith(savedComicRecord);
    unmount();

    const onClose = vi.fn();
    const { user: modalUser } = renderWithActions(
      <ComicSeriesDetailModal
        series={COMIC_SERIES_1}
        books={[COMIC_BOOK_1]}
        totalBooks={1}
        loading={false}
        error={null}
        hasMore={false}
        onLoadMore={vi.fn()}
        onClose={onClose}
        csrfToken="csrf-1"
      />,
    );
    await modalUser.click(screen.getByRole('button', { name: 'Close series details' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('PodcastsView interactions', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('browses podcasts, searches, opens podcast with episode download links, and toggles save', async () => {
    const savedPodcastRecord: SavedItem = {
      kind: 'podcast',
      itemId: 'audiobookshelf:pod-1',
      title: 'Hardcore History',
      authors: ['Dan Carlin'],
      coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const { calls } = stubFetch({
      'GET /api/podcasts?limit=24': {
        configured: true,
        items: [PODCAST_1, PODCAST_2],
        hasMore: false,
      },
      'GET /api/podcasts?q=hardcore&limit=24': {
        configured: true,
        items: [PODCAST_1],
        hasMore: false,
      },
      'GET /api/podcasts/audiobookshelf/pod-1?limit=25': {
        podcast: PODCAST_1,
        episodes: [PODCAST_EPISODE_1],
        totalEpisodes: 68,
        hasMore: false,
      },
      'GET /api/saved': { items: [] },
      'PUT /api/saved': { items: [savedPodcastRecord] },
      'DELETE /api/saved/podcast/audiobookshelf%3Apod-1': { items: [] },
      'GET /api/onboarding/cards?placement=podcasts': { cards: [] },
    });

    const { user } = renderWithActions(<PodcastsView userId={1} csrfToken="csrf-1" />);

    expect(await screen.findByRole('button', { name: 'Hardcore History' })).toBeTruthy();

    const searchInput = screen.getByRole('searchbox', { name: 'Search podcasts' });
    await user.type(searchInput, 'hardcore');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '99% Invisible' })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Hardcore History' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { level: 3, name: 'Hardcore History' }),
    ).toBeTruthy();

    const epDownload = await within(dialog).findByRole('link', {
      name: 'Download Twilight of the Aesir',
    });
    expect(epDownload.getAttribute('href')).toBe(
      '/api/podcasts/audiobookshelf/pod-1/episodes/ep-99/download',
    );

    await user.click(within(dialog).getByRole('button', { name: 'Save podcast' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PUT' && c.path === '/api/saved')).toBe(true);
    });
    const unsaveBtn = await within(dialog).findByRole('button', { name: 'Remove from saved' });
    await user.click(unsaveBtn);
    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'DELETE' && c.path === '/api/saved/podcast/audiobookshelf%3Apod-1',
        ),
      ).toBe(true);
    });
  });

  it('opens Saved podcasts grid and Genres tab and opens a podcast from each', async () => {
    const savedPodcastRecord: SavedItem = {
      kind: 'podcast',
      itemId: 'audiobookshelf:pod-1',
      title: 'Hardcore History',
      authors: ['Dan Carlin'],
      coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    stubFetch({
      'GET /api/podcasts?limit=24': {
        configured: true,
        items: [PODCAST_1],
        hasMore: false,
      },
      'GET /api/podcasts/audiobookshelf/pod-1?limit=25': {
        podcast: PODCAST_1,
        episodes: [PODCAST_EPISODE_1],
        totalEpisodes: 68,
        hasMore: false,
      },
      'GET /api/saved': { items: [savedPodcastRecord] },
      'GET /api/library/genres': { genres: PODCAST_GENRES },
      'GET /api/library/genres/History': { genre: 'History', items: PODCAST_GENRE_ITEMS },
      'GET /api/onboarding/cards?placement=podcasts': { cards: [] },
    });

    const { user } = renderWithActions(<PodcastsView userId={1} csrfToken="csrf-1" />, [
      savedPodcastRecord,
    ]);
    await screen.findByRole('button', { name: 'Hardcore History' });

    await user.click(await screen.findByRole('button', { name: 'Saved (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Hardcore History' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Close podcast details' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Genres' }));
    await user.click(await screen.findByRole('button', { name: 'Browse History (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Hardcore History' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('supports SavedPodcastsGrid and PodcastDetailModal directly', async () => {
    const savedPodcastRecord: SavedItem = {
      kind: 'podcast',
      itemId: 'audiobookshelf:pod-1',
      title: 'Hardcore History',
      authors: ['Dan Carlin'],
      coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const onOpen = vi.fn();
    const { user, unmount } = renderWithActions(
      <SavedPodcastsGrid items={[savedPodcastRecord]} onOpen={onOpen} />,
    );
    await user.click(screen.getByRole('button', { name: 'Hardcore History' }));
    expect(onOpen).toHaveBeenCalledWith(savedPodcastRecord);
    unmount();

    const onClose = vi.fn();
    const { user: modalUser } = renderWithActions(
      <PodcastDetailModal
        podcast={PODCAST_1}
        episodes={[PODCAST_EPISODE_1]}
        totalEpisodes={68}
        loading={false}
        error={null}
        hasMore={false}
        onLoadMore={vi.fn()}
        onClose={onClose}
        csrfToken="csrf-1"
      />,
    );
    await modalUser.click(screen.getByRole('button', { name: 'Close podcast details' }));
    expect(onClose).toHaveBeenCalled();
  });
});
