import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  ComicSeriesDetailResponseSchema,
  ComicsResponseSchema,
  FEATURE_IDS,
  LibraryItemResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, subjectFor, upsertUser } from '../db/index.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import {
  createDefaultIntegrationRegistry,
  createKomgaDescriptor,
} from '../integrations/descriptors.js';
import { createIntegrationRegistry, type IntegrationRegistry } from '../integrations/registry.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import { createKomgaClient } from '../providers/komga.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createKomgaComicSource, type ComicSource } from '../services/comics/index.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  createComicTitleSource,
} from '../services/libraryIndex/index.js';

const KEY = 'komga-secret-key-abc123';
const BASE = 'http://192.168.1.12:25600';
const silent = { info: vi.fn(), warn: vi.fn() };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const SERIES = {
  id: 'S1',
  libraryId: 'L1',
  name: 'Folder Name',
  url: '/srv/secret/comics/Test Series',
  booksCount: 3,
  metadata: {
    title: 'Test Series',
    status: 'ONGOING',
    summary: '<p>A <b>great</b> story &amp; more</p>',
    publisher: 'Pub House',
    genres: ['Action', 'Fantasy'],
    titleLock: true,
  },
  booksMetadata: { authors: [{ name: 'Ann Author', role: 'writer' }, { name: 'Ann Author', role: 'penciller' }] },
};

function book(id: string, n: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    seriesId: 'S1',
    name: `Vol ${n}`,
    url: `/srv/secret/comics/Test Series/Vol ${n}.cbz`,
    number: n,
    sizeBytes: 1000 * n,
    fileHash: 'deadbeef',
    media: { mediaType: 'application/zip', mediaProfile: 'DIVINA', pagesCount: 20 * n },
    metadata: { title: `Vol ${n}`, number: String(n) },
    ...extra,
  };
}

const BOOKS = [
  book('B1', 1),
  book('B2', 2, { media: { mediaType: 'application/epub+zip', mediaProfile: 'EPUB', pagesCount: 5 } }),
  book('B3', 3, { media: { mediaType: 'application/x-rar-compressed; version=4', pagesCount: 7 } }),
];

interface KomgaHarness {
  readonly fetchImpl: typeof fetch;
  readonly calls: Array<{ method: string; url: string; body: string | null }>;
  readonly signals: Array<AbortSignal | undefined>;
}

function komgaFetch(opts: { readonly seriesPages?: boolean } = {}): KomgaHarness {
  const calls: KomgaHarness['calls'] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: typeof init?.body === 'string' ? init.body : null });
    signals.push(init?.signal ?? undefined);
    const headers = new Headers(init?.headers);
    if (!url.endsWith('/api/v1/claim')) expect(headers.get('x-api-key')).toBe(KEY);
    expect(init?.redirect).toBe('manual');
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (path === '/api/v1/claim') return json({ isClaimed: true });
    if (path === '/api/v1/libraries') return json([{ id: 'L1', name: 'Comics', root: '/srv/secret/comics' }]);
    if (path === '/api/v1/series/list' && method === 'POST') {
      return json({ content: [SERIES], last: opts.seriesPages === true ? false : true, totalElements: 1 });
    }
    if (path === '/api/v1/series/S1') return json(SERIES);
    if (path === '/api/v1/series/S1/books') {
      const page = Number(parsed.searchParams.get('page') ?? '0');
      const size = Number(parsed.searchParams.get('size') ?? '50');
      const slice = BOOKS.slice(page * size, page * size + size);
      return json({ content: slice, last: (page + 1) * size >= BOOKS.length, totalElements: BOOKS.length });
    }
    if (path === '/api/v1/books/B1') return json(BOOKS[0]);
    if (path === '/api/v1/series/S1/thumbnail' || path === '/api/v1/books/B1/thumbnail') {
      return new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    if (path === '/api/v1/books/B1/file') {
      return new Response('cbz-bytes', {
        status: 200,
        headers: {
          'content-type': 'application/zip',
          'content-length': '9',
          'content-disposition':
            'attachment; filename="=?UTF-8?Q?Test_Series_v01.cbz?="; filename*=UTF-8\'\'Test%20Series%20v01.cbz',
        },
      });
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls, signals };
}

describe('Komga client', () => {
  const client = (h: KomgaHarness) => createKomgaClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: h.fetchImpl });

  it('whitelists series and book fields: no filesystem url, hash or lock flags', async () => {
    const h = komgaFetch();
    const page = await client(h).listSeries({ page: 0, size: 24 });
    const book = await client(h).listBooks('S1', { page: 0, size: 50 });
    const serialized = JSON.stringify({ page, book });
    expect(serialized).not.toContain('/srv/secret');
    expect(serialized).not.toContain('deadbeef');
    expect(serialized).not.toContain('Lock');
    expect(page.items[0]).toEqual({
      id: 'S1',
      libraryId: 'L1',
      title: 'Test Series',
      summary: 'A great story & more',
      publisher: 'Pub House',
      status: 'ONGOING',
      genres: ['Action', 'Fantasy'],
      authors: ['Ann Author'],
      bookCount: 3,
    });
    expect(book.items.map((b) => b.fileType)).toEqual(['CBZ', 'EPUB', 'CBR']);
    expect(book.items[0]).toMatchObject({ id: 'B1', number: '1', pageCount: 20, sizeBytes: 1000 });
  });

  it('pages and searches through POST /series/list with the API key', async () => {
    const h = komgaFetch({ seriesPages: true });
    const page = await client(h).listSeries({ q: ' berserk ', libraryId: 'L1', page: 2, size: 500 });
    expect(page.hasMore).toBe(true);
    const call = h.calls[0];
    expect(call?.method).toBe('POST');
    const url = new URL(call?.url ?? '');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('size')).toBe('100');
    expect(url.searchParams.get('sort')).toBe('metadata.titleSort,asc');
    expect(JSON.parse(call?.body ?? '{}')).toEqual({
      condition: { libraryId: { operator: 'is', value: 'L1' } },
      fullTextSearch: 'berserk',
    });
  });

  it('maps a missing series or book to null and other statuses to an error without the URL or key', async () => {
    const h = komgaFetch();
    expect(await client(h).getSeries('ZZZ')).toBeNull();
    expect(await client(h).getBook('ZZZ')).toBeNull();
    expect(await client(h).fetchBookThumbnail('ZZZ')).toBeNull();
    const failing = createKomgaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => new Response('boom', { status: 500 })),
    });
    const err = await failing.listLibraries().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('Komga returned HTTP 500');
    const down = createKomgaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => {
        throw new TypeError(`connect ECONNREFUSED ${BASE}?key=${KEY}`);
      }),
    });
    const netErr = await down.listLibraries().catch((e: unknown) => e);
    expect((netErr as Error).message).not.toContain(KEY);
    expect((netErr as Error).message).not.toContain('192.168');
  });

  it('rejects a payload that does not match the schema', async () => {
    const bad = createKomgaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => json({ content: 'nope' })),
    });
    await expect(bad.listSeries({ page: 0, size: 5 })).rejects.toThrow('unexpected payload');
  });

  it('proxies covers, refuses oversized ones and reports health from the claim endpoint', async () => {
    const h = komgaFetch();
    const cover = await client(h).fetchSeriesThumbnail('S1');
    expect(cover?.contentType).toBe('image/jpeg');
    expect([...(cover?.buffer ?? [])]).toEqual([1, 2, 3]);
    const big = createKomgaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response('x', { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(6 * 1024 * 1024) } }),
      ),
    });
    expect(await big.fetchSeriesThumbnail('S1')).toBeNull();
    expect(await client(h).health()).toBe(true);
    expect(h.calls.at(-1)?.url).toBe(`${BASE}/api/v1/claim`);
    const unconfigured = createKomgaClient({ baseUrl: '', apiKey: '' });
    expect(unconfigured.isConfigured).toBe(false);
    expect(await unconfigured.health()).toBe(false);
    await expect(unconfigured.listLibraries()).rejects.toThrow('not configured');
  });

  it('streams a book with the upstream filename and aborts upstream with the caller', async () => {
    const h = komgaFetch();
    const controller = new AbortController();
    const payload = await client(h).fetchBookFile('B1', { signal: controller.signal });
    expect(payload?.filename).toBe('Test Series v01.cbz');
    expect(h.calls.at(-1)?.url).toBe(`${BASE}/api/v1/books/B1/file`);
    const upstream = h.signals.at(-1);
    expect(upstream?.aborted).toBe(false);
    controller.abort(new Error('Client disconnected'));
    expect(upstream?.aborted).toBe(true);
    await payload?.body?.cancel().catch(() => undefined);
    expect(await client(h).fetchBookFile('NOPE', {})).toBeNull();
  });

  it('keeps a base URL path, so Booklore can be reached under /komga', async () => {
    const h = komgaFetch();
    const sub = createKomgaClient({ baseUrl: `${BASE}/komga`, apiKey: KEY, fetchImpl: h.fetchImpl });
    await sub.health();
    expect(h.calls[0]?.url).toBe(`${BASE}/komga/api/v1/claim`);
  });
});

describe('Komga comic source and library index', () => {
  it('pages books by offset window across upstream pages', async () => {
    const h = komgaFetch();
    const source = createKomgaComicSource(createKomgaClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: h.fetchImpl }));
    const first = await source.get('S1', { offset: 0, limit: 2 });
    expect(first?.books.map((b) => b.id)).toEqual(['B1', 'B2']);
    expect(first?.hasMore).toBe(true);
    expect(first?.totalBooks).toBe(3);
    const second = await source.get('S1', { offset: 1, limit: 2 });
    expect(second?.books.map((b) => b.id)).toEqual(['B2', 'B3']);
    expect(second?.hasMore).toBe(false);
    expect(first?.books[0]?.downloadUrl).toBe('/api/comics/komga/S1/books/B1/download?title=Vol+1');
    expect(first?.series.coverUrl).toBe('/api/comics/komga/S1/cover');
  });

  it('contributes series titles, genres and series names to the library index', async () => {
    const h = komgaFetch();
    const source = createKomgaComicSource(createKomgaClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: h.fetchImpl }));
    const db = openDatabase(':memory:');
    const sources = createLibraryTitleSourceRegistry([createComicTitleSource(source, silent)]);
    const index = createLibraryIndexService({ db, sources, logger: silent });
    await index.refresh();
    expect(index.listGenres().map((g) => [g.name, g.format])).toEqual(
      expect.arrayContaining([
        ['Action', 'comic'],
        ['Fantasy', 'comic'],
      ]),
    );
    const lookup = index.lookup([{ title: 'Test Series', authors: ['Ann Author'] }]);
    expect(lookup.itemMatches[0]?.[0]).toMatchObject({ format: 'comic', sourceId: 'komga', externalId: 'S1' });
    expect(index.titleFor('komga', 'S1')).toBe('Test Series');
    db.close();
  });
});

interface FakeComic extends ComicSource {
  readonly downloads: string[];
}

function fakeComicSource(): FakeComic {
  const downloads: string[] = [];
  const series = {
    sourceId: 'fakecomics',
    id: 'fc1',
    libraryId: null,
    title: 'Aardvark Adventures',
    summary: null,
    publisher: null,
    status: null,
    genres: ['Humor'],
    authors: ['Zed'],
    bookCount: 1,
    coverUrl: null,
  };
  return {
    sourceId: 'fakecomics',
    downloads,
    isAvailable: () => true,
    async listLibraries() {
      return [{ sourceId: 'fakecomics', id: 'fl1', name: 'Fake shelf' }];
    },
    async list({ q }) {
      return { hasMore: false, items: [{ ...series, title: q ? `Fake ${q}` : series.title }] };
    },
    async recent() {
      return [series];
    },
    async get(seriesId) {
      if (seriesId !== 'fc1') return null;
      return {
        series,
        books: [
          {
            id: 'fb1',
            title: 'Issue 1',
            number: '1',
            pageCount: 12,
            sizeBytes: 100,
            fileType: 'CBZ',
            coverUrl: null,
            downloadUrl: '/api/comics/fakecomics/fc1/books/fb1/download',
          },
        ],
        totalBooks: 1,
        hasMore: false,
      };
    },
    async fetchSeriesCover() {
      return null;
    },
    async fetchBookCover() {
      return null;
    },
    async fetchBookDownload(seriesId, bookId) {
      downloads.push(`${seriesId}/${bookId}`);
      return {
        response: new Response('fake-comic-bytes', { headers: { 'content-type': 'application/zip' } }),
        filename: 'issue "1".cbz',
        body: null,
      };
    },
  };
}

function fakeDescriptor(source: ComicSource): IntegrationDescriptor {
  return {
    slug: 'fakecomics',
    name: 'Fake comics',
    description: 'A second comics integration',
    categories: ['books'],
    icon: 'book',
    envKeys: [],
    capabilities: [],
    register: { comicSources: (registry) => registry.register(source) },
    features: [
      {
        id: 'comics',
        routePrefixes: ['/api/library/items/fakecomics'],
        isConfigured: () => true,
      },
    ],
    create: () => ({}),
  };
}

describe('comics routes', () => {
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
      readonly komga?: boolean;
      readonly harness?: KomgaHarness;
      readonly extra?: readonly IntegrationDescriptor[];
      readonly denied?: readonly string[];
    } = {},
  ) {
    const harness = opts.harness ?? komgaFetch();
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      ...(opts.komga === false ? {} : { KOMGA_URL: BASE, KOMGA_API_KEY: KEY }),
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-comic-user',
      username: 'reader',
      email: 'r@example.com',
      thumb: null,
      role: 'user',
    });
    if (opts.denied) replaceUserDeniedFeatures(db, subjectFor('plex', 'plex-comic-user'), opts.denied);
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const bound = createKomgaDescriptor({ fetchImpl: harness.fetchImpl });
    const integrations: IntegrationRegistry = createIntegrationRegistry([
      ...createDefaultIntegrationRegistry()
        .list()
        .map((d) => (d.slug === bound.slug ? bound : d)),
      ...(opts.extra ?? []),
    ]);
    app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false, integrations });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, harness };
  }

  it('requires authentication on every comics endpoint', async () => {
    const h = await setup();
    for (const url of [
      '/api/comics',
      '/api/comics/komga/S1',
      '/api/comics/komga/S1/cover',
      '/api/comics/komga/S1/books/B1/cover',
      '/api/comics/komga/S1/books/B1/download',
      '/api/library/items/komga/S1',
    ]) {
      const res = await h.app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
  });

  it('lists series with libraries and a library filter, without leaking upstream data', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/comics?q=test', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    const body = ComicsResponseSchema.parse(res.json());
    expect(body.configured).toBe(true);
    expect(body.libraries).toEqual([{ sourceId: 'komga', id: 'L1', name: 'Comics' }]);
    expect(body.items[0]).toMatchObject({ sourceId: 'komga', id: 'S1', title: 'Test Series', coverUrl: '/api/comics/komga/S1/cover' });
    expect(res.body).not.toContain('/srv/secret');
    expect(res.body).not.toContain(KEY);

    const filtered = await h.app.inject({
      method: 'GET',
      url: '/api/comics?library=komga:L1',
      headers: { cookie: h.cookie },
    });
    expect(filtered.statusCode).toBe(200);
    const listCall = h.harness.calls.filter((c) => c.url.includes('/series/list')).at(-1);
    expect(JSON.parse(listCall?.body ?? '{}')).toMatchObject({ condition: { libraryId: { value: 'L1' } } });

    const bad = await h.app.inject({ method: 'GET', url: '/api/comics?library=../x', headers: { cookie: h.cookie } });
    expect(bad.statusCode).toBe(400);
    const none = await h.app.inject({ method: 'GET', url: '/api/comics?library=other:L1', headers: { cookie: h.cookie } });
    expect(ComicsResponseSchema.parse(none.json()).items).toEqual([]);
  });

  it('returns a series with its books and download routes', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/comics/komga/S1?limit=2', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    const body = ComicSeriesDetailResponseSchema.parse(res.json());
    expect(body.books).toHaveLength(2);
    expect(body.hasMore).toBe(true);
    expect(body.totalBooks).toBe(3);
    expect(body.books[1]).toMatchObject({ fileType: 'EPUB', pageCount: 5 });
    expect(res.body).not.toContain('/srv/secret');
    expect(res.body).not.toContain('deadbeef');
    for (const url of ['/api/comics/komga/nope%20x', '/api/comics/other/S1', '/api/comics/komga/ZZZ']) {
      const missing = await h.app.inject({ method: 'GET', url, headers: { cookie: h.cookie } });
      expect(missing.statusCode, url).toBe(404);
    }
  });

  it('proxies series and book covers through HomeLobby with cache headers and 304 revalidation', async () => {
    const h = await setup();
    for (const url of ['/api/comics/komga/S1/cover', '/api/comics/komga/S1/books/B1/cover']) {
      const res = await h.app.inject({ method: 'GET', url, headers: { cookie: h.cookie } });
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['cache-control']).toBe(
        'private, max-age=86400, stale-while-revalidate=604800',
      );
      const etag = res.headers['etag'];
      expect(etag).toMatch(/^W\/"/);

      const notModified = await h.app.inject({
        method: 'GET',
        url,
        headers: { cookie: h.cookie, 'if-none-match': String(etag) },
      });
      expect(notModified.statusCode, `${url} 304`).toBe(304);
    }
    const missing = await h.app.inject({ method: 'GET', url: '/api/comics/komga/S1/books/ZZ/cover', headers: { cookie: h.cookie } });
    expect(missing.statusCode).toBe(404);
  });

  it('streams a book download with attachment headers from the upstream file endpoint', async () => {
    const h = await setup();
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/comics/komga/S1/books/B1/download',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="Test Series v01.cbz"; filename*=UTF-8''Test%20Series%20v01.cbz`,
    );
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toBe('cbz-bytes');
    expect(h.harness.calls.map((c) => c.url)).toContain(`${BASE}/api/v1/books/B1/file`);
    const missing = await h.app.inject({
      method: 'GET',
      url: '/api/comics/komga/S1/books/NOPE/download',
      headers: { cookie: h.cookie },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('serves the library item route as a comic with books and download links', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/library/items/komga/S1', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    const parsed = LibraryItemResponseSchema.parse(res.json());
    expect(parsed.format).toBe('comic');
    if (parsed.format !== 'comic') throw new Error('expected a comic item');
    expect(parsed.sourceId).toBe('komga');
    expect(parsed.item.books.map((b) => b.downloadUrl)).toEqual([
      '/api/comics/komga/S1/books/B1/download?title=Vol+1',
      '/api/comics/komga/S1/books/B2/download?title=Vol+2',
      '/api/comics/komga/S1/books/B3/download?title=Vol+3',
    ]);
    expect(res.body).not.toContain('/srv/secret');
    const missing = await h.app.inject({ method: 'GET', url: '/api/library/items/komga/ZZZ', headers: { cookie: h.cookie } });
    expect(missing.statusCode).toBe(404);
  });

  it('is unconfigured without Komga: nothing to browse, feature unavailable', async () => {
    const h = await setup({ komga: false });
    const list = await h.app.inject({ method: 'GET', url: '/api/comics', headers: { cookie: h.cookie } });
    expect(ComicsResponseSchema.parse(list.json())).toEqual({ configured: false, items: [], hasMore: false, libraries: [] });
    const features = await h.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: h.cookie } });
    const entry = (features.json() as { features: Array<{ id: string; available: boolean }> }).features.find(
      (f) => f.id === FEATURE_IDS.comics,
    );
    expect(entry?.available).toBe(false);
    expect((await h.app.inject({ method: 'GET', url: '/api/comics/komga/S1', headers: { cookie: h.cookie } })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: '/api/library/items/komga/S1', headers: { cookie: h.cookie } })).statusCode).toBe(404);
  });

  it('advertises the comics feature and honours a per-user denial on both route families', async () => {
    const ok = await setup();
    const features = await ok.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: ok.cookie } });
    const entry = (features.json() as { features: Array<{ id: string; available: boolean }> }).features.find(
      (f) => f.id === 'comics',
    );
    expect(entry?.available).toBe(true);
    await ok.app.close();
    app = undefined;
    db?.close();

    const denied = await setup({ denied: ['comics'] });
    for (const url of ['/api/comics', '/api/comics/komga/S1', '/api/library/items/komga/S1']) {
      const res = await denied.app.inject({ method: 'GET', url, headers: { cookie: denied.cookie } });
      expect(res.statusCode, url).toBe(403);
      expect(res.json()).toMatchObject({ code: 'feature_disabled' });
    }
  });

  it('renders a fake second comics integration end to end next to Komga', async () => {
    const fake = fakeComicSource();
    const h = await setup({ komga: false, extra: [fakeDescriptor(fake)] });
    const list = ComicsResponseSchema.parse(
      (await h.app.inject({ method: 'GET', url: '/api/comics', headers: { cookie: h.cookie } })).json(),
    );
    expect(list.configured).toBe(true);
    expect(list.items.map((s) => s.sourceId)).toEqual(['fakecomics']);
    expect(list.libraries).toEqual([{ sourceId: 'fakecomics', id: 'fl1', name: 'Fake shelf' }]);

    const detail = await h.app.inject({ method: 'GET', url: '/api/comics/fakecomics/fc1', headers: { cookie: h.cookie } });
    expect(ComicSeriesDetailResponseSchema.parse(detail.json()).books[0]?.title).toBe('Issue 1');

    const item = await h.app.inject({ method: 'GET', url: '/api/library/items/fakecomics/fc1', headers: { cookie: h.cookie } });
    expect(LibraryItemResponseSchema.parse(item.json())).toMatchObject({ format: 'comic', sourceId: 'fakecomics' });

    const dl = await h.app.inject({
      method: 'GET',
      url: '/api/comics/fakecomics/fc1/books/fb1/download',
      headers: { cookie: h.cookie },
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe('fake-comic-bytes');
    expect(dl.headers['content-disposition']).toBe(
      `attachment; filename="issue _1_.cbz"; filename*=UTF-8''issue%20%221%22.cbz`,
    );
    expect(fake.downloads).toEqual(['fc1/fb1']);

    const features = await h.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: h.cookie } });
    const entry = (features.json() as { features: Array<{ id: string; available: boolean }> }).features.find(
      (f) => f.id === 'comics',
    );
    expect(entry?.available).toBe(true);
  });
});
