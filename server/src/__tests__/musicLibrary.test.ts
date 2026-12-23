import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  FEATURE_IDS,
  LibraryFormatsRequestSchema,
  MusicLibraryAlbumDetailResponseSchema,
  MusicLibraryAlbumsResponseSchema,
  MusicLibraryArtistDetailResponseSchema,
  MusicLibraryArtistsResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, subjectFor, upsertUser } from '../db/index.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import { createDefaultIntegrationRegistry, createNavidromeDescriptor } from '../integrations/descriptors.js';
import { createIntegrationRegistry, type IntegrationRegistry } from '../integrations/registry.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import { createNavidromeClient, subsonicToken } from '../providers/navidrome.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createNavidromeMusicSource,
  createMusicLibrarySourceRegistry,
  type MusicLibrarySource,
} from '../services/musicLibrary/index.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  createMusicLibraryTitleSource,
} from '../services/libraryIndex/index.js';

const BASE = 'http://192.168.1.14:4533';
const USER = 'homelobby';
const PASSWORD = 'hunter2-secret-pass';
const API_KEY = 'nd-api-key-abc123';
const silent = { info: vi.fn(), warn: vi.fn() };

const ok = (payload: Record<string, unknown>): Response =>
  new Response(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', openSubsonic: true, ...payload } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const failed = (code: number, message = 'nope'): Response =>
  new Response(JSON.stringify({ 'subsonic-response': { status: 'failed', version: '1.16.1', error: { code, message } } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const MBID_ABBEY = '11111111-aaaa-bbbb-cccc-000000000001';

function rawAlbum(id: string, name: string, artist: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name,
    artist,
    artistId: 'ar1',
    year: 1969,
    genre: 'Rock',
    genres: [{ name: 'Rock' }, { name: 'Pop' }],
    songCount: 2,
    duration: 1500.4,
    coverArt: `al-${id}_65abc`,
    musicBrainzId: MBID_ABBEY,
    // Never meant to leave the client:
    path: '/srv/secret/music/Abbey Road',
    playCount: 99,
    userRating: 5,
    bitRate: 320,
    ...extra,
  };
}

const ALBUMS = [
  rawAlbum('a1', 'Abbey Road', 'The Beatles'),
  rawAlbum('a2', 'Revolver', 'The Beatles', { musicBrainzId: undefined, year: 1966 }),
  rawAlbum('bad id', 'Skipped', 'Nobody'),
];

const SONGS = [
  { id: 's1', title: 'Come Together', track: 1, discNumber: 1, duration: 259, artist: 'The Beatles', path: '/srv/secret/01.flac', bitRate: 900 },
  { id: 's2', title: 'Something', track: 2, discNumber: 1, duration: 183, artist: 'The Beatles', path: '/srv/secret/02.flac' },
];

interface Call {
  readonly name: string;
  readonly url: string;
  readonly params: URLSearchParams;
}

interface NavidromeHarness {
  readonly fetchImpl: typeof fetch;
  readonly calls: Call[];
}

function navidromeFetch(
  opts: { readonly extensions?: readonly string[] | 'fail'; readonly albumPageFull?: boolean } = {},
): NavidromeHarness {
  const calls: Call[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const parsed = new URL(url);
    const name = parsed.pathname.replace(/^.*\/rest\//, '');
    calls.push({ name, url, params: parsed.searchParams });
    expect(init?.redirect).toBe('manual');
    if (name === 'getOpenSubsonicExtensions') {
      if (opts.extensions === 'fail') return new Response('down', { status: 503 });
      return ok({ openSubsonicExtensions: (opts.extensions ?? ['apiKeyAuthentication']).map((n) => ({ name: n, versions: [1] })) });
    }
    if (name === 'ping') return ok({});
    if (name === 'getAlbumList2') {
      const size = Number(parsed.searchParams.get('size'));
      const offset = Number(parsed.searchParams.get('offset'));
      const pool = opts.albumPageFull ? Array.from({ length: 200 }, (_, i) => rawAlbum(`x${i}`, `Album ${i}`, 'Many')) : ALBUMS;
      return ok({ albumList2: { album: pool.slice(offset, offset + size) } });
    }
    if (name === 'search3') {
      const albumCount = Number(parsed.searchParams.get('albumCount'));
      const artistCount = Number(parsed.searchParams.get('artistCount'));
      return ok({
        searchResult3: {
          album: albumCount > 0 ? [ALBUMS[0]] : [],
          artist: artistCount > 0 ? [{ id: 'ar1', name: 'The Beatles', albumCount: 2, coverArt: 'ar-ar1_1' }] : [],
        },
      });
    }
    if (name === 'getArtists') {
      return ok({
        artists: {
          index: [
            { name: 'B', artist: [{ id: 'ar1', name: 'The Beatles', albumCount: 2, coverArt: 'ar-ar1_1', musicBrainzId: 'mb-artist' }] },
            { name: 'C', artist: [{ id: 'ar2', name: 'Cher', albumCount: 1 }] },
          ],
        },
      });
    }
    if (name === 'getArtist') {
      if (parsed.searchParams.get('id') !== 'ar1') return failed(70, 'Artist not found');
      return ok({ artist: { id: 'ar1', name: 'The Beatles', albumCount: 2, coverArt: 'ar-ar1_1', album: ALBUMS.slice(0, 2) } });
    }
    if (name === 'getAlbum') {
      if (parsed.searchParams.get('id') !== 'a1') return failed(70, 'Album not found');
      return ok({ album: { ...rawAlbum('a1', 'Abbey Road', 'The Beatles'), song: SONGS } });
    }
    if (name === 'getCoverArt') {
      if (parsed.searchParams.get('id') === 'al-a1_65abc') {
        return new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      return failed(70, 'Cover art not found');
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls };
}

const md5 = (value: string): string => createHash('md5').update(value).digest('hex');

describe('Navidrome client authentication', () => {
  it('sends a fresh salt and a matching md5 token per request, never the password', async () => {
    const h = navidromeFetch();
    const client = createNavidromeClient({ baseUrl: BASE, username: USER, password: PASSWORD, fetchImpl: h.fetchImpl });
    await client.listAlbums({ type: 'newest', offset: 0, size: 10 });
    await client.listAlbums({ type: 'newest', offset: 0, size: 10 });
    expect(h.calls).toHaveLength(2);
    const [first, second] = h.calls;
    for (const call of [first, second]) {
      expect(call?.params.get('u')).toBe(USER);
      expect(call?.params.get('v')).toBe('1.16.1');
      expect(call?.params.get('c')).toBe('HomeLobby');
      expect(call?.params.get('f')).toBe('json');
      expect(call?.params.get('apiKey')).toBeNull();
      expect(call?.params.has('p')).toBe(false);
      expect(call?.url).not.toContain(PASSWORD);
      expect(call?.params.get('t')).toBe(md5(`${PASSWORD}${call?.params.get('s')}`));
    }
    expect(first?.params.get('s')).not.toBe(second?.params.get('s'));
    expect(first?.params.get('t')).not.toBe(second?.params.get('t'));
    expect(subsonicToken('sesame', 'c19b2d')).toBe('26719a1196d2a940705a59634eb18eab');
  });

  it('uses the apiKey parameter alone (no user) when only a key is configured', async () => {
    const h = navidromeFetch();
    const client = createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, fetchImpl: h.fetchImpl });
    expect(client.isConfigured).toBe(true);
    await client.health();
    expect(h.calls.map((c) => c.name)).toEqual(['ping']);
    expect(h.calls[0]?.params.get('apiKey')).toBe(API_KEY);
    for (const key of ['u', 't', 's', 'p']) expect(h.calls[0]?.params.has(key)).toBe(false);
  });

  it('prefers the key when the server advertises the extension, else falls back to the token', async () => {
    const withExt = navidromeFetch();
    const a = createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, username: USER, password: PASSWORD, fetchImpl: withExt.fetchImpl });
    await a.health();
    await a.health();
    expect(withExt.calls.filter((c) => c.name === 'getOpenSubsonicExtensions')).toHaveLength(1);
    expect(withExt.calls.find((c) => c.name === 'ping')?.params.get('apiKey')).toBe(API_KEY);

    const without = navidromeFetch({ extensions: ['formPost'] });
    const b = createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, username: USER, password: PASSWORD, fetchImpl: without.fetchImpl });
    await b.health();
    const ping = without.calls.find((c) => c.name === 'ping');
    expect(ping?.params.get('apiKey')).toBeNull();
    expect(ping?.params.get('u')).toBe(USER);

    const broken = navidromeFetch({ extensions: 'fail' });
    const c = createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, username: USER, password: PASSWORD, fetchImpl: broken.fetchImpl });
    await c.health();
    expect(broken.calls.find((call) => call.name === 'ping')?.params.get('t')).toMatch(/^[0-9a-f]{32}$/);
  });

  it('is unconfigured without a URL or without any credential', async () => {
    expect(createNavidromeClient({ baseUrl: '', apiKey: API_KEY }).isConfigured).toBe(false);
    expect(createNavidromeClient({ baseUrl: BASE, username: USER }).isConfigured).toBe(false);
    const none = createNavidromeClient({ baseUrl: BASE });
    expect(await none.health()).toBe(false);
    await expect(none.listArtists()).rejects.toThrow('not configured');
  });
});

describe('Navidrome client responses', () => {
  const client = (h: NavidromeHarness) => createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, fetchImpl: h.fetchImpl });

  it('whitelists album, track and artist fields and skips path-unsafe ids', async () => {
    const h = navidromeFetch();
    const page = await client(h).listAlbums({ type: 'alphabeticalByName', offset: 0, size: 10 });
    const detail = await client(h).getAlbum('a1');
    const artists = await client(h).listArtists();
    const serialized = JSON.stringify({ page, detail, artists });
    for (const leaked of ['/srv/secret', 'playCount', 'userRating', 'bitRate', API_KEY]) {
      expect(serialized).not.toContain(leaked);
    }
    expect(page.items.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(page.items[0]).toEqual({
      id: 'a1',
      title: 'Abbey Road',
      artist: 'The Beatles',
      artistId: 'ar1',
      year: 1969,
      genres: ['Rock', 'Pop'],
      trackCount: 2,
      durationSeconds: 1500,
      musicBrainzId: MBID_ABBEY,
      coverArtId: 'al-a1_65abc',
    });
    expect(detail?.tracks[0]).toEqual({
      id: 's1', title: 'Come Together', trackNumber: 1, discNumber: 1, durationSeconds: 259, artist: 'The Beatles',
    });
    expect(artists.map((a) => a.name)).toEqual(['The Beatles', 'Cher']);
  });

  it('pages with an extra row to detect more, and searches through search3 with offsets', async () => {
    const h = navidromeFetch({ albumPageFull: true });
    const first = await client(h).listAlbums({ type: 'newest', offset: 0, size: 100 });
    expect(first.items).toHaveLength(100);
    expect(first.hasMore).toBe(true);
    expect(h.calls[0]?.params.get('size')).toBe('101');
    expect(h.calls[0]?.params.get('type')).toBe('newest');
    const last = await client(h).listAlbums({ type: 'newest', offset: 100, size: 100 });
    expect(last.items).toHaveLength(100);
    expect(last.hasMore).toBe(false);
    const found = await client(h).searchAlbums({ query: 'abbey', offset: 20, size: 5 });
    expect(found.items.map((a) => a.id)).toEqual(['a1']);
    const call = h.calls.at(-1);
    expect(call?.name).toBe('search3');
    expect(call?.params.get('query')).toBe('abbey');
    expect(call?.params.get('albumCount')).toBe('6');
    expect(call?.params.get('albumOffset')).toBe('20');
    expect(call?.params.get('artistCount')).toBe('0');
    expect(call?.params.get('songCount')).toBe('0');
  });

  it('maps "not found" to null and failures to errors that carry neither URL nor credentials', async () => {
    const h = navidromeFetch();
    expect(await client(h).getAlbum('zzz')).toBeNull();
    expect(await client(h).getArtist('zzz')).toBeNull();
    expect(await client(h).fetchCover('nope', 300)).toBeNull();

    const badAuth = createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, fetchImpl: vi.fn<typeof fetch>(async () => failed(40, 'Wrong username or password')) });
    const authErr = await badAuth.listArtists().catch((e: unknown) => e);
    expect((authErr as Error).message).toBe('Navidrome rejected the credentials');
    expect(await badAuth.health()).toBe(false);

    const down = createNavidromeClient({
      baseUrl: BASE,
      username: USER,
      password: PASSWORD,
      fetchImpl: vi.fn<typeof fetch>(async (input) => {
        throw new TypeError(`connect ECONNREFUSED ${String(input)}`);
      }),
    });
    const netErr = (await down.listArtists().catch((e: unknown) => e)) as Error;
    expect(netErr.message).toBe('Navidrome request failed (TypeError)');
    const http = createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, fetchImpl: vi.fn<typeof fetch>(async () => new Response('x', { status: 500 })) });
    await expect(http.listArtists()).rejects.toThrow('Navidrome returned HTTP 500');
    const odd = createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, fetchImpl: vi.fn<typeof fetch>(async () => ok({ artists: 'nope' })) });
    await expect(odd.listArtists()).rejects.toThrow('unexpected payload');
  });

  it('proxies covers and refuses oversized ones', async () => {
    const h = navidromeFetch();
    const cover = await client(h).fetchCover('al-a1_65abc', 400);
    expect(cover?.contentType).toBe('image/jpeg');
    expect([...(cover?.buffer ?? [])]).toEqual([1, 2, 3]);
    expect(h.calls.at(-1)?.params.get('size')).toBe('400');
    const big = createNavidromeClient({
      baseUrl: BASE,
      apiKey: API_KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => new Response('x', { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(6 * 1024 * 1024) } })),
    });
    await expect(big.fetchCover('x', 300)).rejects.toThrow('maximum allowed size');
  });
});

describe('music library index and availability', () => {
  function indexed(h: NavidromeHarness) {
    const source = createNavidromeMusicSource(createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, fetchImpl: h.fetchImpl }));
    const db = openDatabase(':memory:');
    const sources = createLibraryTitleSourceRegistry([createMusicLibraryTitleSource(source, silent)]);
    const index = createLibraryIndexService({ db, sources, logger: silent });
    return { db, index };
  }

  it('matches an album on its MusicBrainz id even when the spelling differs', async () => {
    const { db, index } = indexed(navidromeFetch());
    await index.refresh();
    const res = index.lookup([{ title: 'Totally Different Title', authors: ['Someone Else'], refs: { musicbrainz: MBID_ABBEY.toUpperCase() } }]);
    expect(res.itemResults[0]).toEqual(['music']);
    expect(res.itemMatches[0]?.[0]).toMatchObject({ format: 'music', sourceId: 'navidrome', externalId: 'a1', title: 'Abbey Road' });
    const unrelated = index.lookup([{ title: 'Nothing Here', refs: { musicbrainz: 'ffffffff-0000-0000-0000-000000000000' } }]);
    expect(unrelated.itemResults[0]).toEqual([]);
    db.close();
  });

  it('falls back to normalised album and artist when no id is given', async () => {
    const { db, index } = indexed(navidromeFetch());
    await index.refresh();
    expect(index.lookup([{ title: 'abbey road', authors: ['the beatles'] }]).itemResults[0]).toEqual(['music']);
    expect(index.lookup([{ title: 'Revolver', authors: ['The Beatles'] }]).itemMatches[0]?.[0]?.externalId).toBe('a2');
    expect(index.lookup([{ title: 'Abbey Road', authors: ['Someone Else'] }]).itemResults[0]).toEqual([]);
    db.close();
  });

  it('drops stale ids when the source is rebuilt', async () => {
    const { db, index } = indexed(navidromeFetch());
    await index.refresh();
    await index.refresh();
    const rows = db.prepare('SELECT COUNT(*) AS n FROM library_external_refs').get() as { n: number };
    expect(rows.n).toBe(1);
    db.close();
  });

  it('accepts refs on the lookup request schema and rejects malformed ones', () => {
    expect(LibraryFormatsRequestSchema.safeParse({ items: [{ title: 'A', refs: { musicbrainz: 'abc' } }] }).success).toBe(true);
    expect(LibraryFormatsRequestSchema.safeParse({ items: [{ title: 'A', refs: { 'Bad Scheme': 'abc' } }] }).success).toBe(false);
    expect(
      LibraryFormatsRequestSchema.safeParse({ items: [{ title: 'A', refs: { a: '1', b: '2', c: '3', d: '4' } }] }).success,
    ).toBe(false);
  });
});

interface FakeMusic extends MusicLibrarySource {
  readonly covers: string[];
}

function fakeMusicSource(): FakeMusic {
  const covers: string[] = [];
  const album = {
    sourceId: 'fakemusic',
    id: 'fa1',
    title: 'Zeta Sessions',
    artist: 'Zed',
    artistId: 'fr1',
    year: 2020,
    genres: ['Jazz'],
    trackCount: 1,
    durationSeconds: 100,
    musicBrainzId: 'fake-mbid-1',
    coverUrl: '/api/music-library/fakemusic/cover/fc1',
  };
  const artist = { sourceId: 'fakemusic', id: 'fr1', name: 'Zed', albumCount: 1, musicBrainzId: null, coverUrl: null };
  return {
    sourceId: 'fakemusic',
    covers,
    isAvailable: () => true,
    async listAlbums({ q }) {
      return { hasMore: false, items: [{ ...album, title: q ? `Fake ${q}` : album.title }] };
    },
    async listArtists() {
      return { hasMore: false, items: [artist] };
    },
    async getAlbum(id) {
      return id === 'fa1' ? { album, tracks: [{ id: 'ft1', title: 'Intro', trackNumber: 1, discNumber: 1, durationSeconds: 100, artist: 'Zed' }] } : null;
    },
    async getArtist(id) {
      return id === 'fr1' ? { artist, albums: [album] } : null;
    },
    async fetchCover(coverId) {
      covers.push(coverId);
      return { buffer: Buffer.from([9]), contentType: 'image/png' };
    },
  };
}

function fakeDescriptor(source: MusicLibrarySource): IntegrationDescriptor {
  return {
    slug: 'fakemusic',
    name: 'Fake music',
    description: 'A second music library integration',
    categories: ['media'],
    icon: 'music',
    envKeys: [],
    capabilities: [],
    register: { musicLibrarySources: (registry) => registry.register(source) },
    features: [{ id: 'music_library', routePrefixes: ['/api/music-library/fakemusic'], isConfigured: () => true }],
    create: () => ({}),
  };
}

describe('music library routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(
    opts: {
      readonly navidrome?: boolean;
      readonly extra?: readonly IntegrationDescriptor[];
      readonly denied?: readonly string[];
    } = {},
  ) {
    const harness = navidromeFetch();
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      ...(opts.navidrome === false ? {} : { NAVIDROME_URL: BASE, NAVIDROME_API_KEY: API_KEY }),
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, { plexUserId: 'plex-music-user', username: 'listener', email: 'l@example.com', thumb: null, role: 'user' });
    if (opts.denied) replaceUserDeniedFeatures(db, subjectFor('plex', 'plex-music-user'), opts.denied);
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const bound = createNavidromeDescriptor({ fetchImpl: harness.fetchImpl });
    const integrations: IntegrationRegistry = createIntegrationRegistry([
      ...createDefaultIntegrationRegistry().list().map((d) => (d.slug === bound.slug ? bound : d)),
      ...(opts.extra ?? []),
    ]);
    app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false, integrations });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, harness };
  }

  const featureEntry = async (h: Awaited<ReturnType<typeof setup>>) => {
    const res = await h.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: h.cookie } });
    return (res.json() as { features: Array<{ id: string; available: boolean }> }).features.find((f) => f.id === FEATURE_IDS.musicLibrary);
  };

  it('requires authentication on every music library endpoint', async () => {
    const h = await setup();
    for (const url of [
      '/api/music-library/albums',
      '/api/music-library/artists',
      '/api/music-library/navidrome/albums/a1',
      '/api/music-library/navidrome/artists/ar1',
      '/api/music-library/navidrome/cover/al-a1_65abc',
    ]) {
      expect((await h.app.inject({ method: 'GET', url })).statusCode, url).toBe(401);
    }
  });

  it('lists recent albums, searches, and never leaks upstream data or credentials', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/music-library/albums', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    const body = MusicLibraryAlbumsResponseSchema.parse(res.json());
    expect(body.configured).toBe(true);
    expect(body.items.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(body.items[0]).toMatchObject({ sourceId: 'navidrome', title: 'Abbey Road', coverUrl: '/api/music-library/navidrome/cover/al-a1_65abc' });
    for (const leaked of ['/srv/secret', API_KEY, 'playCount']) expect(res.body).not.toContain(leaked);
    expect(h.harness.calls.find((c) => c.name === 'getAlbumList2')?.params.get('type')).toBe('newest');

    const byName = await h.app.inject({ method: 'GET', url: '/api/music-library/albums?sort=name&limit=1', headers: { cookie: h.cookie } });
    expect(MusicLibraryAlbumsResponseSchema.parse(byName.json()).hasMore).toBe(true);
    expect(h.harness.calls.filter((c) => c.name === 'getAlbumList2').at(-1)?.params.get('type')).toBe('alphabeticalByName');

    const search = await h.app.inject({ method: 'GET', url: '/api/music-library/albums?q=abbey', headers: { cookie: h.cookie } });
    expect(MusicLibraryAlbumsResponseSchema.parse(search.json()).items).toHaveLength(1);
    expect(h.harness.calls.at(-1)?.params.get('query')).toBe('abbey');

    const bad = await h.app.inject({ method: 'GET', url: '/api/music-library/albums?sort=random', headers: { cookie: h.cookie } });
    expect(bad.statusCode).toBe(400);
  });

  it('lists artists A to Z with local paging and searches them', async () => {
    const h = await setup();
    const page1 = await h.app.inject({ method: 'GET', url: '/api/music-library/artists?limit=1', headers: { cookie: h.cookie } });
    const first = MusicLibraryArtistsResponseSchema.parse(page1.json());
    expect(first.items.map((a) => a.name)).toEqual(['The Beatles']);
    expect(first.hasMore).toBe(true);
    const page2 = await h.app.inject({ method: 'GET', url: '/api/music-library/artists?limit=1&page=1', headers: { cookie: h.cookie } });
    const second = MusicLibraryArtistsResponseSchema.parse(page2.json());
    expect(second.items.map((a) => a.name)).toEqual(['Cher']);
    expect(second.hasMore).toBe(false);
    const search = await h.app.inject({ method: 'GET', url: '/api/music-library/artists?q=beat', headers: { cookie: h.cookie } });
    expect(MusicLibraryArtistsResponseSchema.parse(search.json()).items[0]?.name).toBe('The Beatles');
  });

  it('returns an album with its track list and an artist with its albums, 404 otherwise', async () => {
    const h = await setup();
    const album = await h.app.inject({ method: 'GET', url: '/api/music-library/navidrome/albums/a1', headers: { cookie: h.cookie } });
    const detail = MusicLibraryAlbumDetailResponseSchema.parse(album.json());
    expect(detail.tracks.map((t) => t.title)).toEqual(['Come Together', 'Something']);
    expect(album.body).not.toContain('/srv/secret');
    const artist = await h.app.inject({ method: 'GET', url: '/api/music-library/navidrome/artists/ar1', headers: { cookie: h.cookie } });
    expect(MusicLibraryArtistDetailResponseSchema.parse(artist.json()).albums).toHaveLength(2);
    for (const url of [
      '/api/music-library/navidrome/albums/zzz',
      '/api/music-library/navidrome/albums/a%201',
      '/api/music-library/other/albums/a1',
      '/api/music-library/navidrome/artists/zzz',
    ]) {
      expect((await h.app.inject({ method: 'GET', url, headers: { cookie: h.cookie } })).statusCode, url).toBe(404);
    }
  });

  it('proxies covers through HomeLobby', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/music-library/navidrome/cover/al-a1_65abc', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    const missing = await h.app.inject({ method: 'GET', url: '/api/music-library/navidrome/cover/al-zz_1', headers: { cookie: h.cookie } });
    expect(missing.statusCode).toBe(404);
  });

  it('is unconfigured without Navidrome: nothing to browse, feature unavailable', async () => {
    const h = await setup({ navidrome: false });
    const list = await h.app.inject({ method: 'GET', url: '/api/music-library/albums', headers: { cookie: h.cookie } });
    expect(MusicLibraryAlbumsResponseSchema.parse(list.json())).toEqual({ configured: false, items: [], hasMore: false });
    expect((await featureEntry(h))?.available).toBe(false);
    expect((await h.app.inject({ method: 'GET', url: '/api/music-library/navidrome/albums/a1', headers: { cookie: h.cookie } })).statusCode).toBe(404);
  });

  it('advertises the music_library feature and honours a per-user denial', async () => {
    const ok1 = await setup();
    expect((await featureEntry(ok1))?.available).toBe(true);
    await ok1.app.close();
    app = undefined;
    db?.close();

    const denied = await setup({ denied: ['music_library'] });
    for (const url of ['/api/music-library/albums', '/api/music-library/navidrome/albums/a1']) {
      const res = await denied.app.inject({ method: 'GET', url, headers: { cookie: denied.cookie } });
      expect(res.statusCode, url).toBe(403);
      expect(res.json()).toMatchObject({ code: 'feature_disabled' });
    }
  });

  it('renders a fake second music library integration end to end next to Navidrome', async () => {
    const fake = fakeMusicSource();
    const h = await setup({ extra: [fakeDescriptor(fake)] });
    const list = MusicLibraryAlbumsResponseSchema.parse(
      (await h.app.inject({ method: 'GET', url: '/api/music-library/albums?sort=name', headers: { cookie: h.cookie } })).json(),
    );
    expect(list.items.map((a) => a.sourceId)).toEqual(['navidrome', 'navidrome', 'fakemusic']);
    const detail = await h.app.inject({ method: 'GET', url: '/api/music-library/fakemusic/albums/fa1', headers: { cookie: h.cookie } });
    expect(MusicLibraryAlbumDetailResponseSchema.parse(detail.json()).tracks[0]?.title).toBe('Intro');
    const artist = await h.app.inject({ method: 'GET', url: '/api/music-library/fakemusic/artists/fr1', headers: { cookie: h.cookie } });
    expect(MusicLibraryArtistDetailResponseSchema.parse(artist.json()).artist.name).toBe('Zed');
    const cover = await h.app.inject({ method: 'GET', url: '/api/music-library/fakemusic/cover/fc1', headers: { cookie: h.cookie } });
    expect(cover.headers['content-type']).toBe('image/png');
    expect(fake.covers).toEqual(['fc1']);
    expect((await featureEntry(h))?.available).toBe(true);
  });

  it('indexes a fake second source next to Navidrome for availability', async () => {
    const fake = fakeMusicSource();
    const nd = createNavidromeMusicSource(createNavidromeClient({ baseUrl: BASE, apiKey: API_KEY, fetchImpl: navidromeFetch().fetchImpl }));
    const registry = createMusicLibrarySourceRegistry([nd, fake]);
    const index = openDatabase(':memory:');
    const sources = createLibraryTitleSourceRegistry(registry.list().map((s) => createMusicLibraryTitleSource(s, silent)));
    const service = createLibraryIndexService({ db: index, sources, logger: silent });
    await service.refresh();
    const res = service.lookup([
      { title: 'Zeta Sessions', authors: ['Zed'] },
      { title: 'Something else', refs: { musicbrainz: 'fake-mbid-1' } },
      { title: 'Abbey Road', authors: ['The Beatles'] },
    ]);
    expect(res.itemMatches.map((m) => m[0]?.sourceId)).toEqual(['fakemusic', 'fakemusic', 'navidrome']);
    expect(res.indexedAt['music']).not.toBeNull();
    index.close();
  });
});
