import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookActivityResponseSchema,
  BookCollectionsResponseSchema,
  BooksListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createCalibreWebClient, parseOpdsFeed } from '../providers/index.js';

const SAMPLE_OPDS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Calibre-Web New Books</title>
  <link rel="next" href="/opds/new?offset=20" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  <entry>
    <title>Dune &amp; Messiah</title>
    <id>urn:uuid:1234</id>
    <published>1965-08-01T00:00:00Z</published>
    <author><name>Frank Herbert</name></author>
    <category term="sci-fi" label="Science Fiction"/>
    <category term="classic" label="Classic"/>
    <summary type="html">&lt;p&gt;Desert planet &lt;b&gt;Arrakis&lt;/b&gt;.&lt;/p&gt;</summary>
    <link rel="http://opds-spec.org/image" href="/opds/cover/42" type="image/jpeg"/>
    <link rel="http://opds-spec.org/acquisition" href="/opds/download/42/epub/" type="application/epub+zip"/>
    <link rel="http://opds-spec.org/acquisition" href="/opds/download/42/pdf/" type="application/pdf"/>
  </entry>
  <entry>
    <title>Navigation Folder Only</title>
    <link rel="subsection" href="/opds/author/1" type="application/atom+xml"/>
  </entry>
</feed>`;

describe('Calibre-Web OPDS parser and client', () => {
  it('parses Atom OPDS entries, strips HTML from summaries, decodes entities, and extracts nextOffset', () => {
    const parsed = parseOpdsFeed(SAMPLE_OPDS_XML);
    expect(parsed.nextOffset).toBe(20);
    expect(parsed.books).toHaveLength(1);
    expect(parsed.books[0]).toEqual({
      id: 42,
      title: 'Dune & Messiah',
      authors: ['Frank Herbert'],
      summary: 'Desert planet Arrakis .',
      published: '1965-08-01T00:00:00Z',
      categories: ['Science Fiction', 'Classic'],
      hasCover: true,
      formats: [
        { format: 'epub', mimeType: 'application/epub+zip' },
        { format: 'pdf', mimeType: 'application/pdf' },
      ],
    });
  });

  it('splits semicolon-separated Calibre author strings, trims, drops empties, and deduplicates in order', () => {
    const multiAuthorXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Calibre-Web Multi-Author</title>
  <entry>
    <title>Destination: Void</title>
    <author><name>Frank Herbert; John R. Edwardson</name></author>
    <link rel="http://opds-spec.org/acquisition" href="/opds/download/99/epub/" type="application/epub+zip"/>
  </entry>
  <entry>
    <title>Co-Authored Edge Cases</title>
    <author><name>  Frank Herbert ; ; John R. Edwardson ; </name></author>
    <author><name>Frank Herbert; Brian Herbert</name></author>
    <link rel="http://opds-spec.org/acquisition" href="/opds/download/100/epub/" type="application/epub+zip"/>
  </entry>
</feed>`;

    const parsed = parseOpdsFeed(multiAuthorXml);
    expect(parsed.books).toHaveLength(2);
    expect(parsed.books[0]?.authors).toEqual(['Frank Herbert', 'John R. Edwardson']);
    expect(parsed.books[1]?.authors).toEqual([
      'Frank Herbert',
      'John R. Edwardson',
      'Brian Herbert',
    ]);
  });

  it('lists every book from the letter/00 acquisition feed and follows rel=next offsets', async () => {
    const page = (next: string | null) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Books</title>
  <link rel="start" href="/opds" type="application/atom+xml"/>
  ${next ? `<link rel="next" href="${next}" type="application/atom+xml;profile=opds-catalog"/>` : ''}
  <entry>
    <title>Book One</title>
    <author><name>Ann Author</name></author>
    <link rel="http://opds-spec.org/acquisition" href="/opds/download/7/epub/" type="application/epub+zip"/>
  </entry>
</feed>`;
    const config = loadConfig({
      NODE_ENV: 'test',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
    });
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(page('/opds/books/letter/00?offset=60'), { status: 200 }))
      .mockResolvedValueOnce(new Response(page(null), { status: 200 }));
    const client = createCalibreWebClient({ config, fetchImpl: mockFetch });
    const first = await client.listBooks({ feed: 'all' });
    expect(new URL(String(mockFetch.mock.calls[0]?.[0])).pathname).toBe('/opds/books/letter/00');
    expect(first.books).toHaveLength(1);
    expect(first.nextOffset).toBe(60);
    expect(first.hasMore).toBe(true);
    const last = await client.listBooks({ feed: 'all', offset: 60 });
    const lastUrl = new URL(String(mockFetch.mock.calls[1]?.[0]));
    expect(lastUrl.pathname).toBe('/opds/books/letter/00');
    expect(lastUrl.searchParams.get('offset')).toBe('60');
    expect(last.nextOffset).toBeNull();
    expect(last.hasMore).toBe(false);
  });

  it('returns configured:false when CALIBRE_WEB_URL is empty', async () => {
    const config = loadConfig({ NODE_ENV: 'test', CALIBRE_WEB_URL: '' });
    const client = createCalibreWebClient({ config });
    expect(client.isConfigured).toBe(false);
    const res = await client.listBooks({ feed: 'new' });
    expect(res).toEqual({
      configured: false,
      feed: 'new',
      query: '',
      books: [],
      hasMore: false,
      nextOffset: null,
    });
  });

  it('blocks SSRF-unsafe CALIBRE_WEB_URL and sends Basic Auth when credentials are set', async () => {
    const badConfig = loadConfig({
      NODE_ENV: 'test',
      CALIBRE_WEB_URL: 'http://169.254.169.254',
    });
    const badClient = createCalibreWebClient({ config: badConfig });
    await expect(badClient.listBooks({ feed: 'new' })).rejects.toThrow(/Invalid CALIBRE_WEB_URL/);

    const okConfig = loadConfig({
      NODE_ENV: 'test',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
      CALIBRE_WEB_USERNAME: 'opds-reader',
      CALIBRE_WEB_PASSWORD: 'secret-password',
    });
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(SAMPLE_OPDS_XML, {
        status: 200,
        headers: { 'content-type': 'application/atom+xml' },
      }),
    );

    const client = createCalibreWebClient({ config: okConfig, fetchImpl: mockFetch });
    const result = await client.listBooks({ feed: 'new', query: 'dune', offset: 10 });

    expect(result.configured).toBe(true);
    expect(result.books).toHaveLength(1);
    expect(result.hasMore).toBe(true);
    expect(result.nextOffset).toBe(20);

    const [calledUrl, calledInit] = mockFetch.mock.calls[0] ?? [];
    expect(calledUrl).toBe('http://192.168.1.10:8083/opds/search?query=dune&offset=10');
    const authHeader = (calledInit?.headers as Record<string, string>)['Authorization'];
    expect(authHeader).toBe(
      `Basic ${Buffer.from('opds-reader:secret-password', 'utf8').toString('base64')}`,
    );
  });
});

describe('/api/books routes', () => {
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

  async function setupBooksApp(fetchImpl?: typeof fetch): Promise<{
    app: FastifyInstance;
    sessionCookie: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-user-1',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const calibreWeb = createCalibreWebClient({ config, fetchImpl });

    app = await buildApp({
      config,
      db,
      calibreWeb,
      logger: false,
    });

    return {
      app,
      sessionCookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('requires authentication on /api/books, cover, and download endpoints', async () => {
    const { app: server } = await setupBooksApp();

    const listRes = await server.inject({ method: 'GET', url: '/api/books' });
    expect(listRes.statusCode).toBe(401);

    const coverRes = await server.inject({ method: 'GET', url: '/api/books/42/cover' });
    expect(coverRes.statusCode).toBe(401);

    const dlRes = await server.inject({ method: 'GET', url: '/api/books/42/download/epub' });
    expect(dlRes.statusCode).toBe(401);
  });

  it('returns parsed books, proxies valid covers, and streams allowlisted downloads', async () => {
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const fakeEpub = Buffer.from('PK\x03\x04fake-epub-content');

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/opds/new')) {
        return new Response(SAMPLE_OPDS_XML, {
          status: 200,
          headers: { 'content-type': 'application/atom+xml' },
        });
      }
      if (url.includes('/opds/cover/42')) {
        return new Response(fakeJpeg, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      if (url.includes('/opds/download/42/epub/')) {
        return new Response(fakeEpub, {
          status: 200,
          headers: {
            'content-type': 'application/epub+zip',
            'content-disposition': 'attachment; filename="Dune.epub"',
          },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, sessionCookie } = await setupBooksApp(mockFetch);

    const listRes = await server.inject({
      method: 'GET',
      url: '/api/books?feed=new',
      headers: { cookie: sessionCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = BooksListResponseSchema.parse(listRes.json());
    expect(listBody.books).toHaveLength(1);
    expect(listBody.books[0]?.title).toBe('Dune & Messiah');

    const coverRes = await server.inject({
      method: 'GET',
      url: '/api/books/42/cover',
      headers: { cookie: sessionCookie },
    });
    expect(coverRes.statusCode).toBe(200);
    expect(coverRes.headers['content-type']).toBe('image/jpeg');
    expect(coverRes.rawPayload).toEqual(fakeJpeg);

    const dlRes = await server.inject({
      method: 'GET',
      url: '/api/books/42/download/epub',
      headers: { cookie: sessionCookie },
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers['content-type']).toBe('application/epub+zip');
    expect(dlRes.headers['content-disposition']).toBe(`attachment; filename="Dune.epub"; filename*=UTF-8''Dune.epub`);
    expect(dlRes.rawPayload).toEqual(fakeEpub);

    // Unsupported format rejected with 400
    const badFormatRes = await server.inject({
      method: 'GET',
      url: '/api/books/42/download/exe',
      headers: { cookie: sessionCookie },
    });
    expect(badFormatRes.statusCode).toBe(400);

    // Invalid book ID rejected with 400
    const badIdRes = await server.inject({
      method: 'GET',
      url: '/api/books/not-a-number/cover',
      headers: { cookie: sessionCookie },
    });
    expect(badIdRes.statusCode).toBe(400);
  });

  it('tracks per-user bookmarks and download history cleanly with CSRF and user isolation', async () => {
    const fakeEpub = Buffer.from('PK\x03\x04fake-epub-content');
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(fakeEpub, {
        status: 200,
        headers: {
          'content-type': 'application/epub+zip',
          'content-disposition': 'attachment; filename="Dune.epub"',
        },
      }),
    );

    const { app: server, sessionCookie, csrfToken } = await setupBooksApp(mockFetch);

    // Bookmark requires CSRF
    const noCsrf = await server.inject({
      method: 'POST',
      url: '/api/books/bookmarks',
      headers: { cookie: sessionCookie },
      payload: { bookId: 42, title: 'Dune', authors: ['Frank Herbert'], hasCover: true },
    });
    expect(noCsrf.statusCode).toBe(403);

    // Save bookmark
    const saveRes = await server.inject({
      method: 'POST',
      url: '/api/books/bookmarks',
      headers: { cookie: sessionCookie, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        bookId: 42,
        title: 'Dune',
        authors: ['Frank Herbert'],
        hasCover: true,
        formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
      },
    });
    expect(saveRes.statusCode).toBe(201);

    // Download records history automatically
    const dlRes = await server.inject({
      method: 'GET',
      url: '/api/books/42/download/epub?title=Dune&authors=Frank%20Herbert',
      headers: { cookie: sessionCookie },
    });
    expect(dlRes.statusCode).toBe(200);

    // Activity reflects both bookmark and download for alice
    const actRes = await server.inject({
      method: 'GET',
      url: '/api/books/activity',
      headers: { cookie: sessionCookie },
    });
    expect(actRes.statusCode).toBe(200);
    const activity = BookActivityResponseSchema.parse(actRes.json());
    expect(activity.bookmarks).toHaveLength(1);
    expect(activity.bookmarks[0]?.bookId).toBe(42);
    expect(activity.downloads).toHaveLength(1);
    expect(activity.downloads[0]?.title).toBe('Dune');
    expect(activity.downloads[0]?.format).toBe('epub');

    // Remove bookmark
    const delRes = await server.inject({
      method: 'DELETE',
      url: '/api/books/bookmarks/42',
      headers: { cookie: sessionCookie, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(delRes.statusCode).toBe(200);

    const actAfterDel = BookActivityResponseSchema.parse(
      (
        await server.inject({
          method: 'GET',
          url: '/api/books/activity',
          headers: { cookie: sessionCookie },
        })
      ).json(),
    );
    expect(actAfterDel.bookmarks).toHaveLength(0);
    expect(actAfterDel.downloads).toHaveLength(1);
  });

  it('returns parsed Calibre-Web shelves and series, fetches collection books, and validates params', async () => {
    const shelfIndexXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:thr="http://purl.org/syndication/thread/1.0">
  <title>Shelves</title>
  <entry>
    <title>Sci-Fi &amp; Fantasy</title>
    <id>http://192.168.1.10:8083/opds/shelf/1</id>
    <link rel="subsection" href="/opds/shelf/1" type="application/atom+xml" thr:count="12"/>
  </entry>
  <entry>
    <title>Favorites</title>
    <id>urn:calibre-web:shelf:favorites</id>
    <link rel="subsection" href="/opds/shelf/7" type="application/atom+xml"/>
  </entry>
</feed>`;

    const seriesIndexXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Series</title>
  <entry>
    <title>Dune Chronicles</title>
    <id>urn:uuid:series-3</id>
    <link rel="subsection" href="/opds/series/3" type="application/atom+xml"/>
  </entry>
</feed>`;

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/opds/shelfindex')) {
        return new Response(shelfIndexXml, {
          status: 200,
          headers: { 'content-type': 'application/atom+xml' },
        });
      }
      if (url.endsWith('/opds/series/letter/00')) {
        return new Response(seriesIndexXml, {
          status: 200,
          headers: { 'content-type': 'application/atom+xml' },
        });
      }
      if (url.endsWith('/opds/shelf/1')) {
        return new Response(SAMPLE_OPDS_XML, {
          status: 200,
          headers: { 'content-type': 'application/atom+xml' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, sessionCookie } = await setupBooksApp(mockFetch);

    // Requires auth
    const unauthCollections = await server.inject({ method: 'GET', url: '/api/books/collections' });
    expect(unauthCollections.statusCode).toBe(401);

    const unauthCollectionBooks = await server.inject({
      method: 'GET',
      url: '/api/books/collections/shelf/1',
    });
    expect(unauthCollectionBooks.statusCode).toBe(401);

    // List collections (shelves + series)
    const collectionsRes = await server.inject({
      method: 'GET',
      url: '/api/books/collections',
      headers: { cookie: sessionCookie },
    });
    expect(collectionsRes.statusCode).toBe(200);
    const collectionsBody = BookCollectionsResponseSchema.parse(collectionsRes.json());
    expect(collectionsBody).toEqual({
      configured: true,
      shelves: [
        { id: '1', kind: 'shelf', name: 'Sci-Fi & Fantasy', itemCount: 12 },
        { id: '7', kind: 'shelf', name: 'Favorites', itemCount: null },
      ],
      series: [{ id: '3', kind: 'series', name: 'Dune Chronicles', itemCount: null }],
    });

    // Fetch books in shelf 1
    const shelfBooksRes = await server.inject({
      method: 'GET',
      url: '/api/books/collections/shelf/1',
      headers: { cookie: sessionCookie },
    });
    expect(shelfBooksRes.statusCode).toBe(200);
    const shelfBooksBody = BooksListResponseSchema.parse(shelfBooksRes.json());
    expect(shelfBooksBody.configured).toBe(true);
    expect(shelfBooksBody.feed).toBe('all');
    expect(shelfBooksBody.query).toBe('');
    expect(shelfBooksBody.books).toHaveLength(1);
    expect(shelfBooksBody.books[0]?.title).toBe('Dune & Messiah');

    // Invalid kind returns 400
    const badKindRes = await server.inject({
      method: 'GET',
      url: '/api/books/collections/author/1',
      headers: { cookie: sessionCookie },
    });
    expect(badKindRes.statusCode).toBe(400);

    // Non-numeric ID returns 400
    const badIdRes = await server.inject({
      method: 'GET',
      url: '/api/books/collections/shelf/abc',
      headers: { cookie: sessionCookie },
    });
    expect(badIdRes.statusCode).toBe(400);
  });

  function buildJpegWithDimensions(
    width: number,
    height: number,
    totalBytes: number,
  ): Uint8Array<ArrayBuffer> {
    const buf = new Uint8Array(new ArrayBuffer(totalBytes));
    buf[0] = 0xff;
    buf[1] = 0xd8; // SOI
    buf[2] = 0xff;
    buf[3] = 0xc0; // SOF0
    const view = new DataView(buf.buffer);
    view.setUint16(4, 11, false);
    buf[6] = 8;
    view.setUint16(7, height, false);
    view.setUint16(9, width, false);
    return buf;
  }

  it('fetches thumbnails via /opds/cover_240_240 with 404 fallback and detects disabled thumbnails by dimensions (or >600 KB fallback)', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      CALIBRE_WEB_URL: 'http://192.168.1.10:8083',
    });
    const smallThumb = buildJpegWithDimensions(340, 510, 12_000);
    // 300 KB noisy thumbnail with 340x510 dimensions must still be treated as enabled
    const noisyThumb = buildJpegWithDimensions(340, 510, 300 * 1024);
    const oversizedThumb = buildJpegWithDimensions(1000, 1500, 180 * 1024);
    const unknownLargeThumb = new Uint8Array(new ArrayBuffer(650 * 1024));
    unknownLargeThumb.set([0xff, 0xd8, 0xff, 0xe0], 0);
    const fullCover = buildJpegWithDimensions(1000, 1500, 40_000);

    const requestedPaths: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      requestedPaths.push(path);
      if (path === '/opds/cover_240_240/10') {
        return new Response(smallThumb, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      if (path === '/opds/cover_240_240/14') {
        return new Response(noisyThumb, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      if (path === '/opds/cover_240_240/11') {
        return new Response('Not found', { status: 404 });
      }
      if (path === '/opds/cover/11') {
        return new Response(fullCover, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      if (path === '/opds/cover_240_240/12') {
        return new Response(oversizedThumb, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      if (path === '/opds/cover_240_240/15') {
        return new Response(unknownLargeThumb, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      if (path === '/opds/cover/13') {
        return new Response(fullCover, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      }
      return new Response('Not found', { status: 404 });
    });

    const infoSpy = vi.fn();
    const warnSpy = vi.fn();
    const client = createCalibreWebClient({
      config,
      fetchImpl: mockFetch,
      logger: { info: infoSpy, warn: warnSpy },
    });

    expect(client.thumbnailStatus()).toBe('unknown');

    // Full cover fetch uses /opds/cover/:id and does not alter thumbnail status
    const full = await client.fetchCover(13);
    expect(full?.buffer.byteLength).toBe(fullCover.byteLength);
    expect(client.thumbnailStatus()).toBe('unknown');

    // Small thumb uses /opds/cover_240_240/:id and marks thumbnails enabled
    const thumb = await client.fetchCover(10, 'thumb');
    expect(thumb?.buffer.byteLength).toBe(smallThumb.byteLength);
    expect(client.thumbnailStatus()).toBe('enabled');

    // 300 KB buffer with 340x510 JPEG header stays enabled (regression for byte-size false positive)
    const noisy = await client.fetchCover(14, 'thumb');
    expect(noisy?.buffer.byteLength).toBe(noisyThumb.byteLength);
    expect(client.thumbnailStatus()).toBe('enabled');

    // 404 on /opds/cover_240_240/:id falls back to /opds/cover/:id
    const fallback = await client.fetchCover(11, 'thumb');
    expect(fallback?.buffer.byteLength).toBe(fullCover.byteLength);

    // 1000x1500 header marks thumbnails disabled and logs once per process
    const bloated1 = await client.fetchCover(12, 'thumb');
    expect(bloated1?.buffer.byteLength).toBe(oversizedThumb.byteLength);
    expect(client.thumbnailStatus()).toBe('disabled');
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy.mock.calls[0]?.[1]).toContain(
      'Calibre-Web returned full-size covers for thumbnail requests',
    );

    // Subsequent oversized thumb does not log a second time
    await client.fetchCover(12, 'thumb');
    expect(infoSpy).toHaveBeenCalledTimes(1);

    // Unknown dimensions > 600 KB also marks thumbnails disabled
    await client.fetchCover(15, 'thumb');
    expect(client.thumbnailStatus()).toBe('disabled');

    expect(requestedPaths).toEqual([
      '/opds/cover/13',
      '/opds/cover_240_240/10',
      '/opds/cover_240_240/14',
      '/opds/cover_240_240/11',
      '/opds/cover/11',
      '/opds/cover_240_240/12',
      '/opds/cover_240_240/12',
      '/opds/cover_240_240/15',
    ]);
  });

  it('validates ?size=thumb|full on /api/books/:id/cover, sets cache headers + weak ETag, and returns 304 on If-None-Match', async () => {
    const thumbBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
    const fullBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x03, 0x04, 0x05, 0x06]);
    const seenPaths: string[] = [];

    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      seenPaths.push(path);
      if (path === '/opds/cover_240_240/42') {
        return new Response(thumbBytes, {
          status: 200,
          headers: {
            'content-type': 'image/jpeg',
            etag: '"cw-thumb-42"',
            'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
          },
        });
      }
      if (path === '/opds/cover/42') {
        return new Response(fullBytes, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, sessionCookie } = await setupBooksApp(mockFetch);

    const badSize = await server.inject({
      method: 'GET',
      url: '/api/books/42/cover?size=huge',
      headers: { cookie: sessionCookie },
    });
    expect(badSize.statusCode).toBe(400);

    const thumbRes = await server.inject({
      method: 'GET',
      url: '/api/books/42/cover?size=thumb',
      headers: { cookie: sessionCookie },
    });
    expect(thumbRes.statusCode).toBe(200);
    expect(thumbRes.rawPayload).toEqual(thumbBytes);
    expect(thumbRes.headers['cache-control']).toBe(
      'private, max-age=86400, stale-while-revalidate=604800',
    );
    const thumbEtag = String(thumbRes.headers['etag']);
    expect(thumbEtag).toMatch(/^W\/"6-[0-9a-f]{16}"$/);

    const revalidated = await server.inject({
      method: 'GET',
      url: '/api/books/42/cover?size=thumb',
      headers: { cookie: sessionCookie, 'if-none-match': `"other", ${thumbEtag}` },
    });
    expect(revalidated.statusCode).toBe(304);
    expect(revalidated.headers['cache-control']).toBe(
      'private, max-age=86400, stale-while-revalidate=604800',
    );
    expect(revalidated.headers['etag']).toBe(thumbEtag);

    const fullRes = await server.inject({
      method: 'GET',
      url: '/api/books/42/cover',
      headers: { cookie: sessionCookie, 'if-none-match': 'W/"999"' },
    });
    expect(fullRes.statusCode).toBe(200);
    expect(fullRes.rawPayload).toEqual(fullBytes);
    expect(fullRes.headers['etag']).toBe('W/"8"');

    expect(seenPaths).toEqual([
      '/opds/cover_240_240/42',
      '/opds/cover_240_240/42',
      '/opds/cover/42',
    ]);
  });
});
