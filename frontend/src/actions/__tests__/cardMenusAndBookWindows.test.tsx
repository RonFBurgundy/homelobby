import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Bookmark, Film } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type AudiobookItem,
  type BookDiscoverItem,
  type BookItem,
  type ComicSeries,
  type MusicDiscoveryItem,
  type MusicLibraryAlbum,
  type MusicLibraryArtist,
  type PodcastSummary,
  type RecentRequestItem,
  type SeerrMediaItem,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { ArtCard, OverflowMenu } from '../../components/ui';
import {
  AudiobookCoverCard,
  BookCoverCard,
  BookDetailModal,
  MediaPosterCard,
  MusicCoverCard,
} from '../../components/media';
import { cleanDescription } from '../../components/media/descriptionText';
import { ComicSeriesCard } from '../../components/views/comics/ComicParts';
import { PodcastCard } from '../../components/views/podcasts/PodcastParts';
import {
  MusicLibraryAlbumCard,
  MusicLibraryArtistCard,
} from '../../components/views/musicLibrary/MusicLibraryParts';
import { RecentRequestCard } from '../../components/views/RecentRequestCard';
import { DiscoverBookPosterCard } from '../../discover/DiscoverBookPosterCard';
import { TitleActionsProvider } from '../index';

const portalCalls: Array<{ readonly target: unknown }> = [];

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    createPortal: (children: ReactNode, target: unknown) => {
      portalCalls.push({ target });
      return <div data-portal="body">{children}</div>;
    },
  };
});

function withProvider(node: JSX.Element, ereaders = false): string {
  const features = new Set<string>([
    FEATURE_IDS.books,
    FEATURE_IDS.audiobooks,
    FEATURE_IDS.ereaderDelivery,
    FEATURE_IDS.moviesTv,
    FEATURE_IDS.music,
    FEATURE_IDS.musicLibrary,
    FEATURE_IDS.comics,
    FEATURE_IDS.podcasts,
    FEATURE_IDS.issues,
  ]);
  return renderToStaticMarkup(
    <FeaturesProvider available={features}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        initialQuotas={[]}
        initialSavedItems={[]}
        initialIssueProviders={[]}
        initialEreaders={{ smtpConfigured: ereaders, devices: [] }}
        skipFetch
      >
        {node}
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

const twoItems = [
  { key: 'a', label: 'Open thing', onSelect: vi.fn() },
  { key: 'b', label: 'Remove thing', onSelect: vi.fn() },
];

describe('OverflowMenu single-item button and multi-item portal behaviour', () => {
  const globals = globalThis as { document?: unknown };
  const hadDocument = 'document' in globals;
  beforeEach(() => {
    portalCalls.length = 0;
    globals.document = { body: { tag: 'body' } };
  });
  afterEach(() => {
    if (!hadDocument) delete globals.document;
  });

  it('renders a plain ToolButton when given exactly one item, with no menu trigger or portal', () => {
    const html = renderToStaticMarkup(
      <OverflowMenu
        label="More"
        items={[
          {
            key: 'only',
            label: 'Save',
            title: 'Save item',
            icon: <Bookmark className="h-3.5 w-3.5" />,
            onSelect: vi.fn(),
          },
        ]}
        initialOpen
      />,
    );
    expect(portalCalls).toHaveLength(0);
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).not.toContain('role="menu"');
    expect(html).toContain('tape-deck-btn');
    expect(html).toContain('aria-label="Save"');
    expect(html).toContain('title="Save item"');
  });

  it('renders the open list through a body portal when given two or more items', () => {
    const html = renderToStaticMarkup(<OverflowMenu label="More" items={twoItems} initialOpen />);
    expect(portalCalls).toHaveLength(1);
    expect(portalCalls[0]?.target).toEqual({ tag: 'body' });
    const portalStart = html.indexOf('data-portal="body"');
    expect(portalStart).toBeGreaterThan(html.indexOf('aria-expanded="true"'));
    expect(html.slice(0, portalStart)).not.toContain('role="menu"');
    expect(html.slice(portalStart)).toContain('role="menu"');
    expect(html.slice(portalStart)).toContain('Open thing');
    expect(html.slice(portalStart)).toContain('Remove thing');
  });

  it('keeps the same list when the parent re-renders (focus change on the row)', () => {
    const render = (focused: boolean): string =>
      renderToStaticMarkup(
        <section data-focused={focused ? 'true' : 'false'}>
          <OverflowMenu label="More" items={twoItems} initialOpen />
        </section>,
      );
    for (const focused of [false, true]) {
      const html = render(focused);
      expect(html).toContain('aria-expanded="true"');
      expect(html).toContain('role="menu"');
      expect(html).toContain('Open thing');
    }
  });
});

describe('Cards stay clean: no tools, no overflow menus, only the open target button', () => {
  const sampleMedia: SeerrMediaItem = {
    id: 603,
    mediaType: 'movie',
    title: 'The Matrix',
    overview: 'Neo wakes up.',
    posterUrl: null,
    releaseDate: '1999-03-31',
    voteAverage: 8.7,
    status: 'unknown',
  };

  const sampleBook: BookItem = {
    id: 7,
    title: 'Dune',
    authors: ['Frank Herbert'],
    published: '1965-08-01',
    summary: 'Arrakis.',
    categories: ['Sci-Fi'],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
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
    coverUrl: '',
    addedAt: null,
    downloadUrl: '/api/audiobooks/ab-1/download',
  };

  const sampleMusic: MusicDiscoveryItem = {
    id: 'alb-1',
    itemType: 'album',
    title: 'Discovery',
    artist: 'Daft Punk',
    album: 'Discovery',
    coverUrl: null,
    releaseDate: '2001-03-12',
    status: null,
    requestStatus: null,
  };

  const sampleComic: ComicSeries = {
    sourceId: 'komga',
    id: 's-1',
    libraryId: 'l-1',
    title: 'Saga',
    summary: null,
    publisher: 'Image',
    status: 'ONGOING',
    genres: [],
    authors: ['Brian K. Vaughan'],
    bookCount: 2,
    coverUrl: null,
  };

  const samplePodcast: PodcastSummary = {
    sourceId: 'audiobookshelf',
    id: 'p-1',
    title: 'Hardcore History',
    author: 'Dan Carlin',
    description: null,
    episodeCount: 10,
    coverUrl: null,
  };

  const sampleLibAlbum: MusicLibraryAlbum = {
    sourceId: 'navidrome',
    id: 'al-1',
    title: 'Homework',
    artist: 'Daft Punk',
    artistId: 'ar-1',
    year: 1997,
    genres: [],
    trackCount: 16,
    durationSeconds: 4000,
    musicBrainzId: null,
    coverUrl: null,
  };

  const sampleLibArtist: MusicLibraryArtist = {
    sourceId: 'navidrome',
    id: 'ar-1',
    name: 'Daft Punk',
    albumCount: 4,
    musicBrainzId: null,
    coverUrl: null,
  };

  const sampleRecentReq: RecentRequestItem = {
    id: 'seerr:1',
    sourceId: 'seerr',
    domain: 'media',
    mediaType: 'movie',
    externalId: '603',
    title: 'The Matrix',
    subtitle: '1999',
    imageUrl: null,
    status: 'pending',
    requestedBy: 'alice',
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-01-01T00:00:00Z',
    group: null,
    book: null,
  };

  const sampleDiscoverBook: BookDiscoverItem = {
    id: 'hc-1',
    title: 'The Martian',
    authors: ['Andy Weir'],
    year: 2011,
    coverUrl: null,
    description: null,
    rating: 4.7,
    isbn: null,
    seriesName: null,
    seriesPosition: null,
    provider: 'hardcover',
    genres: [],
  };

  it.each([
    [
      'ArtCard',
      <ArtCard
        aspect="poster"
        imageUrl={null}
        imageAlt="Neon Tape"
        placeholderIcon={<Film />}
        title="Neon Tape"
        onOpen={vi.fn()}
      />,
    ],
    ['MediaPosterCard', <MediaPosterCard item={sampleMedia} onOpen={vi.fn()} onQuickRequest={vi.fn()} />],
    ['BookCoverCard', <BookCoverCard book={sampleBook} onOpen={vi.fn()} />],
    ['AudiobookCoverCard', <AudiobookCoverCard item={sampleAudiobook} onOpen={vi.fn()} />],
    ['MusicCoverCard', <MusicCoverCard item={sampleMusic} onOpenDetail={vi.fn()} onRequest={vi.fn()} />],
    ['ComicSeriesCard', <ComicSeriesCard series={sampleComic} onOpen={vi.fn()} />],
    ['PodcastCard', <PodcastCard podcast={samplePodcast} onOpen={vi.fn()} />],
    ['MusicLibraryAlbumCard', <MusicLibraryAlbumCard album={sampleLibAlbum} onOpen={vi.fn()} />],
    ['MusicLibraryArtistCard', <MusicLibraryArtistCard artist={sampleLibArtist} onOpen={vi.fn()} />],
    ['RecentRequestCard', <RecentRequestCard req={sampleRecentReq} onNavigate={vi.fn()} onOpen={vi.fn()} />],
    ['DiscoverBookPosterCard', <DiscoverBookPosterCard book={sampleDiscoverBook} onOpen={vi.fn()} />],
  ])('%s renders no tool zones, no overflow menus, and exactly one open button', (_name, element) => {
    const html = withProvider(element);
    expect(html).not.toContain('data-art-zone="tools"');
    expect(html).not.toContain('data-art-zone="menu"');
    expect(html).not.toContain('aria-haspopup="menu"');
    const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
  });
});

describe('Book window de-duplication', () => {
  const book: BookItem = {
    id: 7,
    title: 'Dune',
    authors: ['Frank Herbert'],
    published: '1965-08-01',
    summary: 'Dune\n\n\nTags: Sci-Fi, Classic\n\nArrakis.',
    categories: ['Sci-Fi', 'Classic'],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  };

  it('shows Save book once and Manage e-Readers at most once, with no TAGS text line', () => {
    const html = withProvider(
      <BookDetailModal book={book} onClose={vi.fn()} csrfToken="csrf-1" />,
      true,
    );
    expect(html.split('aria-label="Save book"').length - 1).toBe(1);
    expect(html.split('aria-label="Manage e-Readers"').length - 1).toBeLessThanOrEqual(1);
    expect(html).not.toMatch(/tags\s*:/i);
    expect(html).toContain('Arrakis.');
  });

  it('cleans descriptions: drops a first line equal to the title, tag lines and blank runs', () => {
    expect(cleanDescription('Dune\n\n\nTags: a, b\n\nArrakis.', 'Dune')).toBe('Arrakis.');
    expect(cleanDescription('\n\n  Real text', 'Dune')).toBe('Real text');
    expect(cleanDescription(null, 'Dune')).toBe('');
  });
});
