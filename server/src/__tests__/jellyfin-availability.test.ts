import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { MediaAvailabilityStatus, SeerrMediaItem } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  type CoreServices,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import {
  createJellyfinClient,
  type JellyfinClient,
  type JellyfinLibraryItem,
  type JellyfinLibraryItemType,
  type JellyfinLibraryPage,
} from '../providers/jellyfin.js';
import type { MediaRequestProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  type LibraryIndexService,
} from '../services/libraryIndex/index.js';
import {
  createJellyfinTitleSources,
  JELLYFIN_PAGE_SIZE,
  JELLYFIN_REF_TMDB_MOVIE,
  JELLYFIN_REF_TMDB_TV,
} from '../services/libraryIndex/sources.js';
import {
  createLibraryIndexMediaAvailabilitySource,
  createMediaAvailabilityService,
  createMediaAvailabilitySourceRegistry,
  mediaAvailabilityKey,
  type MediaAvailabilitySource,
} from '../services/mediaAvailability/index.js';

const BASE = 'http://192.168.1.50:8096';
const API_KEY = 'jf-service-api-key-SECRET';
const silent = { info: vi.fn(), warn: vi.fn() };

function env(values: Record<string, string>): IntegrationEnv {
  const get = (key: string): string => values[key] ?? '';
  const isSet = (key: string): boolean => get(key).length > 0;
  return { get, isSet } as unknown as IntegrationEnv;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function item(
  id: string,
  name: string,
  type: JellyfinLibraryItemType,
  providerIds: Record<string, string>,
  albumArtist: string | null = null,
): JellyfinLibraryItem {
  return { id, name, type, year: null, albumArtist, providerIds };
}

/** In-memory Jellyfin library with honest startIndex/limit/includeItemTypes paging. */
function fakeJellyfin(all: JellyfinLibraryItem[]): JellyfinClient & { readonly pages: Array<{ startIndex: number; limit: number; types: readonly string[] }>; fail: boolean } {
  const pages: Array<{ startIndex: number; limit: number; types: readonly string[] }> = [];
  const client = {
    pages,
    fail: false,
    isConfigured: () => true,
    hasApiKey: () => true,
    async listLibraryItemsPage({ startIndex, limit, types }: { startIndex: number; limit: number; types: readonly JellyfinLibraryItemType[] }): Promise<JellyfinLibraryPage> {
      pages.push({ startIndex, limit, types });
      if (client.fail) throw new Error('Jellyfin responded with status 500');
      const matching = all.filter((i) => (types as readonly string[]).includes(i.type));
      return { items: matching.slice(startIndex, startIndex + limit), totalRecordCount: matching.length };
    },
  };
  return client as unknown as JellyfinClient & { readonly pages: typeof pages; fail: boolean };
}

describe('Jellyfin client library paging', () => {
  function clientWith(fetchImpl: typeof fetch, values: Record<string, string> = { JELLYFIN_URL: BASE, JELLYFIN_API_KEY: API_KEY }) {
    return createJellyfinClient({ env: env(values), version: '1.0.0', fetchImpl, logger: silent });
  }

  it('requests provider ids without images or user data, authenticates with the key, and whitelists fields', async () => {
    const calls: Array<{ url: URL; authorization: string }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      calls.push({ url, authorization: new Headers(init?.headers).get('authorization') ?? '' });
      return json({
        TotalRecordCount: 3,
        StartIndex: 0,
        Items: [
          {
            Id: 'ABCD1234-0000-0000-0000-000000000001',
            Name: 'Big Buck Bunny',
            Type: 'Movie',
            ProductionYear: 2008,
            Path: '/srv/media/secret/Big Buck Bunny.mkv',
            ProviderIds: { Tmdb: '10378', Imdb: ' tt1254207 ', Tvdb: null, Empty: '' },
          },
          { Name: 'no id' },
          { Id: 'x2', Name: 'Album', Type: 'MusicAlbum', AlbumArtist: ' The Band ', ProviderIds: { MusicBrainzAlbum: 'AAA' } },
        ],
      });
    }) as unknown as typeof fetch;

    const page = await clientWith(fetchImpl).listLibraryItemsPage({ startIndex: 500, limit: 250, types: ['Movie', 'MusicAlbum'] });

    const request = calls[0];
    expect(request?.url.pathname).toBe('/Items');
    expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({
      recursive: 'true',
      includeItemTypes: 'Movie,MusicAlbum',
      fields: 'ProviderIds',
      enableImages: 'false',
      enableUserData: 'false',
      startIndex: '500',
      limit: '250',
    });
    expect(request?.authorization).toContain(`Token="${API_KEY}"`);
    expect(page.totalRecordCount).toBe(3);
    expect(page.items).toEqual([
      { id: 'abcd1234000000000000000000000001', name: 'Big Buck Bunny', type: 'Movie', year: 2008, albumArtist: null, providerIds: { tmdb: '10378', imdb: 'tt1254207' } },
      { id: 'x2', name: 'Album', type: 'MusicAlbum', year: null, albumArtist: 'The Band', providerIds: { musicbrainzalbum: 'AAA' } },
    ]);
    expect(JSON.stringify(page)).not.toContain('/srv/media');
    expect(silent.warn).toHaveBeenCalledWith({ skipped: 1 }, 'Skipped malformed Jellyfin library items');
  });

  it('refuses without an API key, on a bad window, and on upstream failures that leak nothing', async () => {
    const fetchImpl = vi.fn(async () => new Response(`boom ${API_KEY}`, { status: 500 })) as unknown as typeof fetch;
    await expect(
      clientWith(fetchImpl, { JELLYFIN_URL: BASE }).listLibraryItemsPage({ startIndex: 0, limit: 10, types: ['Movie'] }),
    ).rejects.toThrow('JELLYFIN_API_KEY');
    await expect(clientWith(fetchImpl).listLibraryItemsPage({ startIndex: -1, limit: 10, types: ['Movie'] })).rejects.toThrow(
      'Invalid Jellyfin library page window',
    );
    const failure = await clientWith(fetchImpl)
      .listLibraryItemsPage({ startIndex: 0, limit: 10, types: ['Movie'] })
      .catch((e: unknown) => e);
    expect((failure as Error).message).toBe('Jellyfin responded with status 500');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const garbled = vi.fn(async () => json({ nope: true })) as unknown as typeof fetch;
    await expect(clientWith(garbled).listLibraryItemsPage({ startIndex: 0, limit: 10, types: ['Movie'] })).rejects.toThrow(
      'unexpected library page',
    );
  });
});

describe('Jellyfin library index sources', () => {
  const movies = Array.from({ length: JELLYFIN_PAGE_SIZE * 2 + 1 }, (_, i) =>
    item(`m${i}`, `Movie ${i}`, 'Movie', { tmdb: String(1000 + i) }),
  );

  it('pages through the whole library, once per item type, and indexes provider ids as refs', async () => {
    const jellyfin = fakeJellyfin([
      ...movies,
      item('s1', 'Severance', 'Series', { tmdb: '95396', tvdb: '371980', imdb: 'tt11280740' }),
      item('a1', 'Abbey Road', 'MusicAlbum', { musicbrainzalbum: 'MB-REL', musicbrainzreleasegroup: 'MB-RG' }, 'The Beatles'),
    ]);
    const db = openDatabase(':memory:');
    const registry = createLibraryTitleSourceRegistry(createJellyfinTitleSources(jellyfin, silent));
    const index = createLibraryIndexService({ db, sources: registry, logger: silent });
    await index.refresh();

    const moviePages = jellyfin.pages.filter((p) => p.types.join() === 'Movie');
    expect(moviePages.map((p) => p.startIndex)).toEqual([0, 500, 1000]);
    expect(moviePages.every((p) => p.limit === JELLYFIN_PAGE_SIZE)).toBe(true);

    const res = index.lookup([
      { title: '', refs: { [JELLYFIN_REF_TMDB_MOVIE]: '2000' } },
      { title: '', refs: { [JELLYFIN_REF_TMDB_TV]: '95396' } },
      { title: '', refs: { tvdb: '371980' } },
      { title: '', refs: { imdb: 'TT11280740' } },
      { title: 'Different Name', authors: ['Other'], refs: { musicbrainz: 'mb-rel' } },
      { title: 'Abbey Road', authors: ['The Beatles'] },
      { title: '', refs: { [JELLYFIN_REF_TMDB_TV]: '1000' } },
    ]);
    expect(res.itemMatches.map((m) => m.map((x) => `${x.format}:${x.sourceId}:${x.externalId}`))).toEqual([
      ['movie:jellyfin-movies:m1000'],
      ['tv:jellyfin-tv:s1'],
      ['tv:jellyfin-tv:s1'],
      ['tv:jellyfin-tv:s1'],
      ['music:jellyfin-music:a1'],
      ['music:jellyfin-music:a1'],
      [],
    ]);
    expect(res.indexedAt['movie']).not.toBeNull();
    db.close();
  });

  it('is unconfigured without the API key', () => {
    const noKey = { isConfigured: () => true, hasApiKey: () => false, listLibraryItemsPage: vi.fn() };
    expect(createJellyfinTitleSources(noKey).every((s) => !s.isConfigured())).toBe(true);
  });

  it('keeps the previous rows when a rebuild fails', async () => {
    const jellyfin = fakeJellyfin([item('m1', 'Heat', 'Movie', { tmdb: '949' })]);
    const db = openDatabase(':memory:');
    const registry = createLibraryTitleSourceRegistry(createJellyfinTitleSources(jellyfin, silent));
    const index = createLibraryIndexService({ db, sources: registry, logger: silent });
    await index.refresh();
    const refs = { [JELLYFIN_REF_TMDB_MOVIE]: '949' };
    expect(index.lookup([{ title: '', refs }]).itemResults[0]).toEqual(['movie']);

    jellyfin.fail = true;
    await index.refresh();
    expect(index.lookup([{ title: '', refs }]).itemResults[0]).toEqual(['movie']);
    db.close();
  });
});

describe('media availability overlay', () => {
  function libraryOf(all: JellyfinLibraryItem[]) {
    const db = openDatabase(':memory:');
    const jellyfin = fakeJellyfin(all);
    const index: LibraryIndexService = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry(createJellyfinTitleSources(jellyfin, silent)),
      logger: silent,
    });
    const source = createLibraryIndexMediaAvailabilitySource({
      id: 'jellyfin',
      libraryIndex: index,
      formats: {
        movie: { format: 'movie', scheme: JELLYFIN_REF_TMDB_MOVIE },
        tv: { format: 'tv', scheme: JELLYFIN_REF_TMDB_TV },
      },
      isConfigured: () => true,
    });
    return { db, index, source };
  }

  const card = (id: number, mediaType: 'movie' | 'tv', status: MediaAvailabilityStatus): SeerrMediaItem => ({
    id,
    mediaType,
    title: `Title ${id}`,
    overview: '',
    releaseDate: null,
    posterUrl: null,
    voteAverage: null,
    status,
  });

  it('marks unknown titles available by TMDB id, never overriding a request status, never crossing movie/TV', async () => {
    const { db, index, source } = libraryOf([
      item('m1', 'The Matrix', 'Movie', { tmdb: '603' }),
      item('m2', 'Dune', 'Movie', { tmdb: '438631' }),
      item('s1', 'Severance', 'Series', { tmdb: '603' }),
    ]);
    await index.refresh();
    const service = createMediaAvailabilityService({ sources: createMediaAvailabilitySourceRegistry([source]), logger: silent });

    const out = await service.overlayItems([
      card(603, 'movie', 'unknown'),
      card(438631, 'movie', 'pending'),
      card(603, 'tv', 'unknown'),
      card(999, 'movie', 'unknown'),
      card(1, 'tv', 'processing'),
    ]);
    expect(out.map((c) => c.status)).toEqual(['available', 'pending', 'available', 'unknown', 'processing']);

    const moviesOnly = libraryOf([item('m1', 'The Matrix', 'Movie', { tmdb: '603' })]);
    await moviesOnly.index.refresh();
    const strict = createMediaAvailabilityService({ sources: createMediaAvailabilitySourceRegistry([moviesOnly.source]), logger: silent });
    expect((await strict.overlayItems([card(603, 'tv', 'unknown')]))[0]?.status).toBe('unknown');
    moviesOnly.db.close();
    db.close();
  });

  it('does not match on a title alone', async () => {
    const { db, index, source } = libraryOf([item('m1', 'Dune', 'Movie', { tmdb: '841' })]);
    await index.refresh();
    const held = await source.findAvailable([{ mediaType: 'movie', id: 438631 }]);
    expect(held.size).toBe(0);
    db.close();
  });

  it('skips a failing source with a logged warning and still applies the others (fake second source)', async () => {
    const warn = vi.fn();
    const fakeLibrary: MediaAvailabilitySource = {
      id: 'fake-library',
      isConfigured: () => true,
      findAvailable: async (queries) => new Set(queries.filter((q) => q.id === 7).map(mediaAvailabilityKey)),
    };
    const broken: MediaAvailabilitySource = {
      id: 'broken',
      isConfigured: () => true,
      findAvailable: async () => {
        throw new Error('library offline');
      },
    };
    const idle: MediaAvailabilitySource = { id: 'idle', isConfigured: () => false, findAvailable: vi.fn() };
    const registry = createMediaAvailabilitySourceRegistry([broken, idle, fakeLibrary]);
    const service = createMediaAvailabilityService({ sources: registry, logger: { warn } });

    const response = await service.overlayHome({
      configured: true,
      rows: [
        { key: 'a', title: 'A', feed: 'trending', items: [card(7, 'movie', 'unknown'), card(8, 'movie', 'unknown')] },
        { key: 'b', title: 'B', feed: 'movies', items: [card(7, 'tv', 'available'), card(7, 'movie', 'pending')] },
      ],
    });
    expect(response.rows.map((r) => r.items.map((i) => i.status))).toEqual([
      ['available', 'unknown'],
      ['available', 'pending'],
    ]);
    expect(warn).toHaveBeenCalledWith({ source: 'broken', err: 'library offline' }, expect.stringContaining('continuing'));
    expect(idle.findAvailable).not.toHaveBeenCalled();
    expect(() => registry.register(fakeLibrary)).toThrow('already registered');
    expect(() => registry.register({ ...fakeLibrary, id: 'Bad Id' })).toThrow('Invalid');
  });
});

describe('media availability over the movie and TV routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  function fakeSecondLibrary(): IntegrationDescriptor {
    return {
      slug: 'fakelibrary',
      name: 'Fake library',
      description: 'A second library integration',
      categories: ['media'],
      icon: 'tv',
      envKeys: [],
      capabilities: [],
      register: {
        mediaAvailability: (registry) =>
          registry.register({
            id: 'fakelibrary',
            isConfigured: () => true,
            findAvailable: async (queries) => new Set(queries.filter((q) => q.id === 77).map(mediaAvailabilityKey)),
          }),
      },
      create: () => ({}),
    };
  }

  it('shows Jellyfin and a second library as available in discover and detail, leaving requests alone', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      JELLYFIN_URL: BASE,
      JELLYFIN_API_KEY: API_KEY,
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, { plexUserId: 'jf-avail', username: 'viewer', email: null, thumb: null, role: 'user' });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

    const jellyfin = fakeJellyfin([item('m1', 'The Matrix', 'Movie', { tmdb: '603' })]);
    const detailRow = {
      id: 603,
      mediaType: 'movie' as const,
      title: 'The Matrix',
      tagline: null,
      overview: '',
      releaseDate: null,
      runtime: null,
      voteAverage: null,
      posterUrl: null,
      backdropUrl: null,
      genres: [],
      status: 'unknown' as const,
      status4k: 'unknown' as const,
      releaseStatus: null,
      seasons: [],
      cast: [],
      similar: [],
    };
    const mediaCard = (id: number, status: MediaAvailabilityStatus) => ({
      id, mediaType: 'movie' as const, title: `T${id}`, overview: '', releaseDate: null, posterUrl: null, voteAverage: null, status,
    });
    const seerr = {
      isConfigured: true,
      discover: vi.fn(async () => ({
        configured: true,
        feed: 'trending' as const,
        query: '',
        page: 1,
        totalPages: 1,
        results: [mediaCard(603, 'unknown'), mediaCard(604, 'pending'), mediaCard(77, 'unknown'), mediaCard(5, 'unknown')],
      })),
      getMediaDetail: vi.fn(async () => detailRow),
    } as unknown as MediaRequestProvider;

    const sink: { core?: CoreServices } = {};
    const capture: IntegrationDescriptor = {
      slug: 'capture',
      name: 'Capture',
      description: 'test capture',
      categories: ['utilities'],
      icon: 'sparkles',
      envKeys: [],
      capabilities: [],
      register: {
        watchers: (_registry, { core }) => {
          sink.core = core;
        },
      },
      create: () => ({}),
    };
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      jellyfin,
      seerr,
      integrations: createIntegrationRegistry([...createDefaultIntegrationRegistry().list(), fakeSecondLibrary(), capture]),
    });
    await sink.core?.libraryIndex.refresh();

    const discover = await app.inject({ method: 'GET', url: '/api/requests/media?feed=trending', headers: { cookie } });
    expect(discover.statusCode).toBe(200);
    expect((discover.json() as { results: SeerrMediaItem[] }).results.map((r) => r.status)).toEqual([
      'available',
      'pending',
      'available',
      'unknown',
    ]);

    const detail = await app.inject({ method: 'GET', url: '/api/requests/media/detail/movie/603', headers: { cookie } });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as { status: string }).status).toBe('available');
    expect(detail.body).not.toContain(API_KEY);
  });
});
