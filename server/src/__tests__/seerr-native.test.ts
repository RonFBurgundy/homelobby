import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  CreateMediaRequestResponseSchema,
  SeerrHomeResponseSchema,
  SeerrMediaDetailSchema,
  SeerrRequestsListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { SEERR_PERMISSION } from '../providers/seerr.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('Seerr near-native discovery, detail, and user-scoped requests', () => {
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
  }): Promise<{
    app: FastifyInstance;
    userCookie: string;
    userCsrf: string;
    adminCookie: string;
    adminCsrf: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    db = openDatabase(':memory:');
    const regularUser = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const adminUser = upsertUser(db, {
      plexUserId: '55500',
      username: 'admin',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });

    const userSession = createSession(db, { userId: regularUser.id, ttlDays: 7 }, config.sessionSecret);
    const adminSession = createSession(db, { userId: adminUser.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: opts.seerrFetch }),
      logger: false,
    });

    return {
      app,
      userCookie: `${SESSION_COOKIE_NAME}=${userSession.rawToken}`,
      userCsrf: userSession.csrfToken,
      adminCookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
      adminCsrf: adminSession.csrfToken,
    };
  }

  it('returns multi-row discovery home and survives partial row failures', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/discover/trending')) {
        return new Response(
          JSON.stringify({
            page: 1,
            totalPages: 1,
            results: [
              {
                id: 603,
                mediaType: 'movie',
                title: 'The Matrix',
                overview: 'Hacker discovers truth.',
                releaseDate: '1999-03-31',
                posterPath: '/matrix.jpg',
                backdropPath: '/matrix-bg.jpg',
                voteAverage: 8.7,
                mediaInfo: { status: 5 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/discover/movies/upcoming')) {
        return new Response(JSON.stringify({ message: 'Upstream timeout' }), { status: 504 });
      }
      if (url.includes('/api/v1/discover/movies')) {
        return new Response(
          JSON.stringify({
            page: 1,
            totalPages: 1,
            results: [
              {
                id: 155,
                title: 'The Dark Knight',
                overview: 'Batman vs Joker.',
                releaseDate: '2008-07-18',
                posterPath: '/dk.jpg',
                voteAverage: 9.0,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/discover/tv/upcoming')) {
        return new Response(
          JSON.stringify({
            page: 1,
            totalPages: 1,
            results: [
              {
                id: 94997,
                name: 'House of the Dragon',
                overview: 'Targaryen civil war.',
                firstAirDate: '2022-08-21',
                posterPath: '/hotd.jpg',
                voteAverage: 8.4,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/discover/tv')) {
        return new Response(
          JSON.stringify({
            page: 1,
            totalPages: 1,
            results: [
              {
                id: 1396,
                name: 'Breaking Bad',
                overview: 'Chemistry teacher.',
                firstAirDate: '2008-01-20',
                posterPath: '/bb.jpg',
                voteAverage: 8.9,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, userCookie } = await setupApp({ seerrFetch });

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/media/home',
      headers: { cookie: userCookie },
    });

    expect(res.statusCode).toBe(200);
    const parsed = SeerrHomeResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.rows.map((r) => r.key).slice(0, 4)).toEqual([
      'trending',
      'movies',
      'tv',
      'upcoming_tv',
    ]);
    expect(parsed.rows[0]?.items[0]?.backdropUrl).toBe(
      'https://image.tmdb.org/t/p/w780/matrix-bg.jpg',
    );
  });

  it('fetches TV media detail with per-season status mapping and excludes season 0 specials', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/tv/1396')) {
        return new Response(
          JSON.stringify({
            id: 1396,
            name: 'Breaking Bad',
            tagline: 'Remember my name.',
            overview: 'A high school chemistry teacher.',
            firstAirDate: '2008-01-20',
            runtime: 45,
            voteAverage: 8.92,
            posterPath: '/bb.jpg',
            backdropPath: '/bb-bg.jpg',
            genres: [{ id: 18, name: 'Drama' }, { id: 80, name: 'Crime' }],
            status: 'Ended',
            seasons: [
              { seasonNumber: 0, name: 'Specials', episodeCount: 10, airDate: null },
              { seasonNumber: 1, name: 'Season 1', episodeCount: 7, airDate: '2008-01-20' },
              { seasonNumber: 2, name: 'Season 2', episodeCount: 13, airDate: '2009-03-08' },
            ],
            mediaInfo: {
              status: 4,
              status4k: 1,
              seasons: [
                { seasonNumber: 1, status: 5 },
                { seasonNumber: 2, status: 3 },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, userCookie } = await setupApp({ seerrFetch });

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/media/detail/tv/1396',
      headers: { cookie: userCookie },
    });
    expect(res.statusCode).toBe(200);
    const detail = SeerrMediaDetailSchema.parse(res.json());
    expect(detail.title).toBe('Breaking Bad');
    expect(detail.genres).toEqual(['Drama', 'Crime']);
    expect(detail.status).toBe('partially_available');
    expect(detail.status4k).toBe('unknown');
    expect(detail.seasons).toHaveLength(2);
    expect(detail.seasons[0]).toEqual({
      seasonNumber: 1,
      name: 'Season 1',
      episodeCount: 7,
      airDate: '2008-01-20',
      status: 'available',
    });
    expect(detail.seasons[1]?.status).toBe('processing');

    const notFound = await server.inject({
      method: 'GET',
      url: '/api/requests/media/detail/movie/999999',
      headers: { cookie: userCookie },
    });
    expect(notFound.statusCode).toBe(404);
  });

  it('creates TV requests with explicit seasons and is4k', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/settings/sonarr')) {
        return new Response(JSON.stringify([{ id: 1, is4k: true }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/settings/radarr')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/user')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 9,
                plexId: 55501,
                plexUsername: 'alice',
                email: 'alice@example.com',
                permissions: SEERR_PERMISSION.REQUEST_4K_TV,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/request') && init?.method === 'POST') {
        capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: 88, status: 1 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, userCookie, userCsrf } = await setupApp({ seerrFetch });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: { cookie: userCookie, [CSRF_HEADER_NAME]: userCsrf },
      payload: {
        mediaType: 'tv',
        mediaId: 1396,
        seasons: [1, 2],
        is4k: true,
      },
    });

    expect(res.statusCode).toBe(201);
    expect(CreateMediaRequestResponseSchema.parse(res.json())).toEqual({
      ok: true,
      requestId: 88,
      status: 'pending',
      canCancel: true,
      cancelRemovesRecordOnly: false,
    });
    expect(capturedBody).toEqual({
      mediaType: 'tv',
      mediaId: 1396,
      seasons: [1, 2],
      is4k: true,
      userId: 9,
    });
  });

  it('enforces user-scoped mine requests even for admins, exposes admin-only seerrUrl, and enriches missing titles/posters', async () => {
    let detailCallCount = 0;
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/request') && url.includes('requestedBy=9')) {
        return new Response(
          JSON.stringify({
            pageInfo: { results: 2 },
            results: [
              {
                id: 101,
                status: 1,
                is4k: false,
                createdAt: '2026-01-01T00:00:00.000Z',
                media: { tmdbId: 603, mediaType: 'movie', status: 2 },
                seasons: [],
                requestedBy: { id: 9, plexId: 55501, plexUsername: 'alice' },
              },
              {
                id: 102,
                status: 5,
                is4k: true,
                createdAt: '2026-01-02T00:00:00.000Z',
                media: { tmdbId: 603, mediaType: 'movie', status: 5 },
                seasons: [],
                requestedBy: { id: 9, plexId: 55501, plexUsername: 'alice' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/request') && url.includes('requestedBy=1')) {
        return new Response(
          JSON.stringify({
            pageInfo: { results: 1 },
            results: [
              {
                id: 201,
                status: 2,
                is4k: false,
                createdAt: '2026-01-03T00:00:00.000Z',
                media: { tmdbId: 999, mediaType: 'tv', status: 3 },
                seasons: [{ seasonNumber: 1 }],
                requestedBy: { id: 1, plexId: 55500, displayName: 'admin' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/request') && !url.includes('requestedBy=')) {
        return new Response(
          JSON.stringify({
            pageInfo: { results: 3 },
            results: [
              {
                id: 201,
                status: 2,
                is4k: false,
                createdAt: '2026-01-03T00:00:00.000Z',
                media: { tmdbId: 999, mediaType: 'tv', status: 3 },
                seasons: [{ seasonNumber: 1 }],
                requestedBy: { id: 1, plexId: 55500, displayName: 'admin' },
              },
              {
                id: 101,
                status: 1,
                is4k: false,
                createdAt: '2026-01-01T00:00:00.000Z',
                media: { tmdbId: 603, mediaType: 'movie', status: 2 },
                seasons: [],
                requestedBy: { id: 9, plexId: 55501, plexUsername: 'alice' },
              },
              {
                id: 102,
                status: 5,
                is4k: true,
                createdAt: '2026-01-02T00:00:00.000Z',
                media: { tmdbId: 603, mediaType: 'movie', status: 5 },
                seasons: [],
                requestedBy: { id: 9, plexId: 55501, plexUsername: 'alice' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/user')) {
        return new Response(
          JSON.stringify({
            results: [
              { id: 1, plexId: 55500, plexUsername: 'admin', email: 'admin@example.com' },
              { id: 9, plexId: 55501, plexUsername: 'alice', email: 'alice@example.com' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/movie/603')) {
        detailCallCount++;
        return new Response(
          JSON.stringify({
            id: 603,
            title: 'The Matrix',
            releaseDate: '1999-03-31',
            posterPath: '/matrix.jpg',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, userCookie, adminCookie } = await setupApp({ seerrFetch });

    // Non-admin requesting scope=all gets forced to scope=mine and seerrUrl=null
    const userRes = await server.inject({
      method: 'GET',
      url: '/api/requests/media/requests?scope=all',
      headers: { cookie: userCookie },
    });
    expect(userRes.statusCode).toBe(200);
    const userParsed = SeerrRequestsListResponseSchema.parse(userRes.json());
    expect(userParsed.scope).toBe('mine');
    expect(userParsed.seerrUrl).toBeNull();
    expect(userParsed.requests).toHaveLength(2);
    expect(userParsed.requests[0]?.title).toBe('The Matrix');
    expect(userParsed.requests[0]?.posterUrl).toBe('https://image.tmdb.org/t/p/w342/matrix.jpg');
    expect(userParsed.requests[1]?.status).toBe('completed');
    // Deduped detail fetch for movie 603 across both items
    expect(detailCallCount).toBe(1);

    // Admin default scope is still 'mine', with seerrUrl populated
    const adminDefaultRes = await server.inject({
      method: 'GET',
      url: '/api/requests/media/requests',
      headers: { cookie: adminCookie },
    });
    expect(adminDefaultRes.statusCode).toBe(200);
    const adminDefaultParsed = SeerrRequestsListResponseSchema.parse(adminDefaultRes.json());
    expect(adminDefaultParsed.scope).toBe('mine');
    expect(adminDefaultParsed.seerrUrl).toBe('http://192.168.1.10:5055');
    expect(adminDefaultParsed.requests).toHaveLength(1);
    expect(adminDefaultParsed.requests[0]?.title).toBe('TV #999');
    expect(adminDefaultParsed.requests[0]?.seasons).toEqual([1]);
    expect(adminDefaultParsed.requests[0]?.requestedBy).toBe('admin');
    expect(adminDefaultParsed.requests[0]?.requestedByViewer).toBe(true);

    // Admin requesting scope=all gets all users' requests with requestedByViewer
    const adminRes = await server.inject({
      method: 'GET',
      url: '/api/requests/media/requests?scope=all',
      headers: { cookie: adminCookie },
    });
    expect(adminRes.statusCode).toBe(200);
    const adminParsed = SeerrRequestsListResponseSchema.parse(adminRes.json());
    expect(adminParsed.scope).toBe('all');
    expect(adminParsed.seerrUrl).toBe('http://192.168.1.10:5055');
    expect(adminParsed.requests).toHaveLength(3);
    expect(adminParsed.requests[0]?.requestedBy).toBe('admin');
    expect(adminParsed.requests[0]?.requestedByViewer).toBe(true);
    expect(adminParsed.requests[1]?.requestedBy).toBe('alice');
    expect(adminParsed.requests[1]?.requestedByViewer).toBe(false);
  });

  it('enforces shared cancel policy on deleteRequest (owner pending-only, admin pre-available), and returns 404 for removed admin action route', async () => {
    const deletedIds: number[] = [];

    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.includes('/api/v1/user')) {
        return new Response(
          JSON.stringify({
            results: [
              { id: 1, plexId: 55500, plexUsername: 'admin' },
              { id: 9, plexId: 55501, plexUsername: 'alice' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/request/101') && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 101,
            status: 1,
            requestedBy: { id: 9, plexId: 55501 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/request/102') && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 102,
            status: 2, // already approved
            requestedBy: { id: 9, plexId: 55501 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/request/201') && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 201,
            status: 1,
            requestedBy: { id: 12, plexId: 99999 }, // owned by someone else
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/request/301') && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 301,
            status: 1,
            requestedBy: { id: 1, plexId: 55500 }, // admin's own pending request
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (method === 'DELETE' && url.includes('/api/v1/request/')) {
        const id = Number(url.split('/').pop());
        deletedIds.push(id);
        return new Response(null, { status: 204 });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, userCookie, userCsrf, adminCookie, adminCsrf } = await setupApp({
      seerrFetch,
    });

    // Non-owner cannot cancel request 201
    const forbiddenOther = await server.inject({
      method: 'DELETE',
      url: '/api/requests/media/requests/201',
      headers: { cookie: userCookie, [CSRF_HEADER_NAME]: userCsrf },
    });
    expect(forbiddenOther.statusCode).toBe(404);

    // Owner cannot cancel non-pending request 102
    const forbiddenApproved = await server.inject({
      method: 'DELETE',
      url: '/api/requests/media/requests/102',
      headers: { cookie: userCookie, [CSRF_HEADER_NAME]: userCsrf },
    });
    expect(forbiddenApproved.statusCode).toBe(403);

    // Owner can cancel own pending request 101
    const okOwnerDelete = await server.inject({
      method: 'DELETE',
      url: '/api/requests/media/requests/101',
      headers: { cookie: userCookie, [CSRF_HEADER_NAME]: userCsrf },
    });
    expect(okOwnerDelete.statusCode).toBe(200);
    expect(okOwnerDelete.json()).toEqual({ ok: true });

    // Admin CAN cancel another user's pending request 201 and approved request 102
    const okAdminOther = await server.inject({
      method: 'DELETE',
      url: '/api/requests/media/requests/201',
      headers: { cookie: adminCookie, [CSRF_HEADER_NAME]: adminCsrf },
    });
    expect(okAdminOther.statusCode).toBe(200);

    const okAdminApproved = await server.inject({
      method: 'DELETE',
      url: '/api/requests/media/requests/102',
      headers: { cookie: adminCookie, [CSRF_HEADER_NAME]: adminCsrf },
    });
    expect(okAdminApproved.statusCode).toBe(200);

    // Admin CAN cancel their own pending request 301
    const okAdminOwnDelete = await server.inject({
      method: 'DELETE',
      url: '/api/requests/media/requests/301',
      headers: { cookie: adminCookie, [CSRF_HEADER_NAME]: adminCsrf },
    });
    expect(okAdminOwnDelete.statusCode).toBe(200);
    expect(deletedIds).toEqual([101, 201, 102, 301]);

    // Removed admin action route returns 404
    const removedApprove = await server.inject({
      method: 'POST',
      url: '/api/admin/requests/media/requests/101/approve',
      headers: { cookie: adminCookie, [CSRF_HEADER_NAME]: adminCsrf },
    });
    expect(removedApprove.statusCode).toBe(404);
  });

  it('auto-imports missing Plex user into Seerr before submitting a request', async () => {
    const importedPayloads: unknown[] = [];
    const requestPayloads: unknown[] = [];
    let imported = false;

    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/v1/user/import-from-plex') && method === 'POST') {
        importedPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        imported = true;
        return new Response(
          JSON.stringify([{ id: 42, plexId: 55501, plexUsername: 'alice' }]),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/user') && method === 'GET') {
        const results = imported
          ? [
              { id: 1, plexId: 55500, plexUsername: 'admin' },
              { id: 42, plexId: 55501, plexUsername: 'alice' },
            ]
          : [{ id: 1, plexId: 55500, plexUsername: 'admin' }];
        return new Response(JSON.stringify({ results }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/request') && method === 'POST') {
        requestPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ id: 999, status: 1 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, userCookie, userCsrf } = await setupApp({ seerrFetch });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: { cookie: userCookie, [CSRF_HEADER_NAME]: userCsrf },
      payload: { mediaType: 'movie', mediaId: 603 },
    });

    expect(res.statusCode).toBe(201);
    expect(CreateMediaRequestResponseSchema.parse(res.json())).toEqual({
      ok: true,
      requestId: 999,
      status: 'pending',
      canCancel: true,
      cancelRemovesRecordOnly: false,
    });
    expect(importedPayloads).toEqual([{ plexIds: ['55501'] }]);
    expect(requestPayloads).toEqual([{ mediaType: 'movie', mediaId: 603, userId: 42 }]);
  });

  it('refuses to submit a Seerr request as admin when user cannot be resolved or imported', async () => {
    const requestPayloads: unknown[] = [];

    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/v1/user/import-from-plex') && method === 'POST') {
        return new Response(JSON.stringify([]), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/user') && method === 'GET') {
        return new Response(
          JSON.stringify({ results: [{ id: 1, plexId: 55500, plexUsername: 'admin' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/request') && method === 'POST') {
        requestPayloads.push(JSON.parse(String(init?.body ?? '{}')));
        return new Response(JSON.stringify({ id: 1000, status: 2 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, userCookie, userCsrf } = await setupApp({ seerrFetch });

    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: { cookie: userCookie, [CSRF_HEADER_NAME]: userCsrf },
      payload: { mediaType: 'movie', mediaId: 603 },
    });

    expect(res.statusCode).toBe(502);
    expect(requestPayloads).toHaveLength(0);
  });

  it('percent-encodes search query params so spaces become %20 not +', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    const seerrFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ page: 1, totalPages: 0, results: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const client = createSeerrClient({ config, fetchImpl: seerrFetch });
    await client.discover({ feed: 'trending', query: 'The Gift & Return', page: 1 });
    const called = String(seerrFetch.mock.calls[0]?.[0] ?? '');
    expect(called).toContain('query=The%20Gift%20%26%20Return');
    expect(called).not.toContain('query=The+Gift');
    expect(called).not.toContain('The Gift');
  });
});
