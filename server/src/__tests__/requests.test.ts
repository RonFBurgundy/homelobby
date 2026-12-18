import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookRequestRecordSchema,
  BookRequestsListResponseSchema,
  BookSearchResponseSchema,
  CreateMediaRequestResponseSchema,
  CreateMusicRequestResponseSchema,
  MusicDiscoverResponseSchema,
  SeerrDiscoverResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createBookMetadataClient,
  createSeerrClient,
  createTrackseerrClient,
} from '../providers/index.js';

describe('Seerr and TrackSeerr /api/requests routes', () => {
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
    readonly seerrFetch?: typeof fetch;
    readonly trackseerrFetch?: typeof fetch;
  }): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5250',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: opts.seerrFetch }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      logger: false,
    });

    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('requires authentication and CSRF on media & music request routes', async () => {
    const { app: server, cookieHeader } = await setupApp({});

    expect((await server.inject({ method: 'GET', url: '/api/requests/media' })).statusCode).toBe(401);
    expect((await server.inject({ method: 'GET', url: '/api/requests/music' })).statusCode).toBe(401);

    const noCsrfMedia = await server.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: { cookie: cookieHeader },
      payload: { mediaType: 'movie', mediaId: 100 },
    });
    expect(noCsrfMedia.statusCode).toBe(403);

    const noCsrfMusic = await server.inject({
      method: 'POST',
      url: '/api/requests/music',
      headers: { cookie: cookieHeader },
      payload: { itemType: 'album', title: 'Discovery', artist: 'Daft Punk' },
    });
    expect(noCsrfMusic.statusCode).toBe(403);
  });

  it('proxies Seerr discovery and attributes TV requests to the signed-in Plex user', async () => {
    let capturedRequestBody: Record<string, unknown> | null = null;
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/discover/trending')) {
        return new Response(
          JSON.stringify({
            page: 1,
            totalPages: 3,
            results: [
              {
                id: 603,
                mediaType: 'movie',
                title: 'The Matrix',
                overview: 'A computer hacker learns the truth.',
                releaseDate: '1999-03-31',
                posterPath: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
                voteAverage: 8.21,
                mediaInfo: { status: 5 },
              },
              {
                id: 1396,
                mediaType: 'tv',
                name: 'Breaking Bad',
                overview: 'Chemistry teacher.',
                firstAirDate: '2008-01-20',
                posterPath: '/ggFHVNu6YYI5L9pCfOacjizRGt.jpg',
                voteAverage: 8.9,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/user')) {
        return new Response(
          JSON.stringify({
            results: [{ id: 9, plexId: 55501, plexUsername: 'alice', email: 'alice@example.com' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/request') && init?.method === 'POST') {
        capturedRequestBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: 77, status: 1 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ seerrFetch });

    const discoverRes = await server.inject({
      method: 'GET',
      url: '/api/requests/media?feed=trending',
      headers: { cookie: cookieHeader },
    });
    expect(discoverRes.statusCode).toBe(200);
    const parsed = SeerrDiscoverResponseSchema.parse(discoverRes.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.results).toHaveLength(2);
    expect(parsed.results[0]?.status).toBe('available');
    expect(parsed.results[0]?.posterUrl).toBe(
      'https://image.tmdb.org/t/p/w342/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
    );

    const reqRes = await server.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { mediaType: 'tv', mediaId: 1396 },
    });
    expect(reqRes.statusCode).toBe(201);
    const reqBody = CreateMediaRequestResponseSchema.parse(reqRes.json());
    expect(reqBody).toEqual({ ok: true, requestId: 77, status: 'pending' });
    expect(capturedRequestBody).toEqual({
      mediaType: 'tv',
      mediaId: 1396,
      seasons: 'all',
      userId: 9,
    });
  });

  it('proxies TrackSeerr discovery and submits requests with X-Api-Key and X-Api-User', async () => {
    const captured: {
      headers: Record<string, string>;
      body: Record<string, unknown> | null;
    } = {
      headers: {},
      body: null,
    };

    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      captured.headers = (init?.headers as Record<string, string>) ?? {};
      if (url.includes('/api/discovery/trending')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'itunes:album:123',
                item_type: 'album',
                title: 'Random Access Memories',
                artist: 'Daft Punk',
                cover_url: 'https://is1-ssl.mzstatic.com/image/thumb/cover.jpg',
                release_date: '2013-05-17',
                status: 'none',
              },
            ],
            count: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/requests') && init?.method === 'POST') {
        captured.body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: 'req-99', status: 'pending' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ trackseerrFetch });

    const discoverRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music?feed=trending',
      headers: { cookie: cookieHeader },
    });
    expect(discoverRes.statusCode).toBe(200);
    const parsed = MusicDiscoverResponseSchema.parse(discoverRes.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.title).toBe('Random Access Memories');
    expect(captured.headers['X-Api-Key']).toBe('trackseerr-secret-key');
    expect(captured.headers['X-Api-User']).toBe('55501');

    const reqRes = await server.inject({
      method: 'POST',
      url: '/api/requests/music',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        itemType: 'album',
        title: 'Random Access Memories',
        artist: 'Daft Punk',
        foreignId: 'itunes:album:123',
      },
    });
    expect(reqRes.statusCode).toBe(201);
    const reqBody = CreateMusicRequestResponseSchema.parse(reqRes.json());
    expect(reqBody).toEqual({ ok: true, requestId: 'req-99', status: 'pending' });
    expect(captured.headers['X-Api-User']).toBe('55501');
    expect(captured.body?.['title']).toBe('Random Access Memories');
  });

  it('supports Book & Audiobook search, user-scoped requests, own-pending-only cancel, and returns 404 for removed admin patch route', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SHELFMARK_URL: 'http://192.168.1.10:8084',
    });
    db = openDatabase(':memory:');
    const adminUser = upsertUser(db, {
      plexUserId: 'admin-1',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'admin',
    });
    const aliceUser = upsertUser(db, {
      plexUserId: 'user-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });

    const adminSession = createSession(db, { userId: adminUser.id, ttlDays: 7 }, config.sessionSecret);
    const aliceSession = createSession(db, { userId: aliceUser.id, ttlDays: 7 }, config.sessionSecret);

    const bookFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/metadata/search')) {
        return new Response('unavailable', { status: 503 });
      }
      if (url.endsWith('/api/requests')) {
        return new Response(JSON.stringify({ id: 77 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('openlibrary.org/search.json')) {
        return new Response(
          JSON.stringify({
            docs: [
              {
                key: '/works/OL123W',
                title: 'Project Hail Mary',
                author_name: ['Andy Weir'],
                first_publish_year: 2021,
                isbn: ['9780593135204'],
                cover_i: 10521270,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    app = await buildApp({
      config,
      db,
      bookMetadata: createBookMetadataClient({ config, fetchImpl: bookFetch }),
      logger: false,
    });

    const aliceCookie = `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`;
    const adminCookie = `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`;

    // Search falls back cleanly to Open Library when Shelfmark is unreachable
    const searchRes = await app.inject({
      method: 'GET',
      url: '/api/requests/books/search?q=hail+mary',
      headers: { cookie: aliceCookie },
    });
    expect(searchRes.statusCode).toBe(200);
    const searchBody = BookSearchResponseSchema.parse(searchRes.json());
    expect(searchBody.source).toBe('openlibrary');
    expect(searchBody.results[0]?.title).toBe('Project Hail Mary');

    // Alice submits an audiobook request
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: aliceCookie, [CSRF_HEADER_NAME]: aliceSession.csrfToken },
      payload: {
        kind: 'audiobook',
        externalId: 'ol:/works/OL123W',
        title: 'Project Hail Mary',
        authors: ['Andy Weir'],
        publishYear: 2021,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = BookRequestRecordSchema.parse(createRes.json<{ request: unknown }>().request);
    expect(created.status).toBe('pending');
    expect(created.kind).toBe('audiobook');

    // Alice sees her own request but NEVER internal shelfmarkUrl
    const aliceList = BookRequestsListResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/requests/books',
          headers: { cookie: aliceCookie },
        })
      ).json(),
    );
    expect(aliceList.requests).toHaveLength(1);
    expect(aliceList.shelfmarkUrl).toBeNull();

    // Admin sees shelfmarkUrl, but ONLY their own book requests (0, not Alice's)
    const adminList = BookRequestsListResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/requests/books',
          headers: { cookie: adminCookie },
        })
      ).json(),
    );
    expect(adminList.shelfmarkUrl).toBe('http://192.168.1.10:8084');
    expect(adminList.requests).toHaveLength(0);

    // Removed PATCH /api/admin/requests/books/:id returns 404
    const removedPatch = await app.inject({
      method: 'PATCH',
      url: `/api/admin/requests/books/${created.id}`,
      headers: { cookie: adminCookie, [CSRF_HEADER_NAME]: adminSession.csrfToken },
      payload: { status: 'approved' },
    });
    expect(removedPatch.statusCode).toBe(404);

    // Admin CANNOT delete Alice's pending book request
    const adminForbiddenDelete = await app.inject({
      method: 'DELETE',
      url: `/api/requests/books/${created.id}`,
      headers: { cookie: adminCookie, [CSRF_HEADER_NAME]: adminSession.csrfToken },
    });
    expect(adminForbiddenDelete.statusCode).toBe(403);

    // Alice CAN cancel her own pending book request
    const aliceCancel = await app.inject({
      method: 'DELETE',
      url: `/api/requests/books/${created.id}`,
      headers: { cookie: aliceCookie, [CSRF_HEADER_NAME]: aliceSession.csrfToken },
    });
    expect(aliceCancel.statusCode).toBe(200);
    expect(aliceCancel.json()).toEqual({ ok: true });
  });
});
