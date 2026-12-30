import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  ComicSeriesDetailResponseSchema,
  ComicsResponseSchema,
  LibraryItemResponseSchema,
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
import { createKavitaClient } from '../providers/kavita.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createKavitaComicSource } from '../services/comics/index.js';
import {
  createComicTitleSource,
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
} from '../services/libraryIndex/index.js';

const KEY = 'kavita-auth-key-abc123';
const BASE = 'http://192.168.1.13:5000';
const silent = { info: vi.fn(), warn: vi.fn() };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const SERIES = {
  id: 7,
  name: 'Test Series',
  originalName: 'Test Series',
  libraryId: 3,
  libraryName: 'Comics',
  format: 1,
  folderPath: '/srv/secret/comics/Test',
  lowestFolderPath: '/srv/secret/comics/Test/Vol 1',
};

const METADATA = {
  id: 7,
  summary: '<p>A <b>great</b> story &amp; more</p>',
  genres: [{ id: 1, title: 'Action' }, { id: 2, title: 'Fantasy' }, { id: 1, title: 'Action' }],
  writers: [{ id: 1, name: 'Ann Author', description: 'x' }, { id: 1, name: 'Ann Author' }],
  publishers: [{ id: 2, name: 'Pub House' }],
  publicationStatus: 2,
};

function chapter(id: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    range: '-100000',
    number: '-100000',
    minNumber: -100000,
    title: '-100000',
    titleName: '',
    pages: 20,
    isSpecial: false,
    files: [{ id: id * 10, filePath: `/srv/secret/comics/Test/Vol ${id}.cbz`, pages: 20, bytes: 1000 * id, extension: '.cbz', koreaderHash: 'deadbeef' }],
    ...extra,
  };
}

const DETAIL = {
  specials: [chapter(40, { number: 'Extra', range: 'Extra', minNumber: 0, title: 'Bonus story', isSpecial: true })],
  chapters: [chapter(30, { number: '5', range: '5', minNumber: 5, title: 'Chapter 5', files: [{ pages: 7, bytes: 500, extension: '.cbr' }] })],
  storylineChapters: [],
  volumes: [
    { id: 2, name: 'Volume 2', number: 2, minNumber: 2, chapters: [chapter(12, { files: [{ pages: 9, bytes: 2000, extension: '.epub' }] })] },
    { id: 1, name: 'Volume 1', number: 1, minNumber: 1, chapters: [chapter(11)] },
    { id: 9, name: 'Loose', number: -100000, minNumber: -100000, chapters: [chapter(30)] },
  ],
};

interface Harness {
  readonly fetchImpl: typeof fetch;
  readonly calls: Array<{ method: string; url: string; body: string | null; key: string | null }>;
  readonly signals: Array<AbortSignal | undefined>;
}

function kavitaFetch(opts: { readonly pagination?: boolean } = {}): Harness {
  const calls: Harness['calls'] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    calls.push({ method, url, body: typeof init?.body === 'string' ? init.body : null, key: headers.get('x-api-key') });
    signals.push(init?.signal ?? undefined);
    expect(init?.redirect).toBe('manual');
    const parsed = new URL(url);
    const path = parsed.pathname;
    const q = parsed.searchParams;
    if (path === '/api/health') return new Response('OK', { status: 200 });
    // Every other route needs the key in the header and never in the URL.
    expect(headers.get('x-api-key')).toBe(KEY);
    expect(url).not.toContain(KEY);
    if (path === '/api/Library/libraries') return json([{ id: 3, name: 'Comics', folders: ['/srv/secret/comics'] }]);
    if (path === '/api/Series/v2' && method === 'POST') {
      const total = opts.pagination === false ? null : { currentPage: Number(q.get('PageNumber')), itemsPerPage: Number(q.get('PageSize')), totalItems: 3, totalPages: 3 };
      return json([SERIES], 200, total ? { Pagination: JSON.stringify(total) } : {});
    }
    if (path === '/api/Series/7') return json(SERIES);
    if (path === '/api/Series/metadata' && q.get('seriesId') === '7') return json(METADATA);
    if (path === '/api/Series/series-detail' && q.get('seriesId') === '7') return json(DETAIL);
    if (path === '/api/Series/chapter') {
      return Number(q.get('chapterId')) === 11 ? json(DETAIL.volumes[1]?.chapters?.[0]) : new Response('missing', { status: 404 });
    }
    if (path === '/api/Image/series-cover' && q.get('seriesId') === '7') {
      return new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (path === '/api/Image/chapter-cover' && q.get('chapterId') === '11') {
      return new Response(Buffer.from([4, 5]), { status: 200, headers: { 'content-type': 'image/webp' } });
    }
    if (path === '/api/Download/chapter' && q.get('chapterId') === '11') {
      return new Response('cbz-bytes', {
        status: 200,
        headers: {
          'content-type': 'application/x-cbz',
          'content-length': '9',
          'content-disposition': 'attachment; filename="Test Series v01.cbz"; filename*=UTF-8\'\'Test%20Series%20v01.cbz',
        },
      });
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls, signals };
}

describe('Kavita client', () => {
  const client = (h: Harness) => createKavitaClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: h.fetchImpl });

  it('authenticates with the x-api-key header only', async () => {
    const h = kavitaFetch();
    await client(h).listLibraries();
    expect(h.calls[0]?.key).toBe(KEY);
    expect(h.calls[0]?.url).toBe(`${BASE}/api/Library/libraries`);
  });

  it('whitelists fields: no folderPath, lowestFolderPath, filePath or hashes anywhere', async () => {
    const h = kavitaFetch();
    const c = client(h);
    const page = await c.listSeries({ page: 0, size: 24 });
    const series = await c.getSeries('7');
    const books = await c.listBooks('7');
    const serialized = JSON.stringify({ page, series, books });
    expect(serialized).not.toContain('/srv/secret');
    expect(serialized).not.toContain('folderPath');
    expect(serialized).not.toContain('lowestFolderPath');
    expect(serialized).not.toContain('deadbeef');
    expect(series).toEqual({
      id: '7',
      libraryId: '3',
      title: 'Test Series',
      summary: 'A great story & more',
      publisher: 'Pub House',
      status: 'COMPLETED',
      genres: ['Action', 'Fantasy'],
      authors: ['Ann Author'],
      bookCount: 4,
    });
  });

  it('orders volumes first, then loose chapters and specials, each chapter once', async () => {
    const h = kavitaFetch();
    const books = await client(h).listBooks('7');
    expect(books?.map((b) => [b.id, b.title, b.number, b.fileType])).toEqual([
      ['11', 'Volume 1', '1', 'CBZ'],
      ['12', 'Volume 2', '2', 'EPUB'],
      ['30', 'Chapter 5', '5', 'CBR'],
      ['40', 'Bonus story', 'Extra', 'CBZ'],
    ]);
    expect(books?.[0]).toMatchObject({ pageCount: 20, sizeBytes: 11000 });
    expect(await client(h).listBooks('999')).toBeNull();
  });

  it('pages 1-based, searches by name, filters by library and reads the Pagination header', async () => {
    const h = kavitaFetch();
    const page = await client(h).listSeries({ q: ' saga ', libraryId: '3', page: 1, size: 500 });
    expect(page.hasMore).toBe(true);
    expect(page.total).toBe(3);
    const call = h.calls[0];
    expect(call?.method).toBe('POST');
    const url = new URL(call?.url ?? '');
    expect(url.searchParams.get('PageNumber')).toBe('2');
    expect(url.searchParams.get('PageSize')).toBe('100');
    expect(url.search).not.toContain(KEY);
    expect(JSON.parse(call?.body ?? '{}')).toMatchObject({
      statements: [
        { comparison: 0, field: 19, value: '3' },
        { comparison: 7, field: 1, value: 'saga' },
      ],
      combination: 1,
    });
    const last = await createKavitaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => json([SERIES], 200, { Pagination: JSON.stringify({ currentPage: 3, totalItems: 3, totalPages: 3 }) })),
    }).listSeries({ page: 2, size: 1 });
    expect(last.hasMore).toBe(false);
  });

  it('falls back to "a full page means more" without a usable Pagination header', async () => {
    const full = createKavitaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => json([SERIES], 200, { Pagination: 'not json' })),
    });
    expect((await full.listSeries({ page: 0, size: 1 })).hasMore).toBe(true);
    expect((await full.listSeries({ page: 0, size: 5 })).hasMore).toBe(false);
    expect(await full.listSeries({ page: 0, size: 5, libraryId: '../x' })).toEqual({ items: [], hasMore: false, total: 0 });
  });

  it('maps gone resources to null and other statuses to an error without the URL or key', async () => {
    const h = kavitaFetch();
    expect(await client(h).getSeries('999')).toBeNull();
    expect(await client(h).getSeries('../x')).toBeNull();
    expect(await client(h).fetchSeriesCover('999')).toBeNull();
    expect(await client(h).fetchBookCover('999')).toBeNull();
    const failing = createKavitaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => new Response('boom', { status: 401 })),
    });
    const err = await failing.listLibraries().catch((e: unknown) => e);
    expect((err as Error).message).toBe('Kavita returned HTTP 401');
    const down = createKavitaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => {
        throw new TypeError(`connect ECONNREFUSED ${BASE}?apiKey=${KEY}`);
      }),
    });
    const netErr = await down.listLibraries().catch((e: unknown) => e);
    expect((netErr as Error).message).not.toContain(KEY);
    expect((netErr as Error).message).not.toContain('192.168');
    const bad = createKavitaClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: vi.fn<typeof fetch>(async () => json({ nope: 1 })) });
    await expect(bad.listSeries({ page: 0, size: 5 })).rejects.toThrow('unexpected payload');
  });

  it('proxies covers, refuses oversized ones and probes health without the key', async () => {
    const h = kavitaFetch();
    const cover = await client(h).fetchSeriesCover('7');
    expect(cover?.contentType).toBe('image/png');
    expect([...(cover?.buffer ?? [])]).toEqual([1, 2, 3]);
    expect((await client(h).fetchBookCover('11'))?.contentType).toBe('image/webp');
    const big = createKavitaClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => new Response('x', { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(6 * 1024 * 1024) } })),
    });
    expect(await big.fetchSeriesCover('7')).toBeNull();
    expect(await client(h).health()).toBe(true);
    expect(h.calls.at(-1)).toMatchObject({ url: `${BASE}/api/health`, key: null });
    const unconfigured = createKavitaClient({ baseUrl: '', apiKey: '' });
    expect(unconfigured.isConfigured).toBe(false);
    expect(await unconfigured.health()).toBe(false);
    await expect(unconfigured.listLibraries()).rejects.toThrow('not configured');
  });

  it('streams a chapter with the upstream filename, aborts upstream with the caller, and maps a missing chapter to null', async () => {
    const h = kavitaFetch();
    const controller = new AbortController();
    const payload = await client(h).fetchBookFile('11', { signal: controller.signal });
    expect(payload?.filename).toBe('Test Series v01.cbz');
    expect(h.calls.at(-1)?.url).toBe(`${BASE}/api/Download/chapter?chapterId=11`);
    expect(h.calls.at(-1)?.key).toBe(KEY);
    const upstream = h.signals.at(-1);
    expect(upstream?.aborted).toBe(false);
    controller.abort(new Error('Client disconnected'));
    expect(upstream?.aborted).toBe(true);
    await payload?.body?.cancel().catch(() => undefined);
    expect(await client(h).fetchBookFile('999', {})).toBeNull();
    expect(await client(h).fetchBookFile('x1', {})).toBeNull();
  });
});

describe('Kavita comic source and library index', () => {
  it('slices books by offset window and shapes HomeLobby routes', async () => {
    const h = kavitaFetch();
    const source = createKavitaComicSource(createKavitaClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: h.fetchImpl }));
    const first = await source.get('7', { offset: 0, limit: 3 });
    expect(first?.books.map((b) => b.id)).toEqual(['11', '12', '30']);
    expect(first?.hasMore).toBe(true);
    expect(first?.totalBooks).toBe(4);
    expect(first?.series.bookCount).toBe(4);
    const second = await source.get('7', { offset: 3, limit: 3 });
    expect(second?.books.map((b) => b.id)).toEqual(['40']);
    expect(second?.hasMore).toBe(false);
    expect(first?.books[0]?.downloadUrl).toBe('/api/comics/kavita/7/books/11/download?title=Volume+1');
    expect(first?.series.coverUrl).toBe('/api/comics/kavita/7/cover');
    expect(await source.get('999', { offset: 0, limit: 3 })).toBeNull();
  });

  it('contributes comic titles, genres and authors (from the detail) to the library index', async () => {
    const h = kavitaFetch();
    const source = createKavitaComicSource(createKavitaClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: h.fetchImpl }));
    const db = openDatabase(':memory:');
    const sources = createLibraryTitleSourceRegistry([createComicTitleSource(source, silent)]);
    const index = createLibraryIndexService({ db, sources, logger: silent });
    await index.refresh();
    const lookup = index.lookup([{ title: 'Test Series', authors: [] }]);
    expect(lookup.itemMatches[0]?.[0]).toMatchObject({ format: 'comic', sourceId: 'kavita', externalId: '7' });
    expect(index.titleFor('kavita', '7')).toBe('Test Series');
    db.close();
  });
});

const KOMGA_BASE = 'http://192.168.1.12:25600';
const komgaFetch = vi.fn<typeof fetch>(async (input) => {
  const path = new URL(typeof input === 'string' ? input : input.toString()).pathname;
  if (path === '/api/v1/libraries') return json([{ id: 'L1', name: 'Komga shelf' }]);
  if (path === '/api/v1/series/list') {
    return json({ content: [{ id: 'S1', libraryId: 'L1', metadata: { title: 'Komga Series' }, booksCount: 1 }], last: true, totalElements: 1 });
  }
  return new Response('not found', { status: 404 });
});

describe('Kavita comics routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(opts: { readonly kavita?: boolean; readonly komga?: boolean; readonly denied?: readonly string[] } = {}) {
    const harness = kavitaFetch();
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      ...(opts.kavita === false ? {} : { KAVITA_URL: BASE, KAVITA_API_KEY: KEY }),
      ...(opts.komga ? { KOMGA_URL: KOMGA_BASE, KOMGA_API_KEY: 'komga-key' } : {}),
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, { plexUserId: 'plex-kavita-user', username: 'reader', email: 'r@example.com', thumb: null, role: 'user' });
    if (opts.denied) replaceUserDeniedFeatures(db, subjectFor('plex', 'plex-kavita-user'), opts.denied);
    const session = createSession(db, { userId: user.id, sessionSecret: config.sessionSecret, ttlDays: 7 });
    const kavita = createKavitaDescriptor({ fetchImpl: harness.fetchImpl });
    const komga = createKomgaDescriptor({ fetchImpl: komgaFetch });
    const integrations: IntegrationRegistry = createIntegrationRegistry(
      createDefaultIntegrationRegistry()
        .list()
        .map((d) => (d.slug === kavita.slug ? kavita : d.slug === komga.slug ? komga : d)),
    );
    app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false, integrations });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, harness };
  }

  it('requires authentication on every Kavita comics endpoint', async () => {
    const h = await setup();
    for (const url of ['/api/comics/kavita/7', '/api/comics/kavita/7/cover', '/api/comics/kavita/7/books/11/cover', '/api/comics/kavita/7/books/11/download', '/api/library/items/kavita/7']) {
      expect((await h.app.inject({ method: 'GET', url })).statusCode, url).toBe(401);
    }
  });

  it('lists, details, proxies covers and streams downloads without leaking upstream data', async () => {
    const h = await setup();
    const get = (url: string) => h.app.inject({ method: 'GET', url, headers: { cookie: h.cookie } });
    const list = await get('/api/comics?q=test&library=kavita:3');
    expect(list.statusCode).toBe(200);
    const body = ComicsResponseSchema.parse(list.json());
    expect(body.libraries).toEqual([{ sourceId: 'kavita', id: '3', name: 'Comics' }]);
    expect(body.items[0]).toMatchObject({ sourceId: 'kavita', id: '7', coverUrl: '/api/comics/kavita/7/cover' });
    expect(list.body).not.toContain('/srv/secret');
    expect(list.body).not.toContain(KEY);

    const detail = await get('/api/comics/kavita/7?limit=2');
    const parsed = ComicSeriesDetailResponseSchema.parse(detail.json());
    expect(parsed.books.map((b) => b.id)).toEqual(['11', '12']);
    expect(parsed.hasMore).toBe(true);
    expect(detail.body).not.toContain('/srv/secret');
    expect((await get('/api/comics/kavita/999')).statusCode).toBe(404);

    for (const url of ['/api/comics/kavita/7/cover', '/api/comics/kavita/7/books/11/cover']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['cache-control']).toBe(
        'private, max-age=86400, stale-while-revalidate=604800',
      );
      expect(res.headers['etag']).toMatch(/^W\/"/);
    }
    expect((await get('/api/comics/kavita/7/books/999/cover')).statusCode).toBe(404);

    const dl = await get('/api/comics/kavita/7/books/11/download');
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-disposition']).toBe(
      `attachment; filename="Test Series v01.cbz"; filename*=UTF-8''Test%20Series%20v01.cbz`,
    );
    expect(dl.body).toBe('cbz-bytes');
    expect((await get('/api/comics/kavita/7/books/999/download')).statusCode).toBe(404);

    const item = await get('/api/library/items/kavita/7');
    const resolved = LibraryItemResponseSchema.parse(item.json());
    expect(resolved).toMatchObject({ format: 'comic', sourceId: 'kavita' });
    expect(item.body).not.toContain('/srv/secret');
    expect((await get('/api/library/items/kavita/999')).statusCode).toBe(404);
  });

  it('lists Komga and Kavita together, keeping each source and library apart', async () => {
    const h = await setup({ komga: true });
    const res = await h.app.inject({ method: 'GET', url: '/api/comics', headers: { cookie: h.cookie } });
    const body = ComicsResponseSchema.parse(res.json());
    expect(body.libraries.map((l) => `${l.sourceId}:${l.id}`).sort()).toEqual(['kavita:3', 'komga:L1']);
    expect(body.items.map((s) => `${s.sourceId}:${s.id}`).sort()).toEqual(['kavita:7', 'komga:S1']);
    const onlyKavita = ComicsResponseSchema.parse(
      (await h.app.inject({ method: 'GET', url: '/api/comics?library=kavita:3', headers: { cookie: h.cookie } })).json(),
    );
    expect(onlyKavita.items.map((s) => s.sourceId)).toEqual(['kavita']);
  });

  it('is unavailable without Kavita and honours a per-user comics denial', async () => {
    const none = await setup({ kavita: false });
    expect((await none.app.inject({ method: 'GET', url: '/api/comics/kavita/7', headers: { cookie: none.cookie } })).statusCode).toBe(404);
    expect((await none.app.inject({ method: 'GET', url: '/api/library/items/kavita/7', headers: { cookie: none.cookie } })).statusCode).toBe(404);
    await none.app.close();
    app = undefined;
    db?.close();

    const denied = await setup({ denied: ['comics'] });
    for (const url of ['/api/comics', '/api/comics/kavita/7', '/api/library/items/kavita/7']) {
      const res = await denied.app.inject({ method: 'GET', url, headers: { cookie: denied.cookie } });
      expect(res.statusCode, url).toBe(403);
      expect(res.json()).toMatchObject({ code: 'feature_disabled' });
    }
  });
});
