import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookRequestRecordSchema,
  BookRequestsListResponseSchema,
  BookSearchResponseSchema,
  ShelfmarkStatusResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { COVER_CACHE_CONTROL } from '../routes/shared.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createBookMetadataClient,
  type AudiobookshelfClient,
  type BookLibraryProvider,
} from '../providers/index.js';
import { pickBestShelfmarkRelease } from '../providers/shelfmarkMatcher.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

type BookMetadataLogger = NonNullable<Parameters<typeof createBookMetadataClient>[0]['logger']>;

describe('Shelfmark book metadata, cover proxy, and status routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  async function setupApp(opts: {
    readonly shelfmarkUrl?: string;
    readonly shelfmarkApiKey?: string;
    readonly shelfmarkAutoFulfill?: boolean;
    readonly fetchImpl?: typeof fetch;
    readonly logger?: BookMetadataLogger;
    readonly calibreWeb?: BookLibraryProvider;
    readonly audiobookshelf?: AudiobookshelfClient;
    readonly role?: 'admin' | 'user';
  }): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SHELFMARK_URL: opts.shelfmarkUrl ?? 'http://192.168.1.10:8084',
      SHELFMARK_API_KEY: opts.shelfmarkApiKey ?? 'shelfmark-secret-key',
      SHELFMARK_AUTO_FULFILL: opts.shelfmarkAutoFulfill ? 'true' : 'false',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55502',
      username: 'reader',
      email: 'reader@example.com',
      thumb: null,
      role: opts.role ?? 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      calibreWeb: opts.calibreWeb,
      audiobookshelf: opts.audiobookshelf,
      bookMetadata: createBookMetadataClient({
        config,
        fetchImpl: opts.fetchImpl,
        logger: opts.logger,
      }),
      logger: false,
    });

    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('maps Shelfmark v1.8.0 rich metadata, relative covers, and sort query param', async () => {
    const seenUrls: string[] = [];
    const seenHeaders: Array<HeadersInit | undefined> = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      seenUrls.push(url);
      seenHeaders.push(init?.headers);

      if (url.includes('/api/metadata/search')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                provider: 'hardcover',
                provider_id: '312460',
                title: 'Dune',
                authors: ['Frank Herbert'],
                publish_year: 1965,
                isbn_13: '9780441172719',
                isbn_10: '0441172717',
                cover_url: '/api/covers/hardcover_312460?url=https%3A%2F%2Fassets.hardcover.app%2Fdune.jpg',
                description: 'Set on the desert planet Arrakis.',
                series_name: 'Dune Chronicles',
                series_position: 1,
                display_fields: [
                  { icon: 'users', label: 'Readers', value: '12,345' },
                  { icon: 'star', label: 'Rating', value: '4.45' },
                ],
                source_url: 'https://hardcover.app/books/dune',
              },
              {
                id: 'openlib-2',
                title: 'Dune Messiah',
                author: 'Frank Herbert',
                year: '1969-10-15',
                isbn_10: '0441172695',
                cover: 'https://covers.example.org/messiah.jpg',
                source_url: 'http://insecure.example.com/messiah',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ fetchImpl: fetchMock });

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/books/search?q=dune&sort=popularity',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const body = BookSearchResponseSchema.parse(res.json());
    expect(body.source).toBe('shelfmark');
    expect(body.results).toHaveLength(2);

    const parsedUpstream = new URL(seenUrls[0] ?? '');
    expect(parsedUpstream.pathname).toBe('/api/metadata/search');
    expect(parsedUpstream.searchParams.get('query')).toBe('dune');
    expect(parsedUpstream.searchParams.get('sort')).toBe('popularity');
    expect((seenHeaders[0] as Record<string, string>)['X-Api-Key']).toBe('shelfmark-secret-key');

    const first = body.results[0];
    expect(first?.externalId).toBe('shelfmark:312460');
    expect(first?.isbn).toBe('9780441172719');
    expect(first?.coverUrl).toBe(
      '/api/requests/books/cover?path=%2Fapi%2Fcovers%2Fhardcover_312460%3Furl%3Dhttps%253A%252F%252Fassets.hardcover.app%252Fdune.jpg',
    );
    expect(first?.description).toBe('Set on the desert planet Arrakis.');
    expect(first?.seriesName).toBe('Dune Chronicles');
    expect(first?.seriesPosition).toBe(1);
    expect(first?.rating).toBe('4.45');
    expect(first?.provider).toBe('hardcover');
    expect(first?.sourceUrl).toBe('https://hardcover.app/books/dune');

    const second = body.results[1];
    expect(second?.isbn).toBe('0441172695');
    expect(second?.publishYear).toBe(1969);
    expect(second?.coverUrl).toBe('https://covers.example.org/messiah.jpg');
    expect(second?.sourceUrl).toBeNull();
  });

  it('logs structured warning without leaking API key and falls back to Open Library on Shelfmark error', async () => {
    const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];
    const logger: BookMetadataLogger = {
      warn(obj, msg) {
        warnings.push({ obj, msg });
      },
    };

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/metadata/search')) {
        return new Response('Internal Server Error', { status: 500 });
      }
      if (url.includes('openlibrary.org/search.json')) {
        return new Response(
          JSON.stringify({
            docs: [
              {
                key: '/works/OL1W',
                title: 'Fallback Book',
                author_name: ['Test Author'],
                first_publish_year: 2020,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({
      shelfmarkApiKey: 'super-secret-shelfmark-token',
      fetchImpl: fetchMock,
      logger,
    });

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/books/search?q=fallback',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const body = BookSearchResponseSchema.parse(res.json());
    expect(body.source).toBe('openlibrary');
    expect(body.results[0]?.title).toBe('Fallback Book');
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    const serializedWarnings = JSON.stringify(warnings);
    expect(serializedWarnings).not.toContain('super-secret-shelfmark-token');
  });

  it('streams valid Shelfmark covers and rejects traversal or non-cover paths with 404', async () => {
    const fakeImageBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const upstreamRequests: Array<{ url: string; apiKey?: string }> = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      upstreamRequests.push({ url, apiKey: headers['X-Api-Key'] });

      if (url.includes('/api/covers/hardcover_312460')) {
        return new Response(fakeImageBytes, {
          status: 200,
          headers: { 'content-type': 'image/jpeg; charset=binary' },
        });
      }
      return new Response('not found', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ fetchImpl: fetchMock });

    // Unauthenticated rejected
    const unauth = await server.inject({
      method: 'GET',
      url: '/api/requests/books/cover?path=%2Fapi%2Fcovers%2Fhardcover_312460',
    });
    expect(unauth.statusCode).toBe(401);

    // Valid cover proxy
    const validPath = '/api/covers/hardcover_312460?url=https%3A%2F%2Fassets.hardcover.app%2Fcover.jpg';
    const okRes = await server.inject({
      method: 'GET',
      url: `/api/requests/books/cover?path=${encodeURIComponent(validPath)}`,
      headers: { cookie: cookieHeader },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['content-type']).toBe('image/jpeg');
    expect(okRes.headers['cache-control']).toBe(COVER_CACHE_CONTROL);
    expect(okRes.headers['etag']).toBeDefined();
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
    expect(okRes.rawPayload).toEqual(fakeImageBytes);
    expect(upstreamRequests).toHaveLength(1);
    expect(upstreamRequests[0]?.apiKey).toBe('shelfmark-secret-key');

    const revalidated = await server.inject({
      method: 'GET',
      url: `/api/requests/books/cover?path=${encodeURIComponent(validPath)}`,
      headers: {
        cookie: cookieHeader,
        'if-none-match': String(okRes.headers['etag']),
      },
    });
    expect(revalidated.statusCode).toBe(304);
    expect(revalidated.rawPayload.byteLength).toBe(0);
    expect(revalidated.headers['cache-control']).toBe(COVER_CACHE_CONTROL);

    // Rejected paths must NOT hit upstream
    const badPaths = [
      '../etc/passwd',
      '/api/covers/../config',
      'https://evil.com/x.png',
      '/api/config',
      '/api/covers/foo\\bar',
      '/api/covers/user@evil.com',
      '/api/covers//evil.com/x.png',
    ];
    for (const bad of badPaths) {
      const badRes = await server.inject({
        method: 'GET',
        url: `/api/requests/books/cover?path=${encodeURIComponent(bad)}`,
        headers: { cookie: cookieHeader },
      });
      expect(badRes.statusCode).toBe(404);
    }
    expect(upstreamRequests).toHaveLength(2);
  });

  it('normalizes Shelfmark live queue status and handles upstream failures cleanly', async () => {
    let failUpstream = false;
    const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/status')) {
        if (failUpstream) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return new Response(
          JSON.stringify({
            downloading: {
              'dl-1': {
                title: 'Dune',
                author: 'Frank Herbert',
                progress: 64,
                format: 'epub',
                status_message: 'Downloading from source',
              },
            },
            queued: {
              'q-1': {
                title: 'Children of Dune',
                author: 'Frank Herbert',
                format: 'epub',
              },
            },
            locating: {},
            resolving: {},
            complete: {
              'c-1': {
                title: 'Dune Messiah',
                author: 'Frank Herbert',
                progress: 100,
                format: 'epub',
                message: 'Finished',
              },
            },
            error: {
              'e-1': {
                title: 'God Emperor of Dune',
                status_message: 'No mirror available',
              },
            },
            cancelled: {},
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({
      role: 'admin',
      fetchImpl: fetchMock,
      logger: {
        warn(obj, msg) {
          warnings.push({ obj, msg });
        },
      },
    });

    const unauth = await server.inject({
      method: 'GET',
      url: '/api/requests/books/shelfmark-status',
    });
    expect(unauth.statusCode).toBe(401);

    const okRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books/shelfmark-status',
      headers: { cookie: cookieHeader },
    });
    expect(okRes.statusCode).toBe(200);
    const statusBody = ShelfmarkStatusResponseSchema.parse(okRes.json());
    expect(statusBody.configured).toBe(true);
    expect(statusBody.reachable).toBe(true);
    expect(statusBody.activeCount).toBe(2);
    expect(statusBody.completeCount).toBe(1);
    expect(statusBody.errorCount).toBe(1);
    expect(statusBody.items).toHaveLength(4);
    expect(statusBody.items[0]).toEqual({
      id: 'dl-1',
      title: 'Dune',
      author: 'Frank Herbert',
      status: 'downloading',
      progress: 64,
      format: 'epub',
      statusMessage: 'Downloading from source',
    });
    expect(statusBody.items[1]?.status).toBe('queued');
    expect(statusBody.items[2]?.status).toBe('complete');
    expect(statusBody.items[3]?.status).toBe('error');

    // Upstream error returns reachable: false cleanly
    failUpstream = true;
    const errRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books/shelfmark-status',
      headers: { cookie: cookieHeader },
    });
    expect(errRes.statusCode).toBe(200);
    const errBody = ShelfmarkStatusResponseSchema.parse(errRes.json());
    expect(errBody).toEqual({
      configured: true,
      reachable: false,
      activeCount: 0,
      completeCount: 0,
      errorCount: 0,
      items: [],
    });
    expect(warnings.length).toBeGreaterThanOrEqual(1);
  });

  it('returns configured: false when SHELFMARK_URL is empty', async () => {
    const { app: server, cookieHeader } = await setupApp({ shelfmarkUrl: '', role: 'admin' });

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/books/shelfmark-status',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    expect(ShelfmarkStatusResponseSchema.parse(res.json())).toEqual({
      configured: false,
      reachable: false,
      activeCount: 0,
      completeCount: 0,
      errorCount: 0,
      items: [],
    });
  });

  it('forwards POST /api/requests/books to Shelfmark /api/requests and stores record in SQLite', async () => {
    const captured: Array<{
      url: string;
      method: string | undefined;
      headers: Record<string, string>;
      body: unknown;
    }> = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
      captured.push({ url, method: init?.method, headers, body });

      if (url.endsWith('/api/requests')) {
        return new Response(JSON.stringify({ id: 42 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ fetchImpl: fetchMock });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:312460',
        title: 'Dune',
        authors: ['Frank Herbert'],
        publishYear: 1965,
        isbn: '9780441172719',
        coverUrl: '/api/requests/books/cover?path=%2Fapi%2Fcovers%2Fhardcover_312460',
        provider: 'hardcover',
        seriesName: 'Dune Chronicles',
        seriesPosition: 1,
        sourceUrl: 'https://hardcover.app/books/dune',
        note: '',
      },
    });

    expect(res.statusCode).toBe(201);
    const created = BookRequestRecordSchema.parse(res.json<{ request: unknown }>().request);
    expect(created.title).toBe('Dune');
    expect(created.note).toBe('Sent to Shelfmark (#42)');

    expect(captured).toHaveLength(1);
    expect(captured[0]?.url).toBe('http://192.168.1.10:8084/api/requests');
    expect(captured[0]?.method).toBe('POST');
    expect(captured[0]?.headers['X-Api-Key']).toBe('shelfmark-secret-key');
    expect(captured[0]?.headers['Authorization']).toBe('Bearer shelfmark-secret-key');
    expect(captured[0]?.body).toEqual({
      book_data: {
        title: 'Dune',
        author: 'Frank Herbert',
        content_type: 'ebook',
        provider: 'hardcover',
        provider_id: '312460',
        year: 1965,
        series_name: 'Dune Chronicles',
        series_position: 1,
        source_url: 'https://hardcover.app/books/dune',
      },
      release_data: null,
      context: {
        source: '*',
        content_type: 'ebook',
        request_level: 'book',
      },
      note: 'Requested by reader via Home Lobby',
    });
  });

  it('returns 502 and does not insert into SQLite when Shelfmark rejects POST /api/requests', async () => {
    const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response(JSON.stringify({ error: 'Requests disabled upstream' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkApiKey: 'super-secret-shelfmark-token',
      fetchImpl: fetchMock,
      logger: {
        warn(obj, msg) {
          warnings.push({ obj, msg });
        },
      },
    });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'audiobook',
        externalId: 'shelfmark:999',
        title: 'Dune Messiah',
        authors: ['Frank Herbert'],
        publishYear: 1969,
      },
    });

    expect(res.statusCode).toBe(502);
    expect(res.json<{ error: string }>().error).toBe('Unable to submit book request to Shelfmark');

    const listRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json<{ requests: unknown[] }>().requests).toHaveLength(0);

    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(warnings)).not.toContain('super-secret-shelfmark-token');
  });

  it('still creates a local SQLite book request when SHELFMARK_URL is not configured', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkUrl: '',
      fetchImpl: fetchMock,
    });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'ol:/works/OL1W',
        title: 'Local Only Book',
        authors: ['Local Author'],
        publishYear: 2024,
      },
    });

    expect(res.statusCode).toBe(201);
    const created = BookRequestRecordSchema.parse(res.json<{ request: unknown }>().request);
    expect(created.title).toBe('Local Only Book');
    expect(created.note).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pickBestShelfmarkRelease selects clean epub/m4b matches and rejects graphic novels, foreign, and oversized hits', () => {
    const picked = pickBestShelfmarkRelease(
      {
        title: 'Breakfast of Champions',
        authors: ['Kurt Vonnegut'],
        kind: 'ebook',
        publishYear: 1973,
      },
      [
        {
          source: 'prowlarr',
          source_id: 'graphic-1',
          title: 'Kurt Vonnegut - Breakfast of Champions [Graphic Novel]',
          protocol: 'nzb',
          size_bytes: 96_000_000,
          extra: { categories: [7030] },
        },
        {
          source: 'prowlarr',
          source_id: 'foreign-1',
          title: 'Kurt Vonnegut - Breakfast of Champions -DE- epub',
          protocol: 'nzb',
          size_bytes: 2_000_000,
        },
        {
          source: 'prowlarr',
          source_id: 'dead-torrent',
          title: 'Kurt Vonnegut - Breakfast of Champions epub',
          protocol: 'torrent',
          seeders: 0,
          size_bytes: 2_000_000,
        },
        {
          source: 'prowlarr',
          source_id: 'best-nzb',
          title: 'Kurt.Vonnegut-Breakfast.of.Champions.azw3.epub.mobi',
          protocol: 'nzb',
          size_bytes: 7_900_000,
        },
      ],
    );
    expect(picked?.sourceId).toBe('best-nzb');

    const rejectedAudio = pickBestShelfmarkRelease(
      {
        title: 'Dune',
        authors: ['Frank Herbert'],
        kind: 'audiobook',
        publishYear: 1965,
      },
      [
        {
          source: 'prowlarr',
          source_id: 'de-audio',
          title: 'Frank Herbert-Dune Der Wuestenplanet-WEB-DE-Audiobook-2020',
          protocol: 'nzb',
          size_bytes: 1_200_000_000,
        },
        {
          source: 'prowlarr',
          source_id: 'tiny-audio',
          title: 'Frank Herbert - Dune m4b',
          protocol: 'nzb',
          size_bytes: 5_000_000,
        },
      ],
    );
    expect(rejectedAudio).toBeNull();
  });

  it('auto-queues a confident release asynchronously when SHELFMARK_AUTO_FULFILL=true and marks request approved', async () => {
    const downloadPayloads: unknown[] = [];
    const requestPayloads: unknown[] = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/config') && method === 'GET') {
        return new Response(
          JSON.stringify({
            release_search_timeout: 60.0,
            default_release_source: 'prowlarr',
            default_release_source_audiobook: 'prowlarr',
            default_language: ['en'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/releases?') && method === 'GET') {
        return new Response(
          JSON.stringify({
            releases: [
              {
                source: 'prowlarr',
                source_id: 'nzb-274620',
                title: 'Kurt.Vonnegut-Breakfast.of.Champions.azw3.epub.mobi',
                protocol: 'nzb',
                size_bytes: 7_900_000,
                download_url: 'https://nzbgeek.info/dl/274620',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/releases/download') && method === 'POST') {
        downloadPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ status: 'queued', priority: 0 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/api/requests') && method === 'POST') {
        requestPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ id: 99 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkAutoFulfill: true,
      fetchImpl: fetchMock,
    });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:274620',
        title: 'Breakfast of Champions',
        authors: ['Kurt Vonnegut'],
        publishYear: 1973,
        provider: 'hardcover',
      },
    });

    expect(res.statusCode).toBe(201);
    const created = BookRequestRecordSchema.parse(res.json<{ request: unknown }>().request);
    expect(created.status).toBe('pending');
    expect(created.note).toBe('Searching Shelfmark...');

    await vi.waitFor(async () => {
      const listRes = await server.inject({
        method: 'GET',
        url: '/api/requests/books',
        headers: { cookie: cookieHeader },
      });
      const parsed = BookRequestsListResponseSchema.parse(listRes.json());
      expect(parsed.requests[0]?.status).toBe('approved');
      expect(parsed.requests[0]?.note).toBe('Auto-queued in Shelfmark');
    });

    expect(downloadPayloads).toHaveLength(1);
    expect(downloadPayloads[0]).toMatchObject({
      source: 'prowlarr',
      source_id: 'nzb-274620',
      title: 'Breakfast of Champions',
      author: 'Kurt Vonnegut',
      content_type: 'ebook',
    });
    expect(requestPayloads).toHaveLength(0);
  });

  it('falls back to pending Shelfmark request asynchronously when SHELFMARK_AUTO_FULFILL=true finds no confident match', async () => {
    const requestPayloads: unknown[] = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/releases?') && method === 'GET') {
        return new Response(
          JSON.stringify({
            releases: [
              {
                source: 'prowlarr',
                source_id: 'comic-only',
                title: 'Frank Herbert - Dune [Graphic Novel] [webp]',
                protocol: 'nzb',
                size_bytes: 96_000_000,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/requests') && method === 'POST') {
        requestPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ id: 55 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkAutoFulfill: true,
      fetchImpl: fetchMock,
    });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:312460',
        title: 'Dune',
        authors: ['Frank Herbert'],
        publishYear: 1965,
        provider: 'hardcover',
      },
    });

    expect(res.statusCode).toBe(201);
    const created = BookRequestRecordSchema.parse(res.json<{ request: unknown }>().request);
    expect(created.status).toBe('pending');

    await vi.waitFor(async () => {
      const listRes = await server.inject({
        method: 'GET',
        url: '/api/requests/books',
        headers: { cookie: cookieHeader },
      });
      const parsed = BookRequestsListResponseSchema.parse(listRes.json());
      expect(parsed.requests[0]?.status).toBe('pending');
      expect(parsed.requests[0]?.note).toBe('Sent to Shelfmark (#55)');
    });
    expect(requestPayloads).toHaveLength(1);
  });

  it('mirrors Shelfmark /api/config release source and languages and caches config across requests', async () => {
    let configCalls = 0;
    const seenReleaseUrls: string[] = [];
    const downloadPayloads: unknown[] = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/config') && method === 'GET') {
        configCalls += 1;
        return new Response(
          JSON.stringify({
            release_search_timeout: 45.0,
            default_release_source: 'direct_download',
            default_release_source_audiobook: 'abb',
            default_language: ['en', 'de'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/releases?') && method === 'GET') {
        seenReleaseUrls.push(url);
        if (url.includes('content_type=audiobook')) {
          return new Response(
            JSON.stringify({
              releases: [
                {
                  source: 'abb',
                  source_id: 'ab-1',
                  title: 'Frank Herbert - Dune -DE- m4b',
                  language: 'de',
                  protocol: 'nzb',
                  size_bytes: 250_000_000,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            releases: [
              {
                source: 'direct_download',
                source_id: 'dd-1',
                title: 'Frank Herbert - Dune epub',
                protocol: 'http',
                size_bytes: 3_000_000,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/releases/download') && method === 'POST') {
        downloadPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ status: 'queued' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkAutoFulfill: true,
      fetchImpl: fetchMock,
    });

    await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:101',
        title: 'Dune',
        authors: ['Frank Herbert'],
        publishYear: 1965,
        provider: 'hardcover',
      },
    });
    await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'audiobook',
        externalId: 'shelfmark:101',
        title: 'Dune',
        authors: ['Frank Herbert'],
        publishYear: 1965,
        provider: 'hardcover',
      },
    });

    await vi.waitFor(() => {
      expect(downloadPayloads).toHaveLength(2);
    });

    expect(configCalls).toBe(1);
    expect(seenReleaseUrls.some((u) => u.includes('source=direct_download') && u.includes('content_type=ebook'))).toBe(true);
    expect(seenReleaseUrls.some((u) => u.includes('source=abb') && u.includes('content_type=audiobook'))).toBe(true);
    expect(downloadPayloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'direct_download', source_id: 'dd-1' }),
        expect.objectContaining({ source: 'abb', source_id: 'ab-1' }),
      ]),
    );
  });

  it('aborts background Shelfmark fulfillment if the user cancels the pending request while searching', async () => {
    let downloadCalled = false;
    let requestCalled = false;
    let releaseSignalAborted = false;

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/config')) {
        return new Response(JSON.stringify({ release_search_timeout: 60 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/releases?')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            releaseSignalAborted = true;
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      if (url.endsWith('/api/releases/download')) {
        downloadCalled = true;
      }
      if (url.endsWith('/api/requests')) {
        requestCalled = true;
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkAutoFulfill: true,
      fetchImpl: fetchMock,
    });

    const postRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:555',
        title: 'Slow Search Book',
        authors: ['Some Author'],
        publishYear: 2025,
        provider: 'hardcover',
      },
    });
    expect(postRes.statusCode).toBe(201);
    const created = BookRequestRecordSchema.parse(postRes.json<{ request: unknown }>().request);

    // Wait until the release search is in flight, then cancel the request.
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/releases?'))).toBe(true);
    });

    const delRes = await server.inject({
      method: 'DELETE',
      url: `/api/requests/books/${created.id}`,
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(delRes.statusCode).toBe(200);

    await vi.waitFor(() => {
      expect(releaseSignalAborted).toBe(true);
    });
    expect(downloadCalled).toBe(false);
    expect(requestCalled).toBe(false);
  });

  it('handles locale tags, all-language wildcard, and per-language filtering in pickBestShelfmarkRelease', () => {
    // en-US locale tag allowed under default English-only policy
    const localeMatch = pickBestShelfmarkRelease(
      { title: 'Dune', authors: ['Frank Herbert'], kind: 'ebook', publishYear: 1965 },
      [
        {
          source: 'prowlarr',
          source_id: 'en-us-1',
          title: 'Frank Herbert - Dune epub',
          language: 'en-US',
          protocol: 'nzb',
          size_bytes: 3_000_000,
        },
      ],
    );
    expect(localeMatch?.sourceId).toBe('en-us-1');

    // ['en', 'de'] allows German (-DE- / deu) while still rejecting French (-FR-)
    const multiLang = pickBestShelfmarkRelease(
      {
        title: 'Dune',
        authors: ['Frank Herbert'],
        kind: 'ebook',
        publishYear: 1965,
        allowedLanguages: ['en', 'de'],
      },
      [
        {
          source: 'prowlarr',
          source_id: 'fr-only',
          title: 'Frank Herbert - Dune -FR- epub',
          protocol: 'nzb',
          size_bytes: 3_000_000,
        },
        {
          source: 'prowlarr',
          source_id: 'de-alias',
          title: 'Frank Herbert - Dune -DE- epub',
          language: 'deu',
          protocol: 'nzb',
          size_bytes: 3_000_000,
        },
      ],
    );
    expect(multiLang?.sourceId).toBe('de-alias');

    // Only French with ['en', 'de'] is rejected
    const frRejected = pickBestShelfmarkRelease(
      {
        title: 'Dune',
        authors: ['Frank Herbert'],
        kind: 'ebook',
        publishYear: 1965,
        allowedLanguages: ['en', 'de'],
      },
      [
        {
          source: 'prowlarr',
          source_id: 'fr-only',
          title: 'Frank Herbert - Dune -FR- epub',
          protocol: 'nzb',
          size_bytes: 3_000_000,
        },
      ],
    );
    expect(frRejected).toBeNull();

    // 'all' allows any language
    const allAllowed = pickBestShelfmarkRelease(
      {
        title: 'Dune',
        authors: ['Frank Herbert'],
        kind: 'ebook',
        publishYear: 1965,
        allowedLanguages: ['all'],
      },
      [
        {
          source: 'prowlarr',
          source_id: 'fr-any',
          title: 'Frank Herbert - Dune -FR- epub',
          language: 'fr',
          protocol: 'nzb',
          size_bytes: 3_000_000,
        },
      ],
    );
    expect(allAllowed?.sourceId).toBe('fr-any');
  });

  it('preserves custom notes on async auto-fulfill and records background failure notes for both custom and blank notes', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/config')) {
        return new Response(JSON.stringify({ release_search_timeout: 30 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/releases?') && url.includes('book_id=701')) {
        return new Response(
          JSON.stringify({
            releases: [
              {
                source: 'prowlarr',
                source_id: 'ok-701',
                title: 'Frank Herbert - Dune epub',
                protocol: 'nzb',
                size_bytes: 3_000_000,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/releases/download') && method === 'POST') {
        return new Response(JSON.stringify({ status: 'queued' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/releases?')) {
        return new Response(JSON.stringify({ releases: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/api/requests') && method === 'POST') {
        return new Response(JSON.stringify({ error: 'Upstream down' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkAutoFulfill: true,
      fetchImpl: fetchMock,
    });

    // 1. Custom note preserved when auto-fulfilled
    await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:701',
        title: 'Dune',
        authors: ['Frank Herbert'],
        publishYear: 1965,
        provider: 'hardcover',
        note: 'For book club',
      },
    });

    // 2. Blank note gets failure message when fallback POST /api/requests fails
    await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:702',
        title: 'Dune Messiah',
        authors: ['Frank Herbert'],
        publishYear: 1969,
        provider: 'hardcover',
      },
    });

    // 3. Custom note gets failure marker appended when fallback POST /api/requests fails
    await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:703',
        title: 'Children of Dune',
        authors: ['Frank Herbert'],
        publishYear: 1976,
        provider: 'hardcover',
        note: 'Hardcover edition please',
      },
    });

    await vi.waitFor(async () => {
      const listRes = await server.inject({
        method: 'GET',
        url: '/api/requests/books',
        headers: { cookie: cookieHeader },
      });
      const parsed = BookRequestsListResponseSchema.parse(listRes.json());
      const byTitle = new Map(parsed.requests.map((r) => [r.title, r]));
      expect(byTitle.get('Dune')?.status).toBe('approved');
      expect(byTitle.get('Dune')?.note).toBe('For book club');
      expect(byTitle.get('Dune Messiah')?.note).toBe('Shelfmark request failed — review manually');
      expect(byTitle.get('Children of Dune')?.note).toBe(
        'Hardcover edition please [Shelfmark request failed — review manually]',
      );
    });
  });

  it('unblocks app.close() immediately even when Shelfmark /api/config hangs', async () => {
    let configStarted = false;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/config')) {
        configStarted = true;
        return new Promise<Response>(() => {
          // Intentionally never resolves to simulate a hanging upstream.
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkAutoFulfill: true,
      fetchImpl: fetchMock,
    });

    const postRes = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        externalId: 'shelfmark:808',
        title: 'Hanging Config Book',
        authors: ['Test Author'],
        publishYear: 2026,
        provider: 'hardcover',
      },
    });
    expect(postRes.statusCode).toBe(201);

    await vi.waitFor(() => {
      expect(configStarted).toBe(true);
    });

    const start = Date.now();
    await server.close();
    app = undefined;
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('reconciles pending ebook and audiobook requests to available when found in Calibre-Web or Audiobookshelf', async () => {
    const calibreWebStub: BookLibraryProvider = {
      isConfigured: true,
      listBooks: vi.fn(async () => ({
        configured: true,
        feed: 'all' as const,
        query: 'Breakfast of Champions',
        hasMore: false,
        nextOffset: null,
        books: [
          {
            id: 701,
            title: 'Breakfast of Champions',
            authors: ['Kurt Vonnegut'],
            summary: '',
            published: '1973',
            categories: [],
            hasCover: false,
            formats: [{ format: 'epub' as const, label: 'EPUB', mimeType: 'application/epub+zip' }],
          },
        ],
      })),
      fetchCover: vi.fn(async () => null),
      fetchDownload: vi.fn(async () => null),
    };

    const audiobookshelfStub: AudiobookshelfClient = {
      isConfigured: () => true,
      listAudiobooks: vi.fn(async () => ({
        configured: true,
        total: 1,
        items: [
          {
            id: 'abs-1',
            libraryId: 'lib-1',
            title: 'Project Hail Mary',
            subtitle: null,
            authors: ['Andy Weir'],
            narrators: ['Ray Porter'],
            seriesName: null,
            publishedYear: '2021',
            description: null,
            genres: [],
            durationSeconds: 58000,
            numChapters: 30,
            addedAt: '2026-12-15T00:00:00.000Z',
            coverUrl: '/api/audiobooks/abs-1/cover',
            downloadUrl: '/api/audiobooks/abs-1/download',
          },
        ],
      })),
      fetchCover: vi.fn(async () => null),
      fetchDownloadStream: vi.fn(async () => null),
    };

    const { app: server, cookieHeader, csrfToken } = await setupApp({
      shelfmarkUrl: '',
      calibreWeb: calibreWebStub,
      audiobookshelf: audiobookshelfStub,
    });

    await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'ebook',
        title: 'Breakfast of Champions',
        authors: ['Kurt Vonnegut'],
        publishYear: 1973,
      },
    });
    await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        kind: 'audiobook',
        title: 'Project Hail Mary',
        authors: ['Andy Weir'],
        publishYear: 2021,
      },
    });

    const listRes = await server.inject({
      method: 'GET',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader },
    });
    expect(listRes.statusCode).toBe(200);
    const parsed = BookRequestsListResponseSchema.parse(listRes.json());
    expect(parsed.requests).toHaveLength(2);
    expect(parsed.requests.every((r) => r.status === 'available')).toBe(true);
  });
});
