import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  LibraryGenreItemsResponseSchema,
  LibraryGenresResponseSchema,
  RecentComicsResponseSchema,
  RecentPodcastEpisodesResponseSchema,
  SavedItemsResponseSchema,
  type SaveItemRequest,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, subjectFor, upsertUser } from '../db/index.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import {
  createDefaultIntegrationRegistry,
  createKavitaDescriptor,
  createKomgaDescriptor,
} from '../integrations/descriptors.js';
import { createIntegrationRegistry, type IntegrationRegistry } from '../integrations/registry.js';
import { createAudiobookshelfClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createCollectService,
  InvalidCollectItemIdError,
} from '../services/collect/index.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  createPodcastTitleSources,
} from '../services/libraryIndex/index.js';
import {
  createPodcastSourceRegistry,
  type PodcastSource,
} from '../services/podcasts/index.js';

const ABS_KEY = 'abs-secret-token-xyz';
const ABS_BASE = 'http://192.168.1.11:13378';
const KOMGA_KEY = 'komga-secret-key-xyz';
const KOMGA_BASE = 'http://192.168.1.12:25600';
const KAVITA_KEY = 'kavita-secret-key-xyz';
const KAVITA_BASE = 'http://192.168.1.13:5000';

const silent = { info: vi.fn(), warn: vi.fn() };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const ABS_LIBRARIES = {
  libraries: [{ id: 'lib_pods', mediaType: 'podcast', path: '/srv/secret/podcasts' }],
};

const ABS_PODCAST = {
  id: 'li_pod1',
  mediaType: 'podcast',
  path: '/srv/secret/podcasts/TechTalk',
  media: {
    numEpisodes: 2,
    metadata: {
      title: 'Tech Talk',
      author: 'Jane Host',
      description: '<p>Deep dives into software</p>',
      genres: ['Technology', 'News'],
      feedUrl: 'https://private.example/feed?token=secret',
    },
    episodes: [],
  },
};

const ABS_RECENT_EPISODES = {
  episodes: [
    {
      id: 'ep_2',
      libraryItemId: 'li_pod1',
      podcast: {
        id: 'pod_internal_1',
        libraryItemId: 'li_pod1',
        metadata: { title: 'Tech Talk', author: 'Jane Host' },
      },
      title: 'Episode Two',
      description: '<p>Second <b>episode</b> &amp; notes</p>',
      publishedAt: Date.UTC(2026, 1, 10, 12, 0, 0),
      duration: 1800,
      size: 24_000_000,
      season: '1',
      episode: '2',
      audioFile: {
        ino: 'ino-secret-2',
        duration: 1800,
        metadata: { filename: 'ep2.mp3', size: 24_000_000, path: '/srv/secret/podcasts/ep2.mp3' },
      },
    },
    {
      id: 'ep_1',
      libraryItemId: 'li_pod1',
      podcast: {
        id: 'pod_internal_1',
        libraryItemId: 'li_pod1',
        metadata: { title: 'Tech Talk', author: 'Jane Host' },
      },
      title: 'Episode One',
      subtitle: 'Pilot summary',
      publishedAt: Date.UTC(2026, 1, 1, 12, 0, 0),
      audioFile: {
        ino: 'ino-secret-1',
        duration: 900,
        metadata: { filename: 'ep1.mp3', size: 12_000_000, path: '/srv/secret/podcasts/ep1.mp3' },
      },
    },
  ],
};

function createAbsFetch(opts: { readonly hasPodcastLibrary?: boolean } = {}) {
  const calls: string[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push(url);
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (path === '/api/libraries') {
      return json(opts.hasPodcastLibrary === false ? { libraries: [] } : ABS_LIBRARIES);
    }
    if (path === '/api/libraries/lib_pods/items') {
      return json({ results: [ABS_PODCAST], total: 1 });
    }
    if (path === '/api/libraries/lib_pods/recent-episodes') {
      return json(ABS_RECENT_EPISODES);
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls };
}

function createKomgaFetch() {
  const calls: Array<{ url: string; body: string | null }> = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push({ url, body: typeof init?.body === 'string' ? init.body : null });
    const parsed = new URL(url);
    if (parsed.pathname === '/api/v1/libraries') {
      return json([{ id: 'L1', name: 'Comics', root: '/srv/secret/komga' }]);
    }
    if (parsed.pathname === '/api/v1/series/list') {
      return json({
        content: [
          {
            id: 'S1',
            libraryId: 'L1',
            created: '2026-02-05T10:00:00Z',
            url: '/srv/secret/komga/S1',
            booksCount: 4,
            metadata: {
              title: 'Saga',
              summary: 'Space epic',
              publisher: 'Image',
              status: 'ONGOING',
              genres: ['Action', 'Sci-Fi'],
            },
            booksMetadata: { authors: [{ name: 'Brian K. Vaughan' }] },
          },
          {
            id: 'S2',
            libraryId: 'L1',
            created: '2026-02-01T10:00:00Z',
            url: '/srv/secret/komga/S2',
            booksCount: 2,
            metadata: {
              title: 'Older Komga',
              genres: ['Drama'],
            },
            booksMetadata: { authors: [] },
          },
        ],
        last: true,
        totalElements: 2,
      });
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls };
}

function createKavitaFetch() {
  const calls: Array<{ url: string; body: string | null }> = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push({ url, body: typeof init?.body === 'string' ? init.body : null });
    const parsed = new URL(url);
    if (parsed.pathname === '/api/Library/libraries') {
      return json([{ id: 3, name: 'Manga', folders: ['/srv/secret/kavita'] }]);
    }
    if (parsed.pathname === '/api/Series/recently-added-v2') {
      return json([
        {
          id: 77,
          name: 'Newest Kavita',
          originalName: 'Newest Kavita',
          libraryId: 3,
          created: '2026-02-10T10:00:00Z',
          folderPath: '/srv/secret/kavita/Newest',
        },
        {
          id: 78,
          name: 'Middle Kavita',
          originalName: 'Middle Kavita',
          libraryId: 3,
          created: '2026-02-03T10:00:00Z',
          folderPath: '/srv/secret/kavita/Middle',
        },
      ]);
    }
    if (parsed.pathname === '/api/Series/v2') {
      return json([], 200, {
        Pagination: JSON.stringify({ currentPage: 1, itemsPerPage: 100, totalItems: 0, totalPages: 1 }),
      });
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls };
}

function makeFakePodcastSource(overrides: Partial<PodcastSource> = {}): PodcastSource {
  return {
    sourceId: 'fakecast',
    isAvailable: () => true,
    async list() {
      return {
        hasMore: false,
        items: [
          {
            sourceId: 'fakecast',
            id: 'fc-1',
            title: 'Fake Science Show',
            author: 'Dr. Fake',
            description: 'Mock podcast',
            episodeCount: 1,
            genres: ['Science', 'Technology'],
            coverUrl: '/api/podcasts/fakecast/fc-1/cover',
          },
        ],
      };
    },
    async recentEpisodes() {
      return [
        {
          id: 'fce-1',
          sourceId: 'fakecast',
          podcastId: 'fc-1',
          podcastTitle: 'Fake Science Show',
          genres: ['Science'],
          title: 'Fake Latest Episode',
          description: 'Just aired',
          publishedAt: '2026-02-12T00:00:00.000Z',
          durationSeconds: 600,
          sizeBytes: 5000,
          season: null,
          episode: '1',
          coverUrl: '/api/podcasts/fakecast/fc-1/cover',
          downloadUrl: '/api/podcasts/fakecast/fc-1/episodes/fce-1/download',
        },
      ];
    },
    async get() {
      return null;
    },
    async fetchCover() {
      return null;
    },
    async fetchEpisodeDownload() {
      return null;
    },
    ...overrides,
  };
}

describe('comics and podcasts library parity', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('unexpected global fetch in tests');
      }),
    );
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
    vi.unstubAllGlobals();
  });

  async function setup(opts: {
    readonly abs?: boolean;
    readonly absHasPodcastLibrary?: boolean;
    readonly komga?: boolean;
    readonly kavita?: boolean;
    readonly denied?: readonly string[];
    readonly extraPodcastSources?: readonly PodcastSource[];
  } = {}) {
    const absHarness = createAbsFetch({ hasPodcastLibrary: opts.absHasPodcastLibrary ?? true });
    const komgaHarness = createKomgaFetch();
    const kavitaHarness = createKavitaFetch();

    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      ...(opts.abs === false ? {} : { AUDIOBOOKSHELF_URL: ABS_BASE, AUDIOBOOKSHELF_API_KEY: ABS_KEY }),
      ...(opts.komga === false ? {} : { KOMGA_URL: KOMGA_BASE, KOMGA_API_KEY: KOMGA_KEY }),
      ...(opts.kavita === false ? {} : { KAVITA_URL: KAVITA_BASE, KAVITA_API_KEY: KAVITA_KEY }),
    });

    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-parity-user',
      username: 'parity',
      email: 'parity@example.com',
      thumb: null,
      role: 'user',
    });
    if (opts.denied) {
      replaceUserDeniedFeatures(db, subjectFor('plex', 'plex-parity-user'), opts.denied);
    }
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;
    const csrf = session.csrfToken;

    const audiobookshelf = createAudiobookshelfClient({ config, fetchImpl: absHarness.fetchImpl });
    const komgaDescriptor = createKomgaDescriptor({ fetchImpl: komgaHarness.fetchImpl });
    const kavitaDescriptor = createKavitaDescriptor({ fetchImpl: kavitaHarness.fetchImpl });
    const integrations: IntegrationRegistry = createIntegrationRegistry(
      createDefaultIntegrationRegistry()
        .list()
        .map((d) => {
          if (d.slug === komgaDescriptor.slug) return komgaDescriptor;
          if (d.slug === kavitaDescriptor.slug) return kavitaDescriptor;
          return d;
        }),
    );

    const titleSources = createLibraryTitleSourceRegistry();

    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      audiobookshelf,
      integrations,
      libraryTitleSources: titleSources,
      ...(opts.extraPodcastSources ? { extraPodcastSources: opts.extraPodcastSources } : {}),
    });
    if (opts.abs !== false) {
      await audiobookshelf.refreshPodcastLibraries?.();
    }

    const indexService = createLibraryIndexService({ db, sources: titleSources, logger: silent });

    return {
      app,
      db,
      cookie,
      csrf,
      absHarness,
      komgaHarness,
      kavitaHarness,
      titleSources,
      indexService,
    };
  }

  describe('saved items (/api/saved)', () => {
    it('allows saving and unsaving source-qualified comics and podcasts via /api/saved', async () => {
      const h = await setup();

      const saveComic: SaveItemRequest = {
        kind: 'comic',
        itemId: 'komga:S1',
        title: 'Saga',
        authors: ['Brian K. Vaughan'],
        coverUrl: '/api/comics/komga/S1/cover',
      };
      const putComic = await h.app.inject({
        method: 'PUT',
        url: '/api/saved',
        headers: { cookie: h.cookie, [CSRF_HEADER_NAME]: h.csrf },
        payload: saveComic,
      });
      expect(putComic.statusCode).toBe(200);

      const savePodcast: SaveItemRequest = {
        kind: 'podcast',
        itemId: 'audiobookshelf:li_pod1',
        title: 'Tech Talk',
        authors: ['Jane Host'],
        coverUrl: '/api/podcasts/audiobookshelf/li_pod1/cover',
      };
      const putPodcast = await h.app.inject({
        method: 'PUT',
        url: '/api/saved',
        headers: { cookie: h.cookie, [CSRF_HEADER_NAME]: h.csrf },
        payload: savePodcast,
      });
      expect(putPodcast.statusCode).toBe(200);

      const listRes = await h.app.inject({
        method: 'GET',
        url: '/api/saved',
        headers: { cookie: h.cookie },
      });
      expect(listRes.statusCode).toBe(200);
      const listed = SavedItemsResponseSchema.parse(listRes.json());
      expect(listed.items.map((i) => `${i.kind}/${i.itemId}`)).toEqual(
        expect.arrayContaining(['comic/komga:S1', 'podcast/audiobookshelf:li_pod1']),
      );

      const delComic = await h.app.inject({
        method: 'DELETE',
        url: '/api/saved/comic/komga:S1',
        headers: { cookie: h.cookie, [CSRF_HEADER_NAME]: h.csrf },
      });
      expect(delComic.statusCode).toBe(200);
      expect(SavedItemsResponseSchema.parse(delComic.json()).items.map((i) => i.kind)).toEqual([
        'podcast',
      ]);

      const delPodcast = await h.app.inject({
        method: 'DELETE',
        url: '/api/saved/podcast/audiobookshelf:li_pod1',
        headers: { cookie: h.cookie, [CSRF_HEADER_NAME]: h.csrf },
      });
      expect(delPodcast.statusCode).toBe(200);
      expect(SavedItemsResponseSchema.parse(delPodcast.json()).items).toEqual([]);
    });

    it('rejects comic and podcast ids without a source-qualified <sourceId>:<id> prefix', async () => {
      const h = await setup();

      for (const bad of [
        { kind: 'comic', itemId: 'S1' },
        { kind: 'comic', itemId: ':S1' },
        { kind: 'comic', itemId: 'komga:' },
        { kind: 'comic', itemId: 'komga:bad/id' },
        { kind: 'podcast', itemId: 'li_pod1' },
        { kind: 'podcast', itemId: ':li_pod1' },
        { kind: 'podcast', itemId: 'audiobookshelf:' },
        { kind: 'podcast', itemId: 'BAD_SOURCE:li_pod1' },
      ]) {
        const res = await h.app.inject({
          method: 'PUT',
          url: '/api/saved',
          headers: { cookie: h.cookie, [CSRF_HEADER_NAME]: h.csrf },
          payload: {
            kind: bad.kind,
            itemId: bad.itemId,
            title: 'Bad Id Item',
            authors: [],
            coverUrl: null,
          },
        });
        expect(res.statusCode, `${bad.kind}:${bad.itemId}`).toBe(400);
      }

      const collect = createCollectService({
        db: h.db,
        kinds: ['audiobook', 'comic', 'podcast'],
      });
      expect(() =>
        collect.save(1, {
          kind: 'comic',
          itemId: 'unqualified',
          title: 'X',
          authors: [],
          coverUrl: null,
        }),
      ).toThrow(InvalidCollectItemIdError);

      // Audiobook ids continue to work without a source prefix.
      const abRes = await h.app.inject({
        method: 'PUT',
        url: '/api/saved',
        headers: { cookie: h.cookie, [CSRF_HEADER_NAME]: h.csrf },
        payload: {
          kind: 'audiobook',
          itemId: 'ab-1',
          title: 'Audio Book',
          authors: [],
          coverUrl: null,
        },
      });
      expect(abRes.statusCode).toBe(200);
    });
  });

  describe('library genres and podcast/comic indexing', () => {
    it('indexes ABS podcast titles and genres and Komga comic genres into /api/library/genres', async () => {
      const h = await setup({ kavita: false });
      await h.indexService.refresh();

      const genresRes = await h.app.inject({
        method: 'GET',
        url: '/api/library/genres',
        headers: { cookie: h.cookie },
      });
      expect(genresRes.statusCode).toBe(200);
      const genres = LibraryGenresResponseSchema.parse(genresRes.json()).genres;
      expect(genres).toEqual(
        expect.arrayContaining([
          { name: 'News', itemCount: 1, format: 'podcast' },
          { name: 'Technology', itemCount: 1, format: 'podcast' },
          { name: 'Action', itemCount: 1, format: 'comic' },
          { name: 'Sci-Fi', itemCount: 1, format: 'comic' },
        ]),
      );

      const techRes = await h.app.inject({
        method: 'GET',
        url: '/api/library/genres/Technology',
        headers: { cookie: h.cookie },
      });
      expect(techRes.statusCode).toBe(200);
      expect(LibraryGenreItemsResponseSchema.parse(techRes.json())).toEqual({
        genre: 'Technology',
        items: [
          {
            externalId: 'li_pod1',
            title: 'Tech Talk',
            authors: ['Jane Host'],
            coverUrl: '/api/podcasts/audiobookshelf/li_pod1/cover',
            format: 'podcast',
          },
        ],
      });

      const actionRes = await h.app.inject({
        method: 'GET',
        url: '/api/library/genres/Action',
        headers: { cookie: h.cookie },
      });
      expect(actionRes.statusCode).toBe(200);
      expect(LibraryGenreItemsResponseSchema.parse(actionRes.json())).toEqual({
        genre: 'Action',
        items: [
          {
            externalId: 'S1',
            title: 'Saga',
            authors: ['Brian K. Vaughan'],
            coverUrl: '/api/comics/komga/S1/cover',
            format: 'comic',
          },
        ],
      });
    });

    it('indexes a fake second podcast source with no core edit and enforces page cap', async () => {
      const fake = makeFakePodcastSource();
      const h = await setup({ abs: false, komga: false, kavita: false, extraPodcastSources: [fake] });
      await h.indexService.refresh();

      expect(h.titleSources.list().some((s) => s.id === 'podcast-fakecast' && s.format === 'podcast')).toBe(
        true,
      );

      const genresRes = await h.app.inject({
        method: 'GET',
        url: '/api/library/genres',
        headers: { cookie: h.cookie },
      });
      expect(LibraryGenresResponseSchema.parse(genresRes.json()).genres).toEqual([
        { name: 'Science', itemCount: 1, format: 'podcast' },
        { name: 'Technology', itemCount: 1, format: 'podcast' },
      ]);

      const scienceRes = await h.app.inject({
        method: 'GET',
        url: '/api/library/genres/Science',
        headers: { cookie: h.cookie },
      });
      expect(LibraryGenreItemsResponseSchema.parse(scienceRes.json())).toEqual({
        genre: 'Science',
        items: [
          {
            externalId: 'fc-1',
            title: 'Fake Science Show',
            authors: ['Dr. Fake'],
            coverUrl: '/api/podcasts/fakecast/fc-1/cover',
            format: 'podcast',
          },
        ],
      });

      const lookup = h.indexService.lookup([{ title: 'Fake Science Show', authors: ['Dr. Fake'] }]);
      expect(lookup.itemMatches[0]?.[0]).toMatchObject({
        format: 'podcast',
        sourceId: 'podcast-fakecast',
        externalId: 'fc-1',
      });

      // Verify page cap stops endless pagination.
      const warn = vi.fn();
      const endlessRegistry = createPodcastSourceRegistry([
        makeFakePodcastSource({
          sourceId: 'endless',
          async list({ page }) {
            return {
              hasMore: true,
              items: [
                {
                  sourceId: 'endless',
                  id: `ep-${page}`,
                  title: `Show ${page}`,
                  author: null,
                  description: null,
                  episodeCount: 1,
                  coverUrl: null,
                },
              ],
            };
          },
        }),
      ]);
      const capped = createPodcastTitleSources(endlessRegistry, { warn }, 2);
      const collected: string[] = [];
      for await (const row of capped[0]!.listAllTitles()) {
        collected.push(row.externalId);
      }
      expect(collected).toEqual(['ep-0', 'ep-1']);
      expect(warn).toHaveBeenCalledOnce();
    });
  });

  describe('GET /api/comics/recent', () => {
    it('merges Komga and Kavita recently added series newest first and respects limit', async () => {
      const h = await setup({ abs: false });

      const res = await h.app.inject({
        method: 'GET',
        url: '/api/comics/recent?limit=3',
        headers: { cookie: h.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = RecentComicsResponseSchema.parse(res.json());
      expect(body.configured).toBe(true);
      expect(body.items.map((s) => `${s.sourceId}:${s.id}`)).toEqual([
        'kavita:77',
        'komga:S1',
        'kavita:78',
      ]);
      expect(body.items[0]?.coverUrl).toBe('/api/comics/kavita/77/cover');
      expect(body.items[1]?.coverUrl).toBe('/api/comics/komga/S1/cover');

      // Verify Komga used sort=createdDate,desc and Kavita used /api/Series/recently-added-v2.
      expect(
        h.komgaHarness.calls.some((c) => {
          const u = new URL(c.url);
          return u.pathname === '/api/v1/series/list' && u.searchParams.get('sort') === 'createdDate,desc';
        }),
      ).toBe(true);
      expect(
        h.kavitaHarness.calls.some((c) => new URL(c.url).pathname === '/api/Series/recently-added-v2'),
      ).toBe(true);

      // No upstream secrets or filesystem paths leak.
      expect(res.body).not.toContain('/srv/secret');
      expect(res.body).not.toContain(KOMGA_KEY);
      expect(res.body).not.toContain(KAVITA_KEY);
    });

    it('returns configured: false when no comics source is available and 403 when feature is denied', async () => {
      const unconf = await setup({ abs: false, komga: false, kavita: false });
      const res = await unconf.app.inject({
        method: 'GET',
        url: '/api/comics/recent',
        headers: { cookie: unconf.cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(RecentComicsResponseSchema.parse(res.json())).toEqual({ configured: false, items: [] });
      await unconf.app.close();
      app = undefined;
      db?.close();
      db = undefined;

      const denied = await setup({ abs: false, denied: ['comics'] });
      const deniedRes = await denied.app.inject({
        method: 'GET',
        url: '/api/comics/recent',
        headers: { cookie: denied.cookie },
      });
      expect(deniedRes.statusCode).toBe(403);
      expect(deniedRes.json()).toMatchObject({ code: 'feature_disabled' });
    });
  });

  describe('GET /api/podcasts/recent-episodes', () => {
    it('maps ABS recent episodes with proxy cover/download routes and merges extra sources', async () => {
      const fake = makeFakePodcastSource();
      const h = await setup({ komga: false, kavita: false, extraPodcastSources: [fake] });

      const res = await h.app.inject({
        method: 'GET',
        url: '/api/podcasts/recent-episodes?limit=2',
        headers: { cookie: h.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = RecentPodcastEpisodesResponseSchema.parse(res.json());
      expect(body.configured).toBe(true);
      expect(body.items.map((e) => `${e.sourceId}:${e.id}`)).toEqual([
        'fakecast:fce-1',
        'audiobookshelf:ep_2',
      ]);
      expect(body.items[1]).toEqual({
        genres: [],
        id: 'ep_2',
        sourceId: 'audiobookshelf',
        podcastId: 'li_pod1',
        podcastTitle: 'Tech Talk',
        title: 'Episode Two',
        description: 'Second episode & notes',
        publishedAt: new Date(Date.UTC(2026, 1, 10, 12, 0, 0)).toISOString(),
        durationSeconds: 1800,
        sizeBytes: 24_000_000,
        season: '1',
        episode: '2',
        coverUrl: '/api/podcasts/audiobookshelf/li_pod1/cover',
        downloadUrl: '/api/podcasts/audiobookshelf/li_pod1/episodes/ep_2/download?title=Episode+Two',
      });

      expect(
        h.absHarness.calls.some((u) => u.includes('/api/libraries/lib_pods/recent-episodes')),
      ).toBe(true);
      expect(res.body).not.toContain('/srv/secret');
      expect(res.body).not.toContain('ino-secret');
      expect(res.body).not.toContain(ABS_KEY);
    });

    it('returns configured: false when unconfigured and 403 when podcasts feature is denied', async () => {
      const unconf = await setup({ absHasPodcastLibrary: false, komga: false, kavita: false });
      const res = await unconf.app.inject({
        method: 'GET',
        url: '/api/podcasts/recent-episodes',
        headers: { cookie: unconf.cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(RecentPodcastEpisodesResponseSchema.parse(res.json())).toEqual({
        configured: false,
        items: [],
      });
      await unconf.app.close();
      app = undefined;
      db?.close();
      db = undefined;

      const denied = await setup({ komga: false, kavita: false, denied: ['podcasts'] });
      const deniedRes = await denied.app.inject({
        method: 'GET',
        url: '/api/podcasts/recent-episodes',
        headers: { cookie: denied.cookie },
      });
      expect(deniedRes.statusCode).toBe(403);
      expect(deniedRes.json()).toMatchObject({ code: 'feature_disabled' });
    });
  });
});
