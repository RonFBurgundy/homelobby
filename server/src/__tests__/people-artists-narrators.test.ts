import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  PeopleSearchResponseSchema,
  PersonPageSchema,
  type AudiobookItem,
  type AuthUser,
  type MusicDiscoveryItem,
  type MusicUnifiedSearchResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import type { AudiobookshelfClient } from '../providers/audiobookshelf.js';
import { createTrackseerrClient } from '../providers/trackseerr/index.js';
import type { MusicRequestProvider } from '../providers/types.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createMusicArtistPersonSource,
  createNarratorPersonSource,
} from '../services/people/index.js';
import type { AudiobookLibrarySource } from '../services/bookLibrary/types.js';

let app: FastifyInstance | undefined;
let db: Database.Database | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  db?.close();
  db = undefined;
  vi.unstubAllGlobals();
});

function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SESSION_SECRET: 'people-artists-narrators-test-secret-0123456789',
  });
}

function makeViewer(id = 1, username = 'alice'): AuthUser {
  return {
    id,
    plexUserId: `plex-${username}`,
    authProvider: 'plex',
    subject: `plex:plex-${username}`,
    username,
    email: `${username}@example.com`,
    thumb: null,
    role: 'user',
  };
}

function makeArtistItem(
  id: string,
  title: string,
  coverUrl: string | null = 'https://cdn.example.com/artist.jpg',
): MusicDiscoveryItem {
  return {
    id,
    itemType: 'artist',
    title,
    artist: '',
    album: null,
    coverUrl,
    releaseDate: null,
    status: null,
    requestStatus: null,
  };
}

function makeAudiobook(overrides: Partial<AudiobookItem> & Pick<AudiobookItem, 'id' | 'title'>): AudiobookItem {
  return {
    libraryId: 'lib-1',
    subtitle: null,
    authors: ['Some Author'],
    narrators: [],
    seriesName: null,
    publishedYear: '2021',
    description: null,
    genres: ['Sci-Fi'],
    durationSeconds: 36000,
    numChapters: 20,
    addedAt: '2026-01-01T00:00:00.000Z',
    coverUrl: `/api/audiobooks/${encodeURIComponent(overrides.id)}/cover`,
    downloadUrl: `/api/audiobooks/${encodeURIComponent(overrides.id)}/download`,
    ...overrides,
  };
}

function makeMockMusicProvider(
  searchUnified: MusicRequestProvider['searchUnified'],
  isConfigured = true,
): MusicRequestProvider {
  const base = createTrackseerrClient({ config: testConfig() });
  return {
    ...base,
    isConfigured,
    searchUnified,
  };
}

function makeMockAudiobookshelfClient(
  listAudiobooks: AudiobookshelfClient['listAudiobooks'],
  isConfigured = true,
): AudiobookshelfClient {
  return {
    isConfigured: () => isConfigured,
    listAudiobooks,
    listItemsPage: async () => ({ configured: isConfigured, items: [], hasMore: false }),
    listCollections: async () => ({ configured: isConfigured, collections: [], series: [] }),
    fetchCover: async () => null,
    fetchDownloadStream: async () => null,
  };
}

async function setupApp(options: {
  readonly trackseerr?: MusicRequestProvider;
  readonly audiobookshelf?: AudiobookshelfClient;
}) {
  // Stub global fetch so core-registered book-authors never hits live Open Library in tests.
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ docs: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
  const cfg = testConfig();
  db = openDatabase(':memory:');
  const user = upsertUser(db, {
    plexUserId: 'plex-alice',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const session = createSession(db, { userId: user.id, ttlDays: 7 }, cfg.sessionSecret);
  const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

  app = await buildApp({
    config: cfg,
    db,
    logger: false,
    startBackgroundWorkers: false,
    ...(options.trackseerr ? { trackseerr: options.trackseerr } : {}),
    ...(options.audiobookshelf ? { audiobookshelf: options.audiobookshelf } : {}),
  });

  return { app, cookie, user };
}

describe('people-artists-narrators', () => {
  describe('music artists (trackseerr)', () => {
    it('returns up to 5 artist hits with openRef to the artist window and 404 on GET /api/people/trackseerr/:id', async () => {
      const artists = [
        makeArtistItem('art-1', 'Daft Punk', 'https://cdn.example.com/daft.jpg'),
        makeArtistItem('art-2', 'Daft Science', 'http://insecure.example.com/ignored.jpg'),
        makeArtistItem('art-3', 'Daft Three'),
        makeArtistItem('art-4', 'Daft Four'),
        makeArtistItem('art-5', 'Daft Five'),
        makeArtistItem('art-6', 'Daft Six'),
      ];
      const searchUnified = vi.fn<MusicRequestProvider['searchUnified']>(async () => ({
        configured: true,
        query: 'Daft',
        artists,
        albums: [],
        tracks: [],
      }));

      const { app: server, cookie } = await setupApp({
        trackseerr: makeMockMusicProvider(searchUnified),
      });

      const searchRes = await server.inject({
        method: 'GET',
        url: '/api/people/search?q=Daft',
        headers: { cookie },
      });
      expect(searchRes.statusCode).toBe(200);
      const parsed = PeopleSearchResponseSchema.parse(searchRes.json());
      expect(parsed.sources).toContainEqual({ id: 'trackseerr', ok: true });

      const artistHits = parsed.people.filter((p) => p.sourceId === 'trackseerr');
      expect(artistHits).toHaveLength(5);
      expect(artistHits[0]).toEqual({
        sourceId: 'trackseerr',
        id: 'art-1',
        name: 'Daft Punk',
        imageUrl: 'https://cdn.example.com/daft.jpg',
        roles: ['artist'],
        knownFor: null,
        openRef: { provider: 'trackseerr', kind: 'artist', id: 'art-1' },
      });
      expect(artistHits[1]?.imageUrl).toBeNull();
      expect(artistHits.map((h) => h.id)).not.toContain('art-6');

      const pageRes = await server.inject({
        method: 'GET',
        url: '/api/people/trackseerr/art-1',
        headers: { cookie },
      });
      expect(pageRes.statusCode).toBe(404);
    });

    it('returns no artist hits for an unlinked user when searchUnified returns empty', async () => {
      const searchUnified = vi.fn<MusicRequestProvider['searchUnified']>(
        async (user): Promise<MusicUnifiedSearchResponse> => {
          if (user.username === 'unlinked') {
            return { configured: true, query: 'Daft Punk', artists: [], albums: [], tracks: [] };
          }
          return {
            configured: true,
            query: 'Daft Punk',
            artists: [makeArtistItem('art-1', 'Daft Punk')],
            albums: [],
            tracks: [],
          };
        },
      );

      const source = createMusicArtistPersonSource({
        id: 'trackseerr',
        label: 'TrackSeerr',
        provider: makeMockMusicProvider(searchUnified),
        featureIds: ['music'],
      });

      const unlinkedHits = await source.search(
        makeViewer(2, 'unlinked'),
        'Daft Punk',
        new AbortController().signal,
      );
      expect(unlinkedHits).toEqual([]);
      expect(searchUnified).toHaveBeenCalledWith(expect.objectContaining({ username: 'unlinked' }), 'Daft Punk');
      expect(await source.getPerson(makeViewer(2, 'unlinked'), 'art-1', new AbortController().signal)).toBeNull();
    });
  });

  describe('audiobook narrators', () => {
    it('searches narrators case/diacritic-insensitively and returns a page with only their audiobooks', async () => {
      const hailMary = makeAudiobook({
        id: 'ab-1',
        title: 'Project Hail Mary',
        narrators: ['Ray Porter'],
        seriesName: null,
        publishedYear: '2021',
      });
      const bobiverse = makeAudiobook({
        id: 'ab-2',
        title: 'We Are Legion (We Are Bob)',
        narrators: ['Ray Porter'],
        seriesName: 'Bobiverse #1',
        publishedYear: '2016',
      });
      const thirdBook = makeAudiobook({
        id: 'ab-3',
        title: 'The Apollo Murders',
        narrators: ['Ray Porter'],
        publishedYear: '2021',
      });
      const otherNarratorBook = makeAudiobook({
        id: 'ab-4',
        title: 'Ray of Light',
        narrators: ['R.C. Bray'],
        publishedYear: '2020',
      });
      const diacriticBook = makeAudiobook({
        id: 'ab-5',
        title: 'Café Tales',
        narrators: ['José García'],
        publishedYear: '2022',
      });

      const listAudiobooks = vi.fn<AudiobookshelfClient['listAudiobooks']>(async (params) => {
        const q = params?.q?.toLowerCase() ?? '';
        if (q.includes('jose') || q.includes('josé')) {
          return { configured: true, items: [diacriticBook], total: 1 };
        }
        const items = [hailMary, bobiverse, thirdBook, otherNarratorBook];
        return {
          configured: true,
          items,
          total: items.length,
        };
      });

      const { app: server, cookie } = await setupApp({
        audiobookshelf: makeMockAudiobookshelfClient(listAudiobooks),
      });

      // Search matches Ray Porter (case-insensitive) and excludes R.C. Bray; knownFor capped at 2 titles.
      const searchRes = await server.inject({
        method: 'GET',
        url: '/api/people/search?q=ray%20porter',
        headers: { cookie },
      });
      expect(searchRes.statusCode).toBe(200);
      const parsedSearch = PeopleSearchResponseSchema.parse(searchRes.json());
      expect(parsedSearch.sources).toContainEqual({ id: 'audiobook-narrators', ok: true });

      const narratorHits = parsedSearch.people.filter((p) => p.sourceId === 'audiobook-narrators');
      expect(narratorHits).toEqual([
        {
          sourceId: 'audiobook-narrators',
          id: 'Ray%20Porter',
          name: 'Ray Porter',
          imageUrl: null,
          roles: ['narrator'],
          knownFor: 'Project Hail Mary, We Are Legion (We Are Bob)',
          openRef: null,
        },
      ]);

      // Diacritic-insensitive search: "jose garcia" matches "José García".
      const diacriticRes = await server.inject({
        method: 'GET',
        url: '/api/people/search?q=jose%20garcia',
        headers: { cookie },
      });
      expect(diacriticRes.statusCode).toBe(200);
      const parsedDiacritic = PeopleSearchResponseSchema.parse(diacriticRes.json());
      const diacriticHits = parsedDiacritic.people.filter(
        (p) => p.sourceId === 'audiobook-narrators',
      );
      expect(diacriticHits).toHaveLength(1);
      expect(diacriticHits[0]?.name).toBe('José García');

      // Narrator page lists only Ray Porter's audiobooks, not R.C. Bray's.
      const pageRes = await server.inject({
        method: 'GET',
        url: '/api/people/audiobook-narrators/Ray%20Porter',
        headers: { cookie },
      });
      expect(pageRes.statusCode).toBe(200);
      const page = PersonPageSchema.parse(pageRes.json());
      expect(page).toEqual({
        sourceId: 'audiobook-narrators',
        id: 'Ray%20Porter',
        name: 'Ray Porter',
        imageUrl: null,
        bio: null,
        facts: [],
        roles: ['narrator'],
        rows: [
          {
            key: 'in-library',
            title: 'In your library',
            credits: [
              {
                ref: { provider: 'audiobookshelf', kind: 'audiobook', id: 'ab-1' },
                title: 'Project Hail Mary',
                subtitle: null,
                imageUrl: '/api/audiobooks/ab-1/cover',
                year: 2021,
                mediaType: 'audiobook',
                availability: 'available',
                role: 'narrator',
                seed: hailMary,
              },
              {
                ref: { provider: 'audiobookshelf', kind: 'audiobook', id: 'ab-2' },
                title: 'We Are Legion (We Are Bob)',
                subtitle: 'Bobiverse #1',
                imageUrl: '/api/audiobooks/ab-2/cover',
                year: 2016,
                mediaType: 'audiobook',
                availability: 'available',
                role: 'narrator',
                seed: bobiverse,
              },
              {
                ref: { provider: 'audiobookshelf', kind: 'audiobook', id: 'ab-3' },
                title: 'The Apollo Murders',
                subtitle: null,
                imageUrl: '/api/audiobooks/ab-3/cover',
                year: 2021,
                mediaType: 'audiobook',
                availability: 'available',
                role: 'narrator',
                seed: thirdBook,
              },
            ],
          },
        ],
        links: [],
      });

      // Unknown narrator -> 404.
      const missingRes = await server.inject({
        method: 'GET',
        url: '/api/people/audiobook-narrators/Nobody%20Here',
        headers: { cookie },
      });
      expect(missingRes.statusCode).toBe(404);
    });

    it('caps narrator search results at 5 hits', async () => {
      const items: AudiobookItem[] = Array.from({ length: 7 }, (_, i) =>
        makeAudiobook({
          id: `ab-${i}`,
          title: `Book ${i}`,
          narrators: [`Smith ${i}`],
        }),
      );
      const source = createNarratorPersonSource({
        audiobooks: (): AudiobookLibrarySource => ({
          sourceId: 'audiobookshelf',
          label: 'Audiobookshelf',
          isAvailable: () => true,
          listAudiobooks: async () => ({ configured: true, items, total: items.length }),
          fetchCover: async () => null,
          fetchDownloadStream: async () => null,
        }),
      });

      const hits = await source.search(makeViewer(), 'Smith', new AbortController().signal);
      expect(hits).toHaveLength(5);
    });

    it('scans listItemsPage when listAudiobooks({ q }) does not match narrator names', async () => {
      const lotr = makeAudiobook({
        id: 'ab-lotr',
        title: 'The Fellowship of the Ring',
        narrators: ['Rob Inglis'],
      });
      const hobbit = makeAudiobook({
        id: 'ab-hobbit',
        title: 'The Hobbit',
        narrators: ['Rob Inglis'],
      });
      const listItemsPage = vi.fn(async ({ page }: { page: number; limit: number }) => ({
        configured: true,
        items: page === 0 ? [lotr, hobbit] : [],
        hasMore: false,
      }));
      const librarySource: AudiobookLibrarySource = {
        sourceId: 'audiobookshelf',
        label: 'Audiobookshelf',
        isAvailable: () => true,
        listAudiobooks: async () => ({ configured: true, items: [], total: 0 }),
        listItemsPage,
        fetchCover: async () => null,
        fetchDownloadStream: async () => null,
      };
      const source = createNarratorPersonSource({
        audiobooks: () => librarySource,
      });

      const hits = await source.search(makeViewer(), 'Rob Inglis', new AbortController().signal);
      expect(hits).toEqual([
        {
          id: 'Rob%20Inglis',
          name: 'Rob Inglis',
          imageUrl: null,
          roles: ['narrator'],
          knownFor: 'The Fellowship of the Ring, The Hobbit',
          openRef: null,
        },
      ]);

      const page = await source.getPerson(makeViewer(), 'Rob%20Inglis', new AbortController().signal);
      expect(page?.name).toBe('Rob Inglis');
      expect(page?.rows[0]?.credits.map((c) => c.title)).toEqual([
        'The Fellowship of the Ring',
        'The Hobbit',
      ]);
      expect(listItemsPage).toHaveBeenCalledTimes(1);
    });

    it('does not register narrator source when no audiobook library is configured', async () => {
      const { app: server, cookie } = await setupApp({});

      const searchRes = await server.inject({
        method: 'GET',
        url: '/api/people/search?q=Ray%20Porter',
        headers: { cookie },
      });
      expect(searchRes.statusCode).toBe(200);
      const parsed = PeopleSearchResponseSchema.parse(searchRes.json());
      expect(parsed.sources.map((s) => s.id)).not.toContain('audiobook-narrators');
      expect(parsed.people).toEqual([]);

      const pageRes = await server.inject({
        method: 'GET',
        url: '/api/people/audiobook-narrators/Ray%20Porter',
        headers: { cookie },
      });
      expect(pageRes.statusCode).toBe(404);
    });
  });
});
