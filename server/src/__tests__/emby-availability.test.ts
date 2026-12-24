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
  createEmbyClient,
  type EmbyClient,
  type EmbyLibraryItem,
  type EmbyLibraryItemType,
  type EmbyLibraryPage,
} from '../providers/emby.js';
import type { JellyfinClient } from '../providers/jellyfin.js';
import type { MediaRequestProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
} from '../services/libraryIndex/index.js';
import {
  createEmbyTitleSources,
  createJellyfinTitleSources,
  JELLYFIN_PAGE_SIZE,
  JELLYFIN_REF_TMDB_MOVIE,
  JELLYFIN_REF_TMDB_TV,
} from '../services/libraryIndex/sources.js';
import {
  createLibraryIndexMediaAvailabilitySource,
  createMediaAvailabilityService,
  createMediaAvailabilitySourceRegistry,
} from '../services/mediaAvailability/index.js';

const BASE = 'http://192.168.1.51:8096';
const API_KEY = 'emby-service-api-key-SECRET';
const silent = { info: vi.fn(), warn: vi.fn() };

function env(values: Record<string, string>): IntegrationEnv {
  const get = (key: string): string => values[key] ?? '';
  return { get, isSet: (key: string) => get(key).length > 0 } as unknown as IntegrationEnv;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function item(
  id: string,
  name: string,
  type: EmbyLibraryItemType,
  providerIds: Record<string, string>,
  albumArtist: string | null = null,
): EmbyLibraryItem {
  return { id, name, type, year: null, albumArtist, providerIds };
}

/** In-memory Emby library with honest StartIndex/Limit/IncludeItemTypes paging. */
function fakeEmby(
  all: EmbyLibraryItem[],
): EmbyClient & { readonly pages: Array<{ startIndex: number; limit: number; types: readonly string[] }>; fail: boolean } {
  const pages: Array<{ startIndex: number; limit: number; types: readonly string[] }> = [];
  const client = {
    pages,
    fail: false,
    isConfigured: () => true,
    hasApiKey: () => true,
    async listLibraryItemsPage({
      startIndex,
      limit,
      types,
    }: {
      startIndex: number;
      limit: number;
      types: readonly EmbyLibraryItemType[];
    }): Promise<EmbyLibraryPage> {
      pages.push({ startIndex, limit, types });
      if (client.fail) throw new Error('Emby responded with status 500');
      const matching = all.filter((i) => (types as readonly string[]).includes(i.type));
      return { items: matching.slice(startIndex, startIndex + limit), totalRecordCount: matching.length };
    },
  };
  return client as unknown as EmbyClient & { readonly pages: typeof pages; fail: boolean };
}

describe('Emby client library paging', () => {
  function clientWith(
    fetchImpl: typeof fetch,
    values: Record<string, string> = { EMBY_URL: BASE, EMBY_API_KEY: API_KEY },
  ) {
    return createEmbyClient({ env: env(values), version: '1.0.0', fetchImpl, logger: silent });
  }

  it('requests provider ids without images or user data, authenticates with the key header, and whitelists fields', async () => {
    const calls: Array<{ url: URL; token: string }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      calls.push({ url, token: new Headers(init?.headers).get('x-emby-token') ?? '' });
      return json({
        TotalRecordCount: 3,
        Items: [
          {
            Id: '6',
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
    expect(request?.url.pathname).toBe('/emby/Items');
    expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({
      Recursive: 'true',
      IncludeItemTypes: 'Movie,MusicAlbum',
      Fields: 'ProviderIds',
      EnableImages: 'false',
      EnableUserData: 'false',
      StartIndex: '500',
      Limit: '250',
    });
    expect(request?.token).toBe(API_KEY);
    expect(request?.url.href).not.toContain(API_KEY);
    expect(page.totalRecordCount).toBe(3);
    expect(page.items).toEqual([
      { id: '6', name: 'Big Buck Bunny', type: 'Movie', year: 2008, albumArtist: null, providerIds: { tmdb: '10378', imdb: 'tt1254207' } },
      { id: 'x2', name: 'Album', type: 'MusicAlbum', year: null, albumArtist: 'The Band', providerIds: { musicbrainzalbum: 'AAA' } },
    ]);
    expect(JSON.stringify(page)).not.toContain('/srv/media');
    expect(silent.warn).toHaveBeenCalledWith({ skipped: 1 }, 'Skipped malformed Emby library items');
  });

  it('refuses without an API key, on a bad window, and on upstream failures that leak nothing', async () => {
    const fetchImpl = vi.fn(async () => new Response(`boom ${API_KEY}`, { status: 500 })) as unknown as typeof fetch;
    await expect(
      clientWith(fetchImpl, { EMBY_URL: BASE }).listLibraryItemsPage({ startIndex: 0, limit: 10, types: ['Movie'] }),
    ).rejects.toThrow('EMBY_API_KEY');
    await expect(clientWith(fetchImpl).listLibraryItemsPage({ startIndex: -1, limit: 10, types: ['Movie'] })).rejects.toThrow(
      'Invalid Emby library page window',
    );
    const failure = await clientWith(fetchImpl)
      .listLibraryItemsPage({ startIndex: 0, limit: 10, types: ['Movie'] })
      .catch((e: unknown) => e);
    expect((failure as Error).message).toBe('Emby responded with status 500');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const garbled = vi.fn(async () => json({ nope: true })) as unknown as typeof fetch;
    await expect(clientWith(garbled).listLibraryItemsPage({ startIndex: 0, limit: 10, types: ['Movie'] })).rejects.toThrow(
      'unexpected library page',
    );
  });
});

describe('Emby library index sources', () => {
  const movies = Array.from({ length: JELLYFIN_PAGE_SIZE * 2 + 1 }, (_, i) =>
    item(`m${i}`, `Movie ${i}`, 'Movie', { tmdb: String(1000 + i) }),
  );

  it('pages through the whole library once per item type and indexes provider ids as refs, under emby-* ids', async () => {
    const emby = fakeEmby([
      ...movies,
      item('s1', 'Severance', 'Series', { tmdb: '95396', tvdb: '371980', imdb: 'tt11280740' }),
      item('a1', 'Abbey Road', 'MusicAlbum', { musicbrainzalbum: 'MB-REL', musicbrainzreleasegroup: 'MB-RG' }, 'The Beatles'),
    ]);
    const db = openDatabase(':memory:');
    const sources = createEmbyTitleSources(emby, silent);
    expect(sources.map((s) => s.id)).toEqual(['emby-movies', 'emby-tv', 'emby-music']);
    const index = createLibraryIndexService({ db, sources: createLibraryTitleSourceRegistry(sources), logger: silent });
    await index.refresh();

    const moviePages = emby.pages.filter((p) => p.types.join() === 'Movie');
    expect(moviePages.map((p) => p.startIndex)).toEqual([0, 500, 1000]);

    const res = index.lookup([
      { title: '', refs: { [JELLYFIN_REF_TMDB_MOVIE]: '2000' } },
      { title: '', refs: { [JELLYFIN_REF_TMDB_TV]: '95396' } },
      { title: '', refs: { tvdb: '371980' } },
      { title: '', refs: { imdb: 'TT11280740' } },
      { title: 'Different Name', authors: ['Other'], refs: { musicbrainz: 'mb-rel' } },
      { title: '', refs: { 'mb-releasegroup': 'mb-rg' } },
      { title: '', refs: { [JELLYFIN_REF_TMDB_TV]: '1000' } },
    ]);
    expect(res.itemMatches.map((m) => m.map((x) => `${x.format}:${x.sourceId}:${x.externalId}`))).toEqual([
      ['movie:emby-movies:m1000'],
      ['tv:emby-tv:s1'],
      ['tv:emby-tv:s1'],
      ['tv:emby-tv:s1'],
      ['music:emby-music:a1'],
      ['music:emby-music:a1'],
      [],
    ]);
    db.close();
  });

  it('is unconfigured without the API key', () => {
    const noKey = { isConfigured: () => true, hasApiKey: () => false, listLibraryItemsPage: vi.fn() };
    expect(createEmbyTitleSources(noKey).every((s) => !s.isConfigured())).toBe(true);
  });

  it('keeps the previous rows when a rebuild fails', async () => {
    const emby = fakeEmby([item('m1', 'Heat', 'Movie', { tmdb: '949' })]);
    const db = openDatabase(':memory:');
    const index = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry(createEmbyTitleSources(emby, silent)),
      logger: silent,
    });
    await index.refresh();
    const refs = { [JELLYFIN_REF_TMDB_MOVIE]: '949' };
    expect(index.lookup([{ title: '', refs }]).itemResults[0]).toEqual(['movie']);
    emby.fail = true;
    await index.refresh();
    expect(index.lookup([{ title: '', refs }]).itemResults[0]).toEqual(['movie']);
    db.close();
  });

  it('indexes Jellyfin and Emby side by side without clashing source ids', async () => {
    const db = openDatabase(':memory:');
    const sources = [
      ...createJellyfinTitleSources(fakeEmby([item('j1', 'Heat', 'Movie', { tmdb: '949' })]), silent),
      ...createEmbyTitleSources(fakeEmby([item('e1', 'Dune', 'Movie', { tmdb: '438631' })]), silent),
    ];
    const index = createLibraryIndexService({ db, sources: createLibraryTitleSourceRegistry(sources), logger: silent });
    await index.refresh();
    const res = index.lookup([
      { title: '', refs: { [JELLYFIN_REF_TMDB_MOVIE]: '949' } },
      { title: '', refs: { [JELLYFIN_REF_TMDB_MOVIE]: '438631' } },
    ]);
    expect(res.itemMatches.map((m) => m.map((x) => x.sourceId))).toEqual([['jellyfin-movies'], ['emby-movies']]);
    db.close();
  });
});

describe('Emby media availability overlay', () => {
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

  it('marks unknown titles available by TMDB id, never overriding a request status, never crossing movie/TV or matching on title', async () => {
    const db = openDatabase(':memory:');
    const emby = fakeEmby([
      item('m1', 'The Matrix', 'Movie', { tmdb: '603' }),
      item('m2', 'Dune', 'Movie', { tmdb: '438631' }),
      item('m3', 'Heat', 'Movie', { tmdb: '949' }),
    ]);
    const index = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry(createEmbyTitleSources(emby, silent)),
      logger: silent,
    });
    const source = createLibraryIndexMediaAvailabilitySource({
      id: 'emby',
      libraryIndex: index,
      formats: {
        movie: { format: 'movie', scheme: JELLYFIN_REF_TMDB_MOVIE },
        tv: { format: 'tv', scheme: JELLYFIN_REF_TMDB_TV },
      },
      isConfigured: () => true,
    });
    await index.refresh();
    const service = createMediaAvailabilityService({ sources: createMediaAvailabilitySourceRegistry([source]), logger: silent });
    const out = await service.overlayItems([
      card(603, 'movie', 'unknown'),
      card(438631, 'movie', 'pending'),
      card(603, 'tv', 'unknown'),
      card(999, 'movie', 'unknown'),
      card(949, 'movie', 'processing'),
    ]);
    expect(out.map((c) => c.status)).toEqual(['available', 'pending', 'unknown', 'unknown', 'processing']);
    db.close();
  });
});

describe('Emby availability over the movie and TV routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  it('registers Emby through its descriptor alongside Jellyfin and shows both as available, leaving requests alone', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      EMBY_URL: BASE,
      EMBY_API_KEY: API_KEY,
      JELLYFIN_URL: 'http://192.168.1.50:8096',
      JELLYFIN_API_KEY: 'jf-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, { plexUserId: 'emby-avail', username: 'viewer', email: null, thumb: null, role: 'user' });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

    const emby = fakeEmby([item('m1', 'The Matrix', 'Movie', { tmdb: '603' })]);
    const jellyfin = fakeEmby([item('j1', 'Heat', 'Movie', { tmdb: '949' })]);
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
        results: [mediaCard(603, 'unknown'), mediaCard(604, 'pending'), mediaCard(949, 'unknown'), mediaCard(5, 'unknown')],
      })),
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
      emby,
      jellyfin: jellyfin as unknown as JellyfinClient,
      seerr,
      integrations: createIntegrationRegistry([...createDefaultIntegrationRegistry().list(), capture]),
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
    expect(discover.body).not.toContain(API_KEY);
  });
});
