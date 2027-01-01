import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LibraryFormatsLookup } from '../../hooks';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookDiscoverRow,
  BookItem,
  MusicDiscoveryItem,
  MusicDiscoveryRow,
  RecentRequestItem,
  SeerrDiscoverRow,
  SeerrMediaItem,
} from '@homelobby/shared';
import { browseRowKey, listBrowseSources, registerBrowseSource, unregisterBrowseSource } from '../browse';
import type { BrowseCollectionSource } from '../browse';
import { computeActiveRowKeys, type ActiveRowKeysInput } from '../../discover/activeRowKeys';
import { composeUnifiedRows, type UnifiedRowEntry, type UnifiedRowsActions } from '../../discover/unifiedRows';
import {
  buildAudiobookRows,
  buildBooksRows,
  buildBrowseRows,
  buildMusicRows,
  buildRecentRows,
  buildSeerrRows,
  buildWatchlistRows,
} from '../../discover/providers';
import type { BrowseEntitiesBySource } from '../../discover/providers/browse';
import { splitSeerrRows } from '../../discover/utils';

const noop = (): void => undefined;

function seerrItem(id: number, mediaType: 'movie' | 'tv'): SeerrMediaItem {
  return {
    id,
    mediaType,
    title: `Title ${id}`,
    overview: '',
    releaseDate: null,
    posterUrl: null,
    voteAverage: null,
    status: 'unknown',
  };
}

function seerrRow(key: string, title: string, feed: 'movies' | 'tv', items: SeerrMediaItem[]): SeerrDiscoverRow {
  return { key, title, feed, items };
}

function musicItem(id: string): MusicDiscoveryItem {
  return {
    id,
    itemType: 'album',
    title: `Album ${id}`,
    artist: 'Artist',
    album: null,
    coverUrl: null,
    releaseDate: null,
    status: null,
    requestStatus: null,
  };
}

function musicRow(key: string, title: string, items: MusicDiscoveryItem[]): MusicDiscoveryRow {
  return { key, title, kind: 'for-me', items };
}

function bookDiscoverItem(id: string): BookDiscoverItem {
  return {
    id,
    title: `Book ${id}`,
    authors: [],
    year: null,
    coverUrl: null,
    description: null,
    rating: null,
    isbn: null,
    seriesName: null,
    seriesPosition: null,
    provider: 'hardcover',
    genres: [],
  };
}

function bookRow(key: string, title: string, items: BookDiscoverItem[]): BookDiscoverRow {
  return { key, title, items };
}

const NEW_BOOK: BookItem = {
  id: 1,
  title: 'Library Book',
  authors: [],
  summary: '',
  published: null,
  categories: [],
  hasCover: false,
  formats: [],
};

const AUDIOBOOK: AudiobookItem = {
  id: 'ab1',
  libraryId: 'lib',
  title: 'An Audiobook',
  subtitle: null,
  authors: [],
  narrators: [],
  seriesName: null,
  publishedYear: null,
  description: null,
  genres: [],
  durationSeconds: null,
  numChapters: null,
  addedAt: null,
  coverUrl: '/c',
  downloadUrl: '/d',
};

const RECENT: RecentRequestItem = {
  id: 'r1',
  sourceId: 'seerr',
  domain: 'movie',
  mediaType: 'movie',
  externalId: null,
  title: 'Requested',
  subtitle: null,
  imageUrl: null,
  status: 'pending',
  requestedBy: null,
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  group: null,
  book: null,
};

const TEST_SOURCE: BrowseCollectionSource = {
  id: 'testsrc',
  rowTitle: 'Test Source',
  listEntities: () => Promise.resolve([]),
  loadPage: () => Promise.reject(new Error('unused')),
  itemKey: () => 'unused',
  renderItem: () => null,
  onOpenItem: noop,
};

const seerrRows: SeerrDiscoverRow[] = [
  seerrRow('trending', 'Trending', 'movies', [seerrItem(1, 'movie'), seerrItem(2, 'tv')]),
  seerrRow('movies', 'Popular Movies', 'movies', [seerrItem(3, 'movie')]),
  seerrRow('tv', 'Popular TV', 'tv', [seerrItem(4, 'tv')]),
  seerrRow('genre_action', 'Action', 'movies', [seerrItem(5, 'movie')]),
];

const musicRows: MusicDiscoveryRow[] = [
  musicRow('a', 'Row A', [musicItem('1')]),
  musicRow('b', 'Row B', [musicItem('2')]),
  musicRow('c', 'Row C', [musicItem('3')]),
];

const bookDiscoverRows: BookDiscoverRow[] = [
  bookRow('trending', 'Trending books', [bookDiscoverItem('b1')]),
  bookRow('scifi', 'Sci-Fi', [bookDiscoverItem('b2')]),
];

const audiobookDiscoverRows: BookDiscoverRow[] = [bookRow('ab_trending', 'Trending Audiobooks', [bookDiscoverItem('b3')])];

interface UnifiedRowsData {
  readonly recentRequests: readonly RecentRequestItem[];
  readonly watchlist: readonly SeerrMediaItem[];
  readonly seerrConfigured: boolean;
  readonly seerrSplit: ReturnType<typeof splitSeerrRows>;
  readonly browseEntities: BrowseEntitiesBySource;
  readonly topMusicRows: readonly MusicDiscoveryRow[];
  readonly trendingBooksRow: BookDiscoverRow | null;
  readonly booksConfigured: boolean;
  readonly newBooks: readonly BookItem[];
  readonly audiobooksConfigured: boolean;
  readonly newAudiobooks: readonly AudiobookItem[];
  readonly libraryFormats: LibraryFormatsLookup;
}

/** Same composition DiscoverView performs: provider builders, concatenated in provider order. */
function buildUnifiedRows(data: UnifiedRowsData, a: UnifiedRowsActions): UnifiedRowEntry[] {
  return composeUnifiedRows({
    recent: buildRecentRows(data.recentRequests, a),
    watchlist: buildWatchlistRows(data.watchlist, null, null, { ...a, signInAgain: () => undefined }),
    seerr: buildSeerrRows(data.seerrConfigured, data.seerrSplit, a),
    browse: buildBrowseRows(data.browseEntities),
    music: buildMusicRows(data.topMusicRows, a),
    books: buildBooksRows(
      data.trendingBooksRow,
      data.booksConfigured,
      data.newBooks,
      data.libraryFormats,
      a,
    ),
    audiobooks: buildAudiobookRows(data.audiobooksConfigured, data.newAudiobooks, a),
  });
}

function fullData(): UnifiedRowsData {
  return {
    recentRequests: [RECENT],
    watchlist: [seerrItem(9, 'movie')],
    seerrConfigured: true,
    seerrSplit: splitSeerrRows(seerrRows),
    browseEntities: { testsrc: [{ id: 'e1', name: 'E1', logoUrl: null }] },
    topMusicRows: musicRows.slice(0, 2),
    trendingBooksRow: bookDiscoverRows[0] ?? null,
    booksConfigured: true,
    newBooks: [NEW_BOOK],
    audiobooksConfigured: true,
    newAudiobooks: [AUDIOBOOK],
    libraryFormats: {
      has: (title, format) => format === 'audiobook' && title.toLowerCase() === 'an audiobook',
      isPending: () => false,
      ensure: () => undefined,
    },
  };
}

const actions: UnifiedRowsActions = {
  renderRecentRow: () => <div />,
  openSeerrDetail: noop,
  openMusicDetail: noop,
  openBook: noop,
  openAudiobook: noop,
  openDiscoverBook: noop,
  openComic: noop,
  openPodcast: noop,
  openPodcastEpisode: noop,
  onNavigate: noop,
  setFilter: noop,
  loadMoreMusicRow: () => Promise.resolve(),
};

describe('Discover unified (all) row keys', () => {
  beforeEach(() => {
    registerBrowseSource(TEST_SOURCE);
  });
  afterEach(() => {
    unregisterBrowseSource(TEST_SOURCE.id);
  });

  it('produces today\'s keys and titles in today\'s order with everything configured', () => {
    const entries = buildUnifiedRows(fullData(), actions);
    const keys = entries.map((e) => e.key);
    expect(keys).toEqual([
      'recently_requested',
      'seerr_watchlist',
      'trending_movies',
      'popular_movies',
      'trending_tv',
      'popular_tv',
      'seerr_genre_action',
      browseRowKey('testsrc'),
      'music-a',
      'music-b',
      'books_trending',
      'books_new',
      'audiobooks_new',
    ]);
    expect(entries.map((e) => e.title)).toEqual([
      'Recently requested',
      'Your watchlist',
      'Trending movies',
      'Popular Movies',
      'Trending TV',
      'Popular TV',
      'Action',
      'Test Source',
      'Row A',
      'Row B',
      'Trending books',
      'New in Library',
      'New audiobooks',
    ]);
  });

  it('has no per-studio rows: one Studios browse row sits right after Networks', () => {
    const entries = buildUnifiedRows(
      {
        ...fullData(),
        seerrSplit: splitSeerrRows([
          ...seerrRows,
          seerrRow('studio_420', 'Marvel Studios', 'movies', [seerrItem(6, 'movie')]),
        ]),
        browseEntities: {
          'seerr-networks': [{ id: '213', name: 'Netflix', logoUrl: null }],
          'seerr-studios': [{ id: '420', name: 'Marvel Studios', logoUrl: null }],
        },
      },
      actions,
    );
    const browseKeys = entries.map((e) => e.key).filter((k) => k.startsWith('browse_'));
    expect(browseKeys).toEqual([browseRowKey('seerr-networks'), browseRowKey('seerr-studios')]);
    expect(listBrowseSources().map((s) => s.id).slice(0, 2)).toEqual(['seerr-networks', 'seerr-studios']);
    expect(entries.find((e) => e.title === 'Studios')?.key).toBe('browse_seerr-studios');
  });

  it('omits rows of unconfigured or empty integrations', () => {
    const entries = buildUnifiedRows(
      {
        ...fullData(),
        recentRequests: [],
        watchlist: [],
        seerrConfigured: false,
        browseEntities: {},
        topMusicRows: [],
        trendingBooksRow: null,
        booksConfigured: false,
        audiobooksConfigured: false,
      },
      actions,
    );
    expect(entries.map((e) => e.key)).toEqual([]);
  });
});

describe('Discover active row keys per filter', () => {
  const base: ActiveRowKeysInput = {
    filter: 'all',
    visibleRowKeys: ['recently_requested', 'books_new'],
    showFilteredRecentRow: true,
    allMusicRows: musicRows,
    nonEmptyBookDiscoverRows: bookDiscoverRows,
    audiobookTabDiscoverRows: audiobookDiscoverRows,
    booksConfigured: true,
    newBooksCount: 1,
    popularBooksCount: 1,
    audiobooksConfigured: true,
    newAudiobooksCount: 1,
  };

  it('all: visible unified keys', () => {
    expect(computeActiveRowKeys(base)).toEqual(['recently_requested', 'books_new']);
  });

  it('music: recent + one key per music row', () => {
    expect(computeActiveRowKeys({ ...base, filter: 'music' })).toEqual([
      'recently_requested',
      'music-tab-a',
      'music-tab-b',
      'music-tab-c',
    ]);
  });

  it('books: recent, discover rows, library rows, audiobooks', () => {
    expect(computeActiveRowKeys({ ...base, filter: 'books' })).toEqual([
      'recently_requested',
      'book-discover-trending',
      'book-discover-scifi',
      'books-new',
      'books-popular',
      'audiobooks_new',
    ]);
  });

  it('audiobooks: recent, new audiobooks, discover rows', () => {
    expect(computeActiveRowKeys({ ...base, filter: 'audiobooks' })).toEqual([
      'recently_requested',
      'audiobooks-tab-new',
      'audiobooks-discover-ab_trending',
    ]);
  });

  it('movies/tv have no focus rows; recent row is dropped when hidden', () => {
    expect(computeActiveRowKeys({ ...base, filter: 'movies' })).toEqual([]);
    expect(computeActiveRowKeys({ ...base, filter: 'tv' })).toEqual([]);
    expect(
      computeActiveRowKeys({ ...base, filter: 'music', showFilteredRecentRow: false }),
    ).toEqual(['music-tab-a', 'music-tab-b', 'music-tab-c']);
  });
});
