import { EMPTY_TITLE_LINKS, EMPTY_WATCHLIST } from '../emptyApis';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type ComicBook,
  type ComicSeries,
  type LibraryGenre,
  type LibraryGenreItem,
  type PodcastEpisode,
  type PodcastSummary,
  type SavedItem,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { ToastProvider } from '../../components/ui';
import { ComicSeriesDetailModal } from '../../components/views/comics/ComicParts';
import { PodcastDetailModal } from '../../components/views/podcasts/PodcastParts';
import { SavedComicsGrid } from '../../components/views/ComicsView';
import { SavedPodcastsGrid } from '../../components/views/PodcastsView';
import { LibraryGenresPanel } from '../../components/views/LibraryGenresPanel';
import {
  TitleActionsProvider,
  comicBookActionTarget,
  comicSeriesActionTarget,
  createDefaultTitleActionRegistry,
  libraryAdapter,
  podcastActionTarget,
  podcastEpisodeActionTarget,
  type TitleActionContext,
} from '../index';

const KOMGA_SERIES: ComicSeries = {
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

const KAVITA_SERIES: ComicSeries = {
  ...KOMGA_SERIES,
  sourceId: 'kavita',
  id: 'series-9',
  title: 'Monstress',
  authors: ['Marjorie Liu'],
  publisher: 'Image',
};

const COMIC_BOOK: ComicBook = {
  id: 'book-1',
  title: 'Saga Vol. 1',
  number: '1',
  pageCount: 160,
  sizeBytes: 40_000_000,
  fileType: 'CBZ',
  coverUrl: '/api/comics/komga/series-1/books/book-1/cover',
  downloadUrl: '/api/comics/komga/series-1/books/book-1/download',
};

const PODCAST_SHOW: PodcastSummary = {
  sourceId: 'audiobookshelf',
  id: 'pod-1',
  title: 'Hardcore History',
  author: 'Dan Carlin',
  description: 'Deep dives into history.',
  episodeCount: 68,
  genres: ['History'],
  coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
};

const PODCAST_EPISODE: PodcastEpisode = {
  id: 'ep-1',
  title: 'Twilight of the Aesir',
  description: 'Viking age.',
  publishedAt: '2026-02-15T12:00:00.000Z',
  durationSeconds: 14400,
  sizeBytes: 120 * 1024 * 1024,
  season: null,
  episode: '68',
  downloadUrl: '/api/podcasts/audiobookshelf/pod-1/episodes/ep-1/download',
};

function makeContext(overrides: Partial<TitleActionContext> = {}): TitleActionContext {
  return {
    csrfToken: 'csrf-token',
    userId: 1,
    isAdmin: false,
    featureAvailable: () => true,
    saved: {
      items: [],
      isSaved: () => false,
      isBusy: () => false,
      toggle: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    },
    ereaders: {
      smtpConfigured: false,
      devices: [],
      send: vi.fn().mockResolvedValue({ ok: true }),
    },
    quotas: {
      groups: [],
      get: () => null,
      refresh: vi.fn().mockResolvedValue(undefined),
    },
    issueProviders: [],
    titleLinks: EMPTY_TITLE_LINKS,
    watchlist: EMPTY_WATCHLIST,
    mediaBackend: null,
    openDetail: vi.fn(),
    navigate: vi.fn(),
    toast: {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    },
    openReportIssue: vi.fn(),
    ...overrides,
  };
}

describe('libraryAdapter', () => {
  it('is auto-registered in createDefaultTitleActionRegistry', () => {
    const registry = createDefaultTitleActionRegistry();
    const ctx = makeContext();
    const actions = registry.resolve(comicSeriesActionTarget(KOMGA_SERIES), 'window', ctx);
    expect(actions.map((a) => a.id)).toEqual(['save', 'report-issue', 'copy-link']);
  });

  it('resolves save and report-issue for any registered comic source without open-in-app', async () => {
    for (const series of [KOMGA_SERIES, KAVITA_SERIES]) {
      const target = comicSeriesActionTarget(series);
      expect(libraryAdapter.matches(target)).toBe(true);

      const toggle = vi.fn().mockResolvedValue(undefined);
      const openReportIssue = vi.fn();
      const ctx = makeContext({
        saved: {
          items: [],
          isSaved: (kind, id) => kind === 'comic' && id === `${series.sourceId}:${series.id}`,
          isBusy: () => false,
          toggle,
          remove: vi.fn().mockResolvedValue(undefined),
        },
        openReportIssue,
      });

      const headerItems = libraryAdapter.resolve(target, ctx);
      expect(headerItems.map((i) => i.id)).toEqual(['save', 'report-issue']);
      expect(headerItems.some((i) => i.id === 'open-in-app')).toBe(false);

      const save = headerItems[0]!;
      expect(save.active).toBe(true);
      expect(save.label).toBe('Saved');
      expect(save.availability).toEqual({ state: 'enabled' });
      await save.onRun?.();
      expect(toggle).toHaveBeenCalledWith({
        kind: 'comic',
        itemId: `${series.sourceId}:${series.id}`,
        title: series.title,
        authors: series.authors,
        coverUrl: series.coverUrl,
      });

      const report = headerItems[1]!;
      report.onRun?.();
      expect(openReportIssue).toHaveBeenCalledWith({
        provider: 'books',
        target: {
          kind: 'comic',
          id: `${series.sourceId}:${series.id}`,
          title: series.title,
          subtitle: series.authors[0],
          posterUrl: series.coverUrl,
        },
      });
    }
  });

  it('disables save with reason when unauthenticated and hides report-issue without csrf/feature', () => {
    const target = comicSeriesActionTarget(KOMGA_SERIES);
    const items = libraryAdapter.resolve(target, makeContext({ csrfToken: null }));
    expect(items.map((i) => i.id)).toEqual(['save']);
    expect(items[0]?.availability).toEqual({
      state: 'disabled',
      reason: 'Sign in required to save items',
    });

    const noIssues = libraryAdapter.resolve(
      target,
      makeContext({ featureAvailable: (id) => id !== 'issues' }),
    );
    expect(noIssues.map((i) => i.id)).toEqual(['save']);
  });

  it('resolves download (disabled-with-reason when unsafe) and report-issue for comic books', () => {
    const safeItems = libraryAdapter.resolve(
      comicBookActionTarget(COMIC_BOOK, KOMGA_SERIES),
      makeContext(),
    );
    expect(safeItems.map((i) => i.id)).toEqual(['download', 'report-issue']);
    expect(safeItems[0]?.availability).toEqual({ state: 'enabled' });
    expect(safeItems[0]?.href).toBe(COMIC_BOOK.downloadUrl);

    const unsafeBook: ComicBook = { ...COMIC_BOOK, downloadUrl: 'javascript:alert(1)' };
    const unsafeItems = libraryAdapter.resolve(
      comicBookActionTarget(unsafeBook, KOMGA_SERIES),
      makeContext(),
    );
    expect(unsafeItems[0]?.availability).toEqual({
      state: 'disabled',
      reason: 'Download unavailable',
    });
  });

  it('resolves save and report-issue for podcast shows without open-in-app', async () => {
    const target = podcastActionTarget(PODCAST_SHOW);
    expect(libraryAdapter.matches(target)).toBe(true);

    const toggle = vi.fn().mockResolvedValue(undefined);
    const openReportIssue = vi.fn();
    const ctx = makeContext({
      saved: {
        items: [],
        isSaved: () => false,
        isBusy: () => false,
        toggle,
        remove: vi.fn().mockResolvedValue(undefined),
      },
      openReportIssue,
    });

    const items = libraryAdapter.resolve(target, ctx);
    expect(items.map((i) => i.id)).toEqual(['save', 'report-issue']);
    expect(items.some((i) => i.id === 'open-in-app')).toBe(false);

    await items[0]?.onRun?.();
    expect(toggle).toHaveBeenCalledWith({
      kind: 'podcast',
      itemId: 'audiobookshelf:pod-1',
      title: 'Hardcore History',
      authors: ['Dan Carlin'],
      coverUrl: PODCAST_SHOW.coverUrl,
    });

    items[1]?.onRun?.();
    expect(openReportIssue).toHaveBeenCalledWith({
      provider: 'books',
      target: {
        kind: 'podcast',
        id: 'audiobookshelf:pod-1',
        title: 'Hardcore History',
        subtitle: 'Dan Carlin',
        posterUrl: PODCAST_SHOW.coverUrl,
      },
    });
  });

  it('resolves download (disabled-with-reason when unsafe) and report-issue for podcast episodes', () => {
    const safeItems = libraryAdapter.resolve(
      podcastEpisodeActionTarget(PODCAST_EPISODE, PODCAST_SHOW),
      makeContext(),
    );
    expect(safeItems.map((i) => i.id)).toEqual(['download', 'report-issue']);
    expect(safeItems[0]?.availability).toEqual({ state: 'enabled' });
    expect(safeItems[0]?.href).toBe(PODCAST_EPISODE.downloadUrl);

    const unsafeEpisode: PodcastEpisode = { ...PODCAST_EPISODE, downloadUrl: 'data:text/plain,bad' };
    const unsafeItems = libraryAdapter.resolve(
      podcastEpisodeActionTarget(unsafeEpisode, PODCAST_SHOW),
      makeContext(),
    );
    expect(unsafeItems[0]?.availability).toEqual({
      state: 'disabled',
      reason: 'Download unavailable',
    });
  });
});

describe('Comics & Podcasts windows and cards on shared title-actions', () => {
  it('ComicSeriesDetailModal renders TitleActionHeader and LibraryFormatsPanel', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set([FEATURE_IDS.comics, FEATURE_IDS.podcasts, FEATURE_IDS.issues])}>
        <ToastProvider>
          <TitleActionsProvider
            csrfToken="csrf"
            userId={1}
            isAdmin={false}
            navigate={vi.fn()}
            skipFetch
          >
            <ComicSeriesDetailModal
              series={KOMGA_SERIES}
              books={[COMIC_BOOK]}
              totalBooks={1}
              loading={false}
              error={null}
              hasMore={false}
              onLoadMore={vi.fn()}
              onClose={vi.fn()}
            />
          </TitleActionsProvider>
        </ToastProvider>
      </FeaturesProvider>,
    );
    expect(html).toContain('aria-label="Formats"');
    expect(html).toContain('data-library-format="comic"');
    expect(html).toContain('aria-label="Save comic"');
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('aria-label="Download Saga Vol. 1"');
  });

  it('PodcastDetailModal renders TitleActionHeader and episode RowActions', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set([FEATURE_IDS.comics, FEATURE_IDS.podcasts, FEATURE_IDS.issues])}>
        <ToastProvider>
          <TitleActionsProvider
            csrfToken="csrf"
            userId={1}
            isAdmin={false}
            navigate={vi.fn()}
            skipFetch
          >
            <PodcastDetailModal
              podcast={PODCAST_SHOW}
              episodes={[PODCAST_EPISODE]}
              totalEpisodes={1}
              loading={false}
              error={null}
              hasMore={false}
              onLoadMore={vi.fn()}
              onClose={vi.fn()}
            />
          </TitleActionsProvider>
        </ToastProvider>
      </FeaturesProvider>,
    );
    expect(html).toContain('aria-label="Save podcast"');
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('aria-label="Download Twilight of the Aesir"');
  });

  it('SavedComicsGrid, SavedPodcastsGrid, and LibraryGenresPanel cards have onOpen click handlers', () => {
    const savedComic: SavedItem = {
      kind: 'comic',
      itemId: 'komga:series-1',
      title: 'Saga',
      authors: ['Brian K. Vaughan'],
      coverUrl: '/api/comics/komga/series-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const savedPodcast: SavedItem = {
      kind: 'podcast',
      itemId: 'audiobookshelf:pod-1',
      title: 'Hardcore History',
      authors: ['Dan Carlin'],
      coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
      savedAt: '2026-02-15T00:00:00.000Z',
    };
    const genres: LibraryGenre[] = [{ name: 'Sci-Fi', itemCount: 1, format: 'comic' }];
    const genreItems: LibraryGenreItem[] = [
      {
        externalId: 'komga:series-1',
        title: 'Saga',
        authors: ['Brian K. Vaughan'],
        coverUrl: '/api/comics/komga/series-1/cover',
        format: 'comic',
      },
    ];

    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set([FEATURE_IDS.comics, FEATURE_IDS.podcasts, FEATURE_IDS.issues])}>
        <ToastProvider>
          <TitleActionsProvider
            csrfToken="csrf"
            userId={1}
            isAdmin={false}
            navigate={vi.fn()}
            initialSavedItems={[savedComic, savedPodcast]}
            skipFetch
          >
            <SavedComicsGrid items={[savedComic]} onOpen={vi.fn()} />
            <SavedPodcastsGrid items={[savedPodcast]} onOpen={vi.fn()} />
            <LibraryGenresPanel
              format="comic"
              genres={genres}
              loading={false}
              error={null}
              selectedGenre="Sci-Fi"
              items={genreItems}
              itemsLoading={false}
              itemsError={null}
              onSelectGenre={vi.fn()}
              onBack={vi.fn()}
              onOpenItem={vi.fn()}
            />
          </TitleActionsProvider>
        </ToastProvider>
      </FeaturesProvider>,
    );

    // Every ArtCard with onOpen renders an interactive button wrapper with aria-label={title} and no card tools
    expect(html.match(/aria-label="Saga"/g)?.length).toBe(2);
    expect(html).toContain('aria-label="Hardcore History"');
    expect(html).not.toContain('data-art-zone="tools"');
    expect(html).not.toContain('data-art-zone="menu"');
  });
});
