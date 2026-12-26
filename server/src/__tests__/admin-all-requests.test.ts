import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookRequestsListResponseSchema,
  CreateBookRequestSchema,
  MusicRequestsListResponseSchema,
  SeerrRequestsListResponseSchema,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookRequest, listAllBookRequestsPage } from '../db/bookRequests.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  createOmbiDescriptor,
} from '../integrations/index.js';
import { createOmbiClient } from '../providers/ombi.js';
import {
  createSeerrClient,
  createTrackseerrClient,
} from '../providers/index.js';
import { createOmbiMediaBackend } from '../services/mediaBackends/sources/ombi.js';
import { createSeerrMediaBackend } from '../services/mediaBackends/sources/seerr.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('admin scope=all request list endpoints', () => {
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

  function setupDbAndUsers() {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5250',
      TRACKSEERR_API_KEY: 'trackseerr-key',
      OMBI_URL: 'http://192.168.1.30:3579',
      OMBI_API_KEY: 'ombi-key',
    });
    const database = openDatabase(':memory:');
    db = database;

    const admin = upsertUser(database, {
      plexUserId: '10001',
      username: 'adminuser',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });
    const alice = upsertUser(database, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bob = upsertUser(database, {
      plexUserId: '55502',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    const adminSession = createSession(database, { userId: admin.id, ttlDays: 7 }, config.sessionSecret);
    const aliceSession = createSession(database, { userId: alice.id, ttlDays: 7 }, config.sessionSecret);

    return {
      config,
      database,
      admin,
      alice,
      bob,
      adminCookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
      aliceCookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`,
    };
  }

  describe('Seerr media requests (/api/requests/media/requests)', () => {
    function createSeerrFetch() {
      return vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/v1/user')) {
          return new Response(
            JSON.stringify({
              results: [
                { id: 1, plexId: 10001, plexUsername: 'adminuser' },
                { id: 2, plexId: 55501, plexUsername: 'alice' },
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
                  id: 10,
                  status: 1,
                  is4k: false,
                  createdAt: '2026-01-02T00:00:00.000Z',
                  media: { tmdbId: 603, mediaType: 'movie', status: 2, title: 'The Matrix' },
                  seasons: [],
                  requestedBy: { id: 1, plexId: 10001, plexUsername: 'adminuser' },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/request') && url.includes('requestedBy=2')) {
          return new Response(
            JSON.stringify({
              pageInfo: { results: 1 },
              results: [
                {
                  id: 11,
                  status: 1,
                  is4k: false,
                  createdAt: '2026-01-01T00:00:00.000Z',
                  media: { tmdbId: 155, mediaType: 'movie', status: 2, title: 'The Dark Knight' },
                  seasons: [],
                  requestedBy: { id: 2, plexId: 55501, plexUsername: 'alice' },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/request')) {
          return new Response(
            JSON.stringify({
              pageInfo: { results: 2 },
              results: [
                {
                  id: 10,
                  status: 1,
                  is4k: false,
                  createdAt: '2026-01-02T00:00:00.000Z',
                  media: { tmdbId: 603, mediaType: 'movie', status: 2, title: 'The Matrix' },
                  seasons: [],
                  requestedBy: { id: 1, plexId: 10001, plexUsername: 'adminuser' },
                },
                {
                  id: 11,
                  status: 1,
                  is4k: false,
                  createdAt: '2026-01-01T00:00:00.000Z',
                  media: { tmdbId: 155, mediaType: 'movie', status: 2, title: 'The Dark Knight' },
                  seasons: [],
                  requestedBy: { id: 2, plexId: 55501, plexUsername: 'alice' },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });
    }

    it('honours scope=all for admin with requestedBy and requestedByViewer, and falls back to mine for non-admin', async () => {
      const { config, database, alice, adminCookie, aliceCookie } = setupDbAndUsers();
      const seerrFetch = createSeerrFetch();
      const seerr = createSeerrClient({ config, fetchImpl: seerrFetch });
      app = await buildApp({ config, db: database, seerr, logger: false });

      // Default scope for admin is mine
      const adminDefault = SeerrRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/media/requests', headers: { cookie: adminCookie } })).json(),
      );
      expect(adminDefault.scope).toBe('mine');
      expect(adminDefault.requests.map((r) => r.id)).toEqual([10]);
      expect(adminDefault.requests[0]?.requestedByViewer).toBe(true);

      // Admin scope=all returns all users' requests
      const adminAll = SeerrRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/media/requests?scope=all', headers: { cookie: adminCookie } })).json(),
      );
      expect(adminAll.scope).toBe('all');
      expect(adminAll.requests).toHaveLength(2);
      expect(adminAll.requests[0]).toMatchObject({ id: 10, requestedBy: 'adminuser', requestedByViewer: true });
      expect(adminAll.requests[1]).toMatchObject({ id: 11, requestedBy: 'alice', requestedByViewer: false });

      // Non-admin scope=all silently falls back to mine
      const userAll = SeerrRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/media/requests?scope=all', headers: { cookie: aliceCookie } })).json(),
      );
      expect(userAll.scope).toBe('mine');
      expect(userAll.requests.map((r) => r.id)).toEqual([11]);
      expect(userAll.requests[0]?.requestedByViewer).toBe(true);

      // Invalid scope falls back to mine
      const invalidScope = SeerrRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/media/requests?scope=bogus', headers: { cookie: adminCookie } })).json(),
      );
      expect(invalidScope.scope).toBe('mine');
      expect(invalidScope.requests.map((r) => r.id)).toEqual([10]);

      // Defence in depth: Seerr MediaRequestBackend rejects allUsers for non-admin
      const backend = createSeerrMediaBackend(seerr);
      const directNonAdmin = await backend.listRequests(alice as AuthUser, { allUsers: true });
      expect(directNonAdmin.scope).toBe('mine');
      expect(directNonAdmin.requests.map((r) => r.id)).toEqual([11]);
    });
  });

  describe('Ombi media requests (/api/requests/media/requests)', () => {
    function createOmbiFetch() {
      const users = [
        { id: 'u-admin', userName: 'adminuser', emailAddress: null, userType: 2, providerUserId: '10001', claims: [] },
        { id: 'u-alice', userName: 'alice', emailAddress: null, userType: 2, providerUserId: '55501', claims: [] },
      ];
      const movies = [
        {
          id: 7,
          theMovieDbId: 603,
          title: 'The Matrix',
          posterPath: '/p.jpg',
          releaseDate: '1999-03-31T00:00:00Z',
          requestedDate: '2026-12-23T20:07:00Z',
          approved: false,
          available: false,
          denied: null,
          requestedUser: { id: 'u-admin', userName: 'adminuser' },
        },
        {
          id: 8,
          theMovieDbId: 604,
          title: 'Reloaded',
          posterPath: '/p2.jpg',
          releaseDate: '2003-05-15T00:00:00Z',
          requestedDate: '2026-12-23T20:08:00Z',
          approved: false,
          available: false,
          denied: null,
          requestedUser: { id: 'u-alice', userName: 'alice' },
        },
      ];
      return vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/Identity/Users') {
          return new Response(JSON.stringify(users), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.pathname === '/api/v1/Request/movie') {
          return new Response(JSON.stringify(movies), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.pathname === '/api/v1/Request/tv') {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response('{}', { status: 404 });
      });
    }

    it('honours scope=all for admin with requestedBy and requestedByViewer, and falls back to mine for non-admin', async () => {
      const { config, alice, admin, adminCookie, aliceCookie } = setupDbAndUsers();
      const ombiConfig = loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        OMBI_URL: 'http://192.168.1.30:3579',
        OMBI_API_KEY: 'ombi-key',
      });
      const ombiFetch = createOmbiFetch();
      const ombi = createOmbiClient({ baseUrl: 'http://192.168.1.30:3579', apiKey: 'ombi-key', fetchImpl: ombiFetch });
      const backend = createOmbiMediaBackend(ombi);

      // Defence in depth on backend directly
      const adminDefault = await backend.listRequests(admin);
      expect(adminDefault.scope).toBe('mine');
      expect(adminDefault.requests).toHaveLength(1);
      expect(adminDefault.requests[0]).toMatchObject({ requestedBy: 'adminuser', requestedByViewer: true });

      const adminAll = await backend.listRequests(admin, { allUsers: true });
      expect(adminAll.scope).toBe('all');
      expect(adminAll.requests).toHaveLength(2);
      expect(adminAll.requests.find((r) => r.requestedBy === 'adminuser')?.requestedByViewer).toBe(true);
      expect(adminAll.requests.find((r) => r.requestedBy === 'alice')?.requestedByViewer).toBe(false);

      const nonAdminAll = await backend.listRequests(alice, { allUsers: true });
      expect(nonAdminAll.scope).toBe('mine');
      expect(nonAdminAll.requests).toHaveLength(1);
      expect(nonAdminAll.requests[0]).toMatchObject({ requestedBy: 'alice', requestedByViewer: true });

      // Full HTTP route check with Ombi as the active media backend
      const boundOmbi = createOmbiDescriptor({ fetchImpl: ombiFetch });
      const integrations = createIntegrationRegistry(
        createDefaultIntegrationRegistry().list().map((d) => (d.slug === boundOmbi.slug ? boundOmbi : d)),
      );
      app = await buildApp({
        config: ombiConfig,
        db,
        logger: false,
        integrations,
      });

      const httpAdminAll = SeerrRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/media/requests?scope=all', headers: { cookie: adminCookie } })).json(),
      );
      expect(httpAdminAll.scope).toBe('all');
      expect(httpAdminAll.requests).toHaveLength(2);
      expect(httpAdminAll.requests.find((r) => r.requestedBy === 'adminuser')?.requestedByViewer).toBe(true);
      expect(httpAdminAll.requests.find((r) => r.requestedBy === 'alice')?.requestedByViewer).toBe(false);

      const httpUserAll = SeerrRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/media/requests?scope=all', headers: { cookie: aliceCookie } })).json(),
      );
      expect(httpUserAll.scope).toBe('mine');
      expect(httpUserAll.requests).toHaveLength(1);
      expect(httpUserAll.requests[0]).toMatchObject({ requestedBy: 'alice', requestedByViewer: true });
      void config;
    });
  });

  describe('TrackSeerr music requests (/api/requests/music/requests)', () => {
    it('honours scope=all for admin with requestedBy from users table and requestedByViewer, and falls back to mine for non-admin', async () => {
      const { config, database, adminCookie, aliceCookie } = setupDbAndUsers();
      const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/requests') {
          return new Response(
            JSON.stringify({
              requests: [
                { id: 'm-1', user_id: '10001', item_type: 'album', title: 'Admin Album', artist: 'A', status: 'pending' },
                { id: 'm-2', user_id: '55501', item_type: 'album', title: 'Alice Album', artist: 'B', status: 'pending' },
                { id: 'm-3', user_id: '55502', item_type: 'album', title: 'Bob Album', artist: 'C', status: 'pending' },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const trackseerr = createTrackseerrClient({ config, fetchImpl: trackseerrFetch });
      app = await buildApp({ config, db: database, trackseerr, logger: false });

      const adminDefault = MusicRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/music/requests', headers: { cookie: adminCookie } })).json(),
      );
      expect(adminDefault.scope).toBe('mine');
      expect(adminDefault.requests).toHaveLength(1);
      expect(adminDefault.requests[0]).toMatchObject({
        id: 'm-1',
        requestedBy: 'adminuser',
        requestedByViewer: true,
      });

      const adminAll = MusicRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/music/requests?scope=all', headers: { cookie: adminCookie } })).json(),
      );
      expect(adminAll.scope).toBe('all');
      expect(adminAll.requests).toHaveLength(3);
      expect(adminAll.requests.find((r) => r.id === 'm-1')).toMatchObject({
        requestedBy: 'adminuser',
        requestedByViewer: true,
      });
      expect(adminAll.requests.find((r) => r.id === 'm-2')).toMatchObject({
        requestedBy: 'alice',
        requestedByViewer: false,
      });
      expect(adminAll.requests.find((r) => r.id === 'm-3')).toMatchObject({
        requestedBy: 'bob',
        requestedByViewer: false,
      });

      const userAll = MusicRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/music/requests?scope=all', headers: { cookie: aliceCookie } })).json(),
      );
      expect(userAll.scope).toBe('mine');
      expect(userAll.requests).toHaveLength(1);
      expect(userAll.requests[0]).toMatchObject({
        id: 'm-2',
        requestedBy: 'alice',
        requestedByViewer: true,
      });
    });
  });

  describe('Books requests (/api/requests/books)', () => {
    it('honours scope=all for admin (paged and unpaged) with requestedBy and requestedByViewer, and falls back to mine for non-admin', async () => {
      const { config, database, admin, alice, bob, adminCookie, aliceCookie } = setupDbAndUsers();

      createBookRequest(database, admin, CreateBookRequestSchema.parse({ kind: 'ebook', title: 'Admin Book', authors: ['Author A'] }));
      createBookRequest(database, alice, CreateBookRequestSchema.parse({ kind: 'ebook', title: 'Alice Book', authors: ['Author B'] }));
      createBookRequest(database, bob, CreateBookRequestSchema.parse({ kind: 'audiobook', title: 'Bob Audiobook', authors: ['Author C'] }));

      // Direct unit check on listAllBookRequestsPage
      const page1 = listAllBookRequestsPage(database, 2, 0, admin.id);
      expect(page1.hasMore).toBe(true);
      expect(page1.requests).toHaveLength(2);
      const page2 = listAllBookRequestsPage(database, 2, 2, admin.id);
      expect(page2.hasMore).toBe(false);
      expect(page2.requests).toHaveLength(1);

      app = await buildApp({ config, db: database, logger: false });

      // Admin default scope is mine
      const adminDefault = BookRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/books', headers: { cookie: adminCookie } })).json(),
      );
      expect(adminDefault.scope).toBe('mine');
      expect(adminDefault.requests).toHaveLength(1);
      expect(adminDefault.requests[0]).toMatchObject({
        title: 'Admin Book',
        requestedBy: 'adminuser',
        requestedByViewer: true,
      });

      // Admin scope=all (unpaged)
      const adminAll = BookRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/books?scope=all', headers: { cookie: adminCookie } })).json(),
      );
      expect(adminAll.scope).toBe('all');
      expect(adminAll.requests).toHaveLength(3);
      expect(adminAll.requests.find((r) => r.title === 'Admin Book')).toMatchObject({
        requestedBy: 'adminuser',
        requestedByViewer: true,
      });
      expect(adminAll.requests.find((r) => r.title === 'Alice Book')).toMatchObject({
        requestedBy: 'alice',
        requestedByViewer: false,
      });
      expect(adminAll.requests.find((r) => r.title === 'Bob Audiobook')).toMatchObject({
        requestedBy: 'bob',
        requestedByViewer: false,
      });

      // Admin scope=all (paged)
      const adminAllPaged = BookRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/books?scope=all&limit=2&offset=0', headers: { cookie: adminCookie } })).json(),
      );
      expect(adminAllPaged.scope).toBe('all');
      expect(adminAllPaged.hasMore).toBe(true);
      expect(adminAllPaged.requests).toHaveLength(2);

      // Non-admin scope=all silently falls back to mine
      const userAll = BookRequestsListResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/requests/books?scope=all', headers: { cookie: aliceCookie } })).json(),
      );
      expect(userAll.scope).toBe('mine');
      expect(userAll.requests).toHaveLength(1);
      expect(userAll.requests[0]).toMatchObject({
        title: 'Alice Book',
        requestedBy: 'alice',
        requestedByViewer: true,
      });
    });
  });
});
