import { renderToStaticMarkup } from 'react-dom/server';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  Clapperboard,
  Download,
  ExternalLink,
  Link,
  Pencil,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type AudiobookItem,
  type BookDiscoverItem,
  type BookItem,
  type ComicSeries,
  type EreaderDevice,
  type MusicDetailResponse,
  type MusicLibraryAlbum,
  type MusicLibraryArtist,
  type PodcastSummary,
  type QuotaGroup,
  type RecentRequestItem,
  type SeerrMediaDetail,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { ListRow, OverflowMenu } from '../../components/ui';
import {
  AudiobookDetailModal,
  BookDetailModal,
  BookRequestModal,
  ReportIssueButton,
  ReportIssueModal,
} from '../../components/media';
import { FormatRow } from '../../components/media/libraryFormats/FormatRow';
import { ComicSeriesDetailModal } from '../../components/views/comics/ComicParts';
import { PodcastDetailModal } from '../../components/views/podcasts/PodcastParts';
import {
  MusicLibraryAlbumModal,
  MusicLibraryArtistModal,
} from '../../components/views/musicLibrary/MusicLibraryParts';
import { MusicDetailModal } from '../../components/views/requests/MusicDetailModal';
import { RequestDetailModal } from '../../components/views/requests/RequestDetailModal';
import { SeerrMediaDetailModal } from '../../components/views/requests/SeerrMediaDetailModal';
import {
  RowActions,
  TitleActionsProvider,
  TitleToolRow,
  bookActionTarget,
  booksAdapter,
  buildWindowToolRows,
  comicSeriesActionTarget,
  createDefaultTitleActionRegistry,
  createTitleActionRegistry,
  isOwnRequestInContext,
  isRecordOwnedByViewer,
  isViewerOwnRequest,
  libraryAdapter,
  mediaAdapter,
  musicAdapter,
  musicDetailActionTarget,
  reportIssueAdapter,
  requestRowActionTarget,
  requestRowAdapter,
  seerrMediaActionTarget,
  type TitleActionAdapter,
  type TitleActionTarget,
} from '../index';

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** Extracts the Modal header markup (everything before `.modal-body-scroll`). */
function modalHeaderSlice(html: string): string {
  const bodyIdx = html.indexOf('modal-body-scroll');
  return bodyIdx === -1 ? '' : html.slice(0, bodyIdx);
}

const fakeTarget: TitleActionTarget = {
  integration: 'fakeflix',
  kind: 'reel',
  id: 'reel-9',
  title: 'Neon Tape',
  subtitle: '1984',
  payload: { watchUrl: 'https://fakeflix.example/watch/reel-9' },
};

const fakeIntegrationAdapter: TitleActionAdapter = {
  id: 'fakeflix',
  matches: (target) => target.integration === 'fakeflix',
  resolve: (target, ctx) => [
    {
      id: 'save',
      label: 'Save',
      ariaLabel: 'Save Neon Tape',
      icon: Bookmark,
      active: ctx.saved.isSaved('fakeflix', target.id),
      availability: { state: 'enabled' },
      surfaces: ['window', 'row-tools'],
      priority: 10,
      onRun: vi.fn(),
    },
    {
      id: 'open-in-app',
      label: 'Open in Fakeflix',
      ariaLabel: 'Open in Fakeflix',
      icon: ExternalLink,
      href: 'https://fakeflix.example/watch/reel-9',
      external: true,
      availability: { state: 'enabled' },
      surfaces: ['window', 'row-tools'],
      priority: 5,
    },
  ],
};

function renderWithProvider(
  node: JSX.Element,
  options: {
    readonly registry?: ReturnType<typeof createTitleActionRegistry>;
    readonly features?: ReadonlySet<string>;
    readonly quotas?: readonly QuotaGroup[];
    readonly ereaders?: {
      readonly smtpConfigured: boolean;
      readonly devices: readonly EreaderDevice[];
    };
    readonly saved?: readonly {
      readonly kind: string;
      readonly itemId: string;
      readonly title: string;
      readonly authors: string[];
      readonly coverUrl: string | null;
      readonly savedAt: string;
    }[];
  } = {},
): string {
  const features =
    options.features ??
    new Set([
      FEATURE_IDS.issues,
      FEATURE_IDS.moviesTv,
      FEATURE_IDS.books,
      FEATURE_IDS.audiobooks,
      FEATURE_IDS.ereaderDelivery,
      FEATURE_IDS.music,
      FEATURE_IDS.musicLibrary,
      FEATURE_IDS.comics,
      FEATURE_IDS.podcasts,
    ]);
  return renderToStaticMarkup(
    <FeaturesProvider available={features}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        registry={options.registry}
        initialQuotas={options.quotas ?? []}
        initialSavedItems={options.saved ?? []}
        initialIssueProviders={[]}
        initialEreaders={options.ereaders ?? { smtpConfigured: false, devices: [] }}
        skipFetch
      >
        {node}
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

describe('Fake integration adapter across window and row surfaces', () => {
  it('renders save and open-in-app in TitleToolRow and RowActions in canonical order with no menus', () => {
    const registry = createTitleActionRegistry();
    registry.register(fakeIntegrationAdapter);

    // 1. TitleToolRow: Row 2 icon-only keys (Save pressed/amber before Open in Fakeflix) with full aria-label & title
    const windowHtml = renderWithProvider(<TitleToolRow target={fakeTarget} />, {
      registry,
      saved: [
        {
          kind: 'fakeflix',
          itemId: 'reel-9',
          title: 'Neon Tape',
          authors: [],
          coverUrl: null,
          savedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    expect(windowHtml).toContain('data-action-surface="window"');
    expect(windowHtml).toContain('data-tool-row="tools"');
    expect(windowHtml).not.toContain('data-tool-row="primary"');
    expect(windowHtml).toContain('aria-label="Save Neon Tape"');
    expect(windowHtml).toContain('title="Save Neon Tape"');
    expect(windowHtml).toContain('aria-pressed="true"');
    expect(windowHtml).toContain('text-amber');
    expect(windowHtml).toContain('h-9 w-9');
    expect(windowHtml).toContain('<a ');
    expect(windowHtml).toContain('href="https://fakeflix.example/watch/reel-9"');
    expect(windowHtml).toContain('target="_blank"');
    expect(windowHtml).toContain('rel="noopener noreferrer"');
    expect(windowHtml).toContain('aria-label="Open in Fakeflix"');
    expect(windowHtml).toContain('title="Open in Fakeflix"');
    expect(windowHtml).not.toContain('aria-haspopup="menu"');
    expect(windowHtml.indexOf('Save Neon Tape')).toBeLessThan(windowHtml.indexOf('Open in Fakeflix'));

    // 2. RowActions inside ListRow: same relative order (Save before Open in Fakeflix)
    const rowHtml = renderWithProvider(
      <ListRow title={fakeTarget.title} tools={<RowActions target={fakeTarget} />} />,
      { registry },
    );
    expect(rowHtml).toContain('href="https://fakeflix.example/watch/reel-9"');
    expect(rowHtml).toContain('aria-label="Save Neon Tape"');
    expect(rowHtml.indexOf('Save Neon Tape')).toBeLessThan(rowHtml.indexOf('Open in Fakeflix'));
  });
});

describe('Renderer semantics: disabled-with-reason, busy, unsafe href, quota badge, canonical order', () => {
  it('renders disabled-with-reason (title + sr-only + aria-describedby), busy spinner, and blocks unsafe href', () => {
    const registry = createTitleActionRegistry();
    registry.register({
      id: 'states-adapter',
      matches: () => true,
      resolve: () => [
        {
          id: 'request',
          label: 'Request',
          icon: Plus,
          availability: { state: 'disabled', reason: 'Quota reached (0/5 left)' },
          surfaces: ['window'],
          priority: 10,
          quota: { integration: 'fakeflix', kind: 'reel' },
        },
        {
          id: 'save',
          label: 'Save',
          icon: Bookmark,
          busy: true,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          priority: 10,
          onRun: vi.fn(),
        },
        {
          id: 'open-in-app',
          label: 'Unsafe Link',
          icon: ExternalLink,
          href: 'javascript:alert(1)',
          availability: { state: 'enabled' },
          surfaces: ['window'],
          priority: 5,
        },
      ],
    });

    const quotas: QuotaGroup[] = [
      {
        integration: 'fakeflix',
        label: 'Fakeflix',
        source: 'local',
        buckets: [
          {
            kind: 'reel',
            label: 'Reels',
            bucket: { limit: 5, days: 7, used: 5, remaining: 0, restricted: true },
          },
        ],
      },
    ];

    const html = renderWithProvider(<TitleToolRow target={fakeTarget} />, {
      registry,
      quotas,
    });
    expect(html).toContain('disabled=""');
    expect(html).toContain('title="Quota reached (0/5 left)"');
    expect(html).toContain('class="sr-only"');
    expect(html).toContain('aria-describedby="');
    expect(html).toContain('0/5 left');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('animate-spin');
    // Unsafe href must NOT render an <a> tag; renders disabled button with reason
    expect(html).not.toContain('javascript:alert');
    expect(html).not.toContain('<a ');
    expect(html).toContain('title="Link unavailable"');
  });

  it('collapses request-group actions into a split button in Row 1 and orders Row 2 icon tools identically to RowActions', () => {
    const registry = createTitleActionRegistry();
    registry.register({
      id: 'order-adapter',
      matches: () => true,
      resolve: () => [
        {
          id: 'copy-link',
          label: 'Copy link',
          icon: Link,
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 1,
          onRun: vi.fn(),
        },
        {
          id: 'trailer',
          label: 'Watch trailer',
          icon: Play,
          href: 'https://fakeflix.example/trailer',
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 1,
        },
        {
          id: 'open-in-app',
          label: 'Open in Fakeflix',
          icon: ExternalLink,
          href: 'https://fakeflix.example/reel-9',
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 1,
        },
        {
          id: 'report-issue',
          label: 'Report issue',
          icon: AlertTriangle,
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 1,
          onRun: vi.fn(),
        },
        {
          id: 'save',
          label: 'Save',
          icon: BookmarkCheck,
          active: true,
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 1,
          onRun: vi.fn(),
        },
        {
          id: 'cancel-request',
          label: 'Cancel',
          icon: Trash2,
          variant: 'danger',
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 30,
          onRun: vi.fn(),
        },
        {
          id: 'edit-seasons',
          label: 'Edit seasons',
          icon: Pencil,
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 20,
          onRun: vi.fn(),
        },
        {
          id: 'request',
          label: 'Request',
          icon: Plus,
          availability: { state: 'enabled' },
          surfaces: ['window', 'row-tools'],
          priority: 10,
          onRun: vi.fn(),
        },
      ],
    });

    // Window: Row 1 has the collapsed split button (Request + caret menu for Edit seasons, Cancel);
    // Row 2 has icon-only h-9 w-9 tools in fixed order: Save -> Report issue -> Open in app -> Trailer -> Copy link.
    const windowHtml = renderWithProvider(<TitleToolRow target={fakeTarget} />, { registry });
    expect(countOccurrences(windowHtml, 'data-tool-row="primary"')).toBe(1);
    expect(countOccurrences(windowHtml, 'data-tool-row="tools"')).toBe(1);
    expect(windowHtml).toContain('data-split-button="request"');
    expect(countOccurrences(windowHtml, 'aria-haspopup="menu"')).toBe(1);

    const toolsStart = windowHtml.indexOf('data-tool-row="tools"');
    const toolsSlice = windowHtml.slice(toolsStart);
    expect(toolsSlice).not.toContain('aria-haspopup="menu"');
    expect(toolsSlice).not.toContain('>Save<');
    expect(toolsSlice).not.toContain('>Report issue<');
    expect(toolsSlice).not.toContain('>Copy link<');
    expect(toolsSlice).toContain('lucide-bookmark-check');
    expect(toolsSlice).toContain('lucide-triangle-alert');

    const windowToolOrder = [
      'aria-label="Save"',
      'aria-label="Report issue"',
      'aria-label="Open in Fakeflix"',
      'aria-label="Watch trailer"',
      'aria-label="Copy link"',
    ];
    let prevWindow = -1;
    for (const marker of windowToolOrder) {
      const idx = toolsSlice.indexOf(marker);
      expect(idx, marker).toBeGreaterThan(prevWindow);
      prevWindow = idx;
    }

    // RowActions keeps flat row order with text labels and zero menus
    const rowHtml = renderWithProvider(<RowActions target={fakeTarget} />, { registry });
    const rowOrder = [
      'aria-label="Request"',
      'aria-label="Edit seasons"',
      'aria-label="Cancel"',
      'aria-label="Save"',
      'aria-label="Report issue"',
      'aria-label="Open in Fakeflix"',
      'aria-label="Watch trailer"',
      'aria-label="Copy link"',
    ];
    let prevRow = -1;
    for (const marker of rowOrder) {
      const idx = rowHtml.indexOf(marker);
      expect(idx, marker).toBeGreaterThan(prevRow);
      prevRow = idx;
    }
    expect(rowHtml).not.toContain('aria-haspopup="menu"');

    // Pure model verification: request group collapsed cleanly
    const resolved = registry.resolve(fakeTarget, 'window', {
      csrfToken: 'csrf-1',
      userId: 1,
      isAdmin: false,
      featureAvailable: () => true,
      saved: { items: [], isSaved: () => false, isBusy: () => false, toggle: vi.fn(), remove: vi.fn() },
      ereaders: { smtpConfigured: false, devices: [], send: vi.fn() },
      quotas: { groups: [], get: () => null, refresh: vi.fn() },
      issueProviders: [],
      mediaBackend: null,
      titleLinks: { get: () => null },
      watchlist: { has: () => false, isBusy: () => false, toggle: vi.fn() },
      openDetail: vi.fn(),
      navigate: vi.fn(),
      toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
      openReportIssue: vi.fn(),
    });
    const model = buildWindowToolRows(resolved, {
      toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    });
    expect(model.request?.primary.id).toBe('request');
    expect(model.request?.menuItems.map((m) => m.label)).toEqual(['Edit seasons', 'Cancel']);
    expect(model.tools.map((t) => t.id)).toEqual([
      'save',
      'report-issue',
      'open-in-app',
      'trailer',
      'copy-link',
    ]);
  });
});

describe('Every title window has at most two tool rows, no header actions, and only split-button menus', () => {
  const sampleBook: BookItem = {
    id: 7,
    title: 'Dune',
    authors: ['Frank Herbert'],
    published: '1965-08-01',
    summary: 'Arrakis.',
    categories: ['Sci-Fi'],
    hasCover: false,
    formats: [
      { format: 'epub', mimeType: 'application/epub+zip' },
      { format: 'pdf', mimeType: 'application/pdf' },
    ],
  };

  const sampleAudiobook: AudiobookItem = {
    id: 'ab-1',
    libraryId: 'lib-1',
    title: 'Project Hail Mary',
    subtitle: null,
    authors: ['Andy Weir'],
    narrators: ['Ray Porter'],
    seriesName: null,
    genres: ['Sci-Fi'],
    publishedYear: '2021',
    description: 'Space rescue.',
    durationSeconds: 3600,
    numChapters: 12,
    coverUrl: '/api/audiobooks/ab-1/cover',
    addedAt: '2026-01-10T00:00:00.000Z',
    downloadUrl: '/api/audiobooks/ab-1/download',
  };

  const sampleDiscoverBook: BookDiscoverItem = {
    id: 'hc-1',
    title: 'The Martian',
    authors: ['Andy Weir'],
    year: 2011,
    coverUrl: null,
    description: 'Stranded on Mars.',
    rating: 4.7,
    isbn: null,
    seriesName: null,
    seriesPosition: null,
    provider: 'hardcover',
    genres: [],
  };

  const sampleSeerrMovie: SeerrMediaDetail = {
    id: 603,
    mediaType: 'movie',
    mediaDbId: 42,
    title: 'The Matrix',
    tagline: null,
    overview: 'Neo wakes up.',
    posterUrl: null,
    backdropUrl: null,
    releaseDate: '1999-03-31',
    runtime: 136,
    voteAverage: 8.7,
    genres: ['Sci-Fi'],
    status: 'unknown',
    status4k: 'unknown',
    releaseStatus: 'Released',
    seasons: [],
    cast: [],
    recommendations: [],
    trailerUrl: 'https://www.youtube.com/watch?v=vKQi3bBA1y8',
    collection: null,
  };

  const sampleAlbumDetail: MusicDetailResponse = {
    kind: 'album',
    id: 'alb-1',
    title: 'Discovery',
    artist: 'Daft Punk',
    coverUrl: null,
    releaseDate: '2001-03-12',
    status: null,
    tracks: [],
    albums: [],
  };

  const sampleRequestItem: RecentRequestItem = {
    id: 'seerr:1',
    sourceId: 'seerr',
    domain: 'media',
    mediaType: 'movie',
    externalId: '603',
    title: 'The Matrix',
    subtitle: '1999',
    imageUrl: null,
    status: 'available',
    requestedBy: 'alice',
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-01-01T00:00:00Z',
    group: null,
    book: null,
  };

  const sampleComic: ComicSeries = {
    sourceId: 'komga',
    id: 'series-1',
    libraryId: 'lib-1',
    title: 'Saga',
    summary: 'Space opera.',
    publisher: 'Image',
    status: 'ONGOING',
    genres: ['Sci-Fi'],
    authors: ['Brian K. Vaughan'],
    bookCount: 1,
    coverUrl: null,
  };

  const samplePodcast: PodcastSummary = {
    sourceId: 'audiobookshelf',
    id: 'pod-1',
    title: 'Hardcore History',
    author: 'Dan Carlin',
    description: 'Deep dives.',
    episodeCount: 1,
    coverUrl: null,
  };

  const sampleLibraryAlbum: MusicLibraryAlbum = {
    sourceId: 'navidrome',
    id: 'al-1',
    title: 'Homework',
    artist: 'Daft Punk',
    artistId: 'ar-1',
    year: 1997,
    genres: ['Electronic'],
    trackCount: 16,
    durationSeconds: 4433,
    musicBrainzId: null,
    coverUrl: null,
  };

  const sampleLibraryArtist: MusicLibraryArtist = {
    sourceId: 'navidrome',
    id: 'ar-1',
    name: 'Daft Punk',
    albumCount: 4,
    musicBrainzId: null,
    coverUrl: null,
  };

  const twoDevices: readonly EreaderDevice[] = [
    { id: 1, label: 'Kindle', email: 'k@example.com', isDefault: true, createdAt: '2026-01-01T00:00:00Z' },
    { id: 2, label: 'Kobo', email: 'b@example.com', isDefault: false, createdAt: '2026-01-01T00:00:00Z' },
  ];

  it('renders at most one primary row + one icon-only tool row, Bookmark/AlertTriangle icons, header with only Close, and split-only menus', () => {
    const registry = createDefaultTitleActionRegistry();
    // Add a fallback save action so every window has Save alongside its primary + Report actions.
    registry.register({
      id: 'test-fallback-save',
      matches: () => true,
      resolve: () => [
        {
          id: 'save',
          label: 'Save title',
          icon: Bookmark,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          priority: 10,
          onRun: vi.fn(),
        },
      ],
    });

    const cases: readonly {
      readonly name: string;
      readonly primaryLabel?: string;
      readonly saveLabel: string;
      readonly hasReport: boolean;
      readonly element: JSX.Element;
    }[] = [
      {
        name: 'SeerrMediaDetailModal',
        primaryLabel: 'Request movie',
        saveLabel: 'Add The Matrix to watchlist',
        hasReport: true,
        element: (
          <SeerrMediaDetailModal
            open
            detail={sampleSeerrMovie}
            loading={false}
            error={null}
            submitting={false}
            csrfToken="csrf-1"
            onClose={vi.fn()}
            onSubmitRequest={vi.fn()}
          />
        ),
      },
      {
        name: 'RequestDetailModal',
        primaryLabel: 'View request',
        saveLabel: 'Save title',
        hasReport: true,
        element: (
          <RequestDetailModal
            item={sampleRequestItem}
            source={null}
            csrfToken="csrf-1"
            onClose={vi.fn()}
            onViewRequest={vi.fn()}
            onOpenFocus={vi.fn()}
          />
        ),
      },
      {
        name: 'BookDetailModal',
        primaryLabel: 'Request audiobook',
        saveLabel: 'Save book',
        hasReport: true,
        element: (
          <BookDetailModal
            book={{ ...sampleBook, hasAudiobook: false }}
            onClose={vi.fn()}
            csrfToken="csrf-1"
          />
        ),
      },
      {
        name: 'AudiobookDetailModal',
        primaryLabel: 'Request ebook',
        saveLabel: 'Save audiobook',
        hasReport: true,
        element: (
          <AudiobookDetailModal
            item={{ ...sampleAudiobook, hasEbook: false }}
            onClose={vi.fn()}
            csrfToken="csrf-1"
          />
        ),
      },
      {
        name: 'BookRequestModal',
        // Static markup is the first render, before the library lookup answers.
        primaryLabel: 'Checking library…',
        saveLabel: 'Save title',
        hasReport: false,
        element: <BookRequestModal book={sampleDiscoverBook} csrfToken="csrf-1" onClose={vi.fn()} />,
      },
      {
        name: 'MusicDetailModal',
        primaryLabel: 'Request album Discovery',
        saveLabel: 'Save title',
        hasReport: true,
        element: (
          <MusicDetailModal
            open
            detail={sampleAlbumDetail}
            loading={false}
            error={null}
            requestingId={null}
            csrfToken="csrf-1"
            onClose={vi.fn()}
            onOpenAlbum={vi.fn()}
            onRequestDiscoveryItem={vi.fn()}
            onRequestCustom={vi.fn()}
          />
        ),
      },
      {
        name: 'ComicSeriesDetailModal',
        saveLabel: 'Save comic',
        hasReport: true,
        element: (
          <ComicSeriesDetailModal
            series={sampleComic}
            books={[]}
            totalBooks={0}
            loading={false}
            error={null}
            hasMore={false}
            onLoadMore={vi.fn()}
            onClose={vi.fn()}
            csrfToken="csrf-1"
          />
        ),
      },
      {
        name: 'PodcastDetailModal',
        saveLabel: 'Save podcast',
        hasReport: true,
        element: (
          <PodcastDetailModal
            podcast={samplePodcast}
            episodes={[]}
            totalEpisodes={0}
            loading={false}
            error={null}
            hasMore={false}
            onLoadMore={vi.fn()}
            onClose={vi.fn()}
            csrfToken="csrf-1"
          />
        ),
      },
      {
        name: 'MusicLibraryAlbumModal',
        saveLabel: 'Save title',
        hasReport: true,
        element: (
          <MusicLibraryAlbumModal
            album={sampleLibraryAlbum}
            tracks={[]}
            loading={false}
            error={null}
            csrfToken="csrf-1"
            onOpenArtist={vi.fn()}
            onClose={vi.fn()}
          />
        ),
      },
      {
        name: 'MusicLibraryArtistModal',
        saveLabel: 'Favourite Daft Punk',
        hasReport: true,
        element: (
          <MusicLibraryArtistModal
            artist={sampleLibraryArtist}
            albums={[]}
            loading={false}
            error={null}
            csrfToken="csrf-1"
            onOpenAlbum={vi.fn()}
            onClose={vi.fn()}
          />
        ),
      },
    ];

    for (const entry of cases) {
      const html = renderWithProvider(entry.element, {
        registry,
        ereaders: { smtpConfigured: true, devices: twoDevices },
      });

      // (a) Exactly one TitleToolRow wrapper with at most 1 primary row + 1 icon tool row
      expect(countOccurrences(html, 'data-action-surface="window"'), entry.name).toBe(1);
      expect(countOccurrences(html, 'data-tool-row="primary"'), entry.name).toBeLessThanOrEqual(1);
      expect(countOccurrences(html, 'data-tool-row="tools"'), entry.name).toBeLessThanOrEqual(1);

      // (a) Modal header contains ONLY the Close button (no headerActions)
      const header = modalHeaderSlice(html);
      const headerButtons = header.match(/<button[\s\S]*?<\/button>/g) ?? [];
      expect(headerButtons, `${entry.name} header buttons`).toHaveLength(1);
      expect(headerButtons[0], `${entry.name} header close`).toContain('Close');

      // (b) Ordering: Row 1 (primary) before Row 2 (icon-only tools: Save -> Report issue)
      const rowStart = html.indexOf('data-action-surface="window"');
      const rowSlice = html.slice(rowStart);
      const toolsStart = rowSlice.indexOf('data-tool-row="tools"');
      expect(toolsStart, `${entry.name} tools row`).toBeGreaterThan(-1);
      const toolsSlice = rowSlice.slice(toolsStart);

      // (c) Row 2 icon tools have NO menus, use Bookmark and AlertTriangle, and carry title tooltips
      expect(toolsSlice, `${entry.name} no menus in tool row`).not.toContain('aria-haspopup="menu"');
      expect(toolsSlice, `${entry.name} no menu role`).not.toContain('role="menu"');
      expect(toolsSlice, `${entry.name} Bookmark icon`).toContain('lucide-bookmark');
      expect(toolsSlice, `${entry.name} h-9 w-9 keys`).toContain('h-9 w-9');

      const saveIdx = rowSlice.indexOf(`aria-label="${entry.saveLabel}"`);
      expect(saveIdx, `${entry.name} save`).toBeGreaterThan(-1);
      expect(rowSlice, `${entry.name} save tooltip`).toContain(`title="${entry.saveLabel}"`);

      if (entry.primaryLabel) {
        const primaryIdx = rowSlice.indexOf(`aria-label="${entry.primaryLabel}"`);
        expect(primaryIdx, `${entry.name} primary`).toBeGreaterThan(-1);
        expect(primaryIdx, `${entry.name} primary before save`).toBeLessThan(saveIdx);
      }

      if (entry.hasReport) {
        expect(countOccurrences(html, 'aria-label="Report issue"'), entry.name).toBe(1);
        expect(toolsSlice, `${entry.name} AlertTriangle icon`).toContain('lucide-triangle-alert');
        expect(toolsSlice, `${entry.name} Report tooltip`).toContain('title="Report issue"');
        const reportIdx = rowSlice.indexOf('aria-label="Report issue"');
        expect(saveIdx, `${entry.name} save before report`).toBeLessThan(reportIdx);
      }
    }
  });

  it('uses Bookmark/BookmarkCheck for save/watchlist/favourite and AlertTriangle for all report-issue affordances', () => {
    const baseCtx = {
      csrfToken: 'csrf-1',
      userId: 1,
      username: 'alice',
      isAdmin: false,
      featureAvailable: () => true,
      saved: { items: [], isSaved: () => false, isBusy: () => false, toggle: vi.fn(), remove: vi.fn() },
      ereaders: { smtpConfigured: false, devices: [], send: vi.fn() },
      quotas: { groups: [], get: () => null, refresh: vi.fn() },
      issueProviders: [],
      mediaBackend: {
        id: 'seerr',
        label: 'Seerr',
        capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
        viewer: { request4kMovie: true, request4kTv: true },
      },
      titleLinks: { get: () => null },
      watchlist: { has: () => false, isBusy: () => false, toggle: vi.fn() },
      openDetail: vi.fn(),
      navigate: vi.fn(),
      toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
      openReportIssue: vi.fn(),
    };

    const activeCtx = {
      ...baseCtx,
      saved: { ...baseCtx.saved, isSaved: () => true },
      watchlist: { ...baseCtx.watchlist, has: () => true },
    };

    // Media watchlist, Book save, Library save, Music favourite artist: all Bookmark -> BookmarkCheck
    expect(mediaAdapter.resolve(seerrMediaActionTarget(sampleSeerrMovie), baseCtx).find((a) => a.id === 'save')?.icon).toBe(Bookmark);
    expect(mediaAdapter.resolve(seerrMediaActionTarget(sampleSeerrMovie), activeCtx).find((a) => a.id === 'save')?.icon).toBe(BookmarkCheck);
    expect(booksAdapter.resolve(bookActionTarget(sampleBook), baseCtx).find((a) => a.id === 'save')?.icon).toBe(Bookmark);
    expect(booksAdapter.resolve(bookActionTarget(sampleBook), activeCtx).find((a) => a.id === 'save')?.icon).toBe(BookmarkCheck);
    expect(libraryAdapter.resolve(comicSeriesActionTarget(sampleComic), baseCtx).find((a) => a.id === 'save')?.icon).toBe(Bookmark);
    expect(libraryAdapter.resolve(comicSeriesActionTarget(sampleComic), activeCtx).find((a) => a.id === 'save')?.icon).toBe(BookmarkCheck);
    expect(
      musicAdapter
        .resolve(
          musicDetailActionTarget({ kind: 'artist', id: 'a1', title: 'Daft Punk' }, { isFavoriteArtist: false }),
          baseCtx,
        )
        .find((a) => a.id === 'save')?.icon,
    ).toBe(Bookmark);
    expect(
      musicAdapter
        .resolve(
          musicDetailActionTarget({ kind: 'artist', id: 'a1', title: 'Daft Punk' }, { isFavoriteArtist: true }),
          baseCtx,
        )
        .find((a) => a.id === 'save')?.icon,
    ).toBe(BookmarkCheck);

    // FormatRow renders BookmarkCheck when saved and Bookmark when unsaved
    const savedFormatHtml = renderToStaticMarkup(
      <FormatRow
        label="eBook"
        icon={Bookmark}
        saveLabel="Save"
        save={{ saved: true, disabled: false, onToggle: vi.fn() }}
      >
        <span />
      </FormatRow>,
    );
    expect(savedFormatHtml).toContain('lucide-bookmark-check');
    const unsavedFormatHtml = renderToStaticMarkup(
      <FormatRow
        label="eBook"
        icon={Bookmark}
        saveLabel="Save"
        save={{ saved: false, disabled: false, onToggle: vi.fn() }}
      >
        <span />
      </FormatRow>,
    );
    expect(unsavedFormatHtml).toContain('lucide-bookmark');
    expect(unsavedFormatHtml).not.toContain('lucide-bookmark-check');

    // All report-issue adapters and UI primitives use AlertTriangle (never Flag)
    expect(reportIssueAdapter.resolve(seerrMediaActionTarget(sampleSeerrMovie), baseCtx)[0]?.icon).toBe(AlertTriangle);
    expect(libraryAdapter.resolve(comicSeriesActionTarget(sampleComic), baseCtx).find((a) => a.id === 'report-issue')?.icon).toBe(AlertTriangle);
    expect(
      requestRowAdapter
        .resolve(
          requestRowActionTarget({
            integration: 'books',
            id: 'books-1',
            title: 'Dune',
            canReport: true,
            issueTarget: { provider: 'books', target: { kind: 'book', id: '1', title: 'Dune' } },
            canCancel: false,
            cancelling: false,
            onCancel: vi.fn(),
            editing: false,
          }),
          baseCtx,
        )
        .find((a) => a.id === 'report-issue')?.icon,
    ).toBe(AlertTriangle);

    const reportBtnHtml = renderToStaticMarkup(
      <FeaturesProvider available={new Set([FEATURE_IDS.issues])}>
        <ReportIssueButton
          descriptor={{ provider: 'books', target: { kind: 'book', id: '1', title: 'Dune' } }}
          csrfToken="csrf-1"
        />
      </FeaturesProvider>,
    );
    expect(reportBtnHtml).toContain('lucide-triangle-alert');
    expect(reportBtnHtml).not.toContain('lucide-flag');

    const reportModalHtml = renderToStaticMarkup(
      <ReportIssueModal
        open
        descriptor={{ provider: 'books', target: { kind: 'book', id: '1', title: 'Dune' } }}
        providers={[]}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );
    expect(reportModalHtml).toContain('lucide-triangle-alert');
    expect(reportModalHtml).not.toContain('lucide-flag');

    // Split button caret OverflowMenu opens a menu even with a single secondary option
    const splitMenuHtml = renderToStaticMarkup(
      <OverflowMenu
        label="More request options"
        triggerVariant="caret"
        allowSingleItemMenu
        initialOpen
        items={[{ key: 'request-4k', label: 'Request in 4K', onSelect: vi.fn() }]}
      />,
    );
    expect(splitMenuHtml).toContain('aria-haspopup="menu"');
    expect(splitMenuHtml).toContain('role="menu"');
    expect(splitMenuHtml).toContain('Request in 4K');

    // Ownership checks
    expect(isViewerOwnRequest('alice', 'alice')).toBe(true);
    expect(isViewerOwnRequest('Alice', 'alice')).toBe(true);
    expect(isViewerOwnRequest('bob', 'alice')).toBe(false);
    expect(isViewerOwnRequest(null, 'alice')).toBe(false);
    expect(isOwnRequestInContext('bob', 'alice')).toBe(false);
    expect(isOwnRequestInContext('alice', null)).toBe(false);
    expect(isOwnRequestInContext('alice', undefined)).toBe(true);

    // Server-authoritative requestedByViewer overrides username matching when present
    expect(isRecordOwnedByViewer({ requestedBy: 'bob', requestedByViewer: true }, 'alice')).toBe(true);
    expect(isRecordOwnedByViewer({ requestedBy: 'alice', requestedByViewer: false }, 'alice')).toBe(false);
    expect(isRecordOwnedByViewer({ requestedBy: 'alice', requestedByViewer: undefined }, 'alice')).toBe(true);
    expect(isRecordOwnedByViewer({ requestedBy: 'bob', requestedByViewer: undefined }, 'alice')).toBe(false);
    expect(isRecordOwnedByViewer(null, 'alice')).toBe(false);
  });
});

describe('Tool row polish: strict two-row layout, inline quota suffix, trailer icon, and TV seasons summary', () => {
  it('places request in Row 1 only and moves download key FIRST into Row 2 when both are present', () => {
    const registry = createTitleActionRegistry();
    registry.register({
      id: 'book-combo',
      matches: () => true,
      resolve: () => [
        {
          id: 'request-missing-format',
          label: 'Request audiobook',
          ariaLabel: 'Request audiobook',
          icon: Plus,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          group: 'request',
          priority: 10,
          onRun: vi.fn(),
        },
        {
          id: 'download',
          label: 'Download EPUB',
          ariaLabel: 'Download EPUB',
          icon: Download,
          href: '/api/books/7/download/epub',
          download: true,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          group: 'consume',
          priority: 15,
        },
        {
          id: 'save',
          label: 'Save book',
          ariaLabel: 'Save book',
          icon: Bookmark,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          group: 'tool',
          priority: 20,
          onRun: vi.fn(),
        },
      ],
    });

    const html = renderWithProvider(<TitleToolRow target={fakeTarget} />, { registry });
    const primaryStart = html.indexOf('data-tool-row="primary"');
    const toolsStart = html.indexOf('data-tool-row="tools"');
    expect(primaryStart).toBeGreaterThan(-1);
    expect(toolsStart).toBeGreaterThan(primaryStart);

    const primarySlice = html.slice(primaryStart, toolsStart);
    const toolsSlice = html.slice(toolsStart);

    expect(primarySlice).toContain('Request audiobook');
    expect(primarySlice).not.toContain('Download EPUB');

    const downloadIdx = toolsSlice.indexOf('aria-label="Download EPUB"');
    const saveIdx = toolsSlice.indexOf('aria-label="Save book"');
    expect(downloadIdx).toBeGreaterThan(-1);
    expect(downloadIdx).toBeLessThan(saveIdx);
    expect(toolsSlice).toContain('title="Download EPUB"');
    expect(toolsSlice).toContain('lucide-download');
  });

  it('renders limited quota inside the request button and omits unlimited quota completely', () => {
    const registry = createTitleActionRegistry();
    registry.register({
      id: 'quota-adapter',
      matches: () => true,
      resolve: () => [
        {
          id: 'request',
          label: 'Request audiobook',
          icon: Plus,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          group: 'request',
          priority: 10,
          quota: { integration: 'books', kind: 'audiobook' },
          onRun: vi.fn(),
        },
      ],
    });

    const limitedQuotas: QuotaGroup[] = [
      {
        integration: 'books',
        label: 'Books',
        source: 'local',
        buckets: [
          {
            kind: 'audiobook',
            label: 'Audiobooks',
            bucket: { limit: 5, days: 7, used: 3, remaining: 2, restricted: false },
          },
        ],
      },
    ];
    const limitedHtml = renderWithProvider(<TitleToolRow target={fakeTarget} />, {
      registry,
      quotas: limitedQuotas,
    });
    const btnStart = limitedHtml.indexOf('<button');
    const btnEnd = limitedHtml.indexOf('</button>', btnStart);
    const btnSlice = limitedHtml.slice(btnStart, btnEnd);
    expect(btnSlice).toContain('Request audiobook');
    expect(btnSlice).toContain('2/5 left');
    expect(limitedHtml.slice(btnEnd)).not.toContain('2/5 left');

    const unlimitedQuotas: QuotaGroup[] = [
      {
        integration: 'books',
        label: 'Books',
        source: 'local',
        buckets: [
          {
            kind: 'audiobook',
            label: 'Audiobooks',
            bucket: { limit: null, days: null, used: 10, remaining: null, restricted: false },
          },
        ],
      },
    ];
    const unlimitedHtml = renderWithProvider(<TitleToolRow target={fakeTarget} />, {
      registry,
      quotas: unlimitedQuotas,
    });
    expect(unlimitedHtml).toContain('Request audiobook');
    expect(unlimitedHtml).not.toContain('Unlimited');
  });

  it('uses Clapperboard for Trailer (distinct from Play and Download) and renders read-only seasons summary for partial TV shows', () => {
    const partialTv: SeerrMediaDetail = {
      id: 999,
      mediaType: 'tv',
      mediaDbId: 77,
      title: 'Harry Potter',
      tagline: null,
      overview: 'Wizarding world series.',
      posterUrl: null,
      backdropUrl: null,
      releaseDate: '2026-01-01',
      runtime: 50,
      voteAverage: 8.2,
      genres: ['Fantasy'],
      status: 'partially_available',
      status4k: 'unknown',
      releaseStatus: 'Returning Series',
      seasons: [
        { seasonNumber: 1, name: 'Season 1', episodeCount: 8, airDate: '2023-01-01', status: 'available' },
        { seasonNumber: 2, name: 'Season 2', episodeCount: 8, airDate: '2024-01-01', status: 'available' },
        { seasonNumber: 3, name: 'Season 3', episodeCount: 8, airDate: '2025-01-01', status: 'pending' },
        { seasonNumber: 4, name: 'Season 4', episodeCount: 8, airDate: null, status: 'unknown' },
      ],
      cast: [],
      recommendations: [],
      trailerUrl: 'https://www.youtube.com/watch?v=abc123',
      collection: null,
    };

    const tvItems = mediaAdapter.resolve(seerrMediaActionTarget(partialTv), {
      csrfToken: 'csrf-1',
      userId: 1,
      username: 'alice',
      isAdmin: false,
      featureAvailable: () => true,
      saved: { items: [], isSaved: () => false, isBusy: () => false, toggle: vi.fn(), remove: vi.fn() },
      ereaders: { smtpConfigured: false, devices: [], send: vi.fn() },
      quotas: { groups: [], get: () => null, refresh: vi.fn() },
      issueProviders: [],
      mediaBackend: null,
      titleLinks: { get: () => null },
      watchlist: { has: () => false, isBusy: () => false, toggle: vi.fn() },
      openDetail: vi.fn(),
      navigate: vi.fn(),
      toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
      openReportIssue: vi.fn(),
    });
    const trailerAction = tvItems.find((a) => a.id === 'trailer');
    expect(trailerAction?.icon).toBe(Clapperboard);
    expect(trailerAction?.icon).not.toBe(Play);
    expect(trailerAction?.icon).not.toBe(Download);

    const tvHtml = renderWithProvider(
      <SeerrMediaDetailModal
        open
        detail={partialTv}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn()}
      />,
    );
    expect(tvHtml).toContain('aria-label="Seasons"');
    expect(tvHtml).toContain('S1 ✓');
    expect(tvHtml).toContain('S2 ✓');
    expect(tvHtml).toContain('S3 requested');
    expect(tvHtml).toContain('S4 —');
    expect(tvHtml).not.toContain('type="checkbox"');
  });
});
