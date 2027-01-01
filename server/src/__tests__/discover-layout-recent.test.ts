import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  DiscoverLayoutResponseSchema,
  RecentRequestsResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createBookRequest } from '../db/bookRequests.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('Discover Layout & Unified Recently Requested routes', () => {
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
    readonly seerrConfigured?: boolean;
    readonly trackseerrConfigured?: boolean;
  } = {}): Promise<{
    app: FastifyInstance;
    db: Database.Database;
    alice: { id: number; cookie: string; csrf: string };
    bob: { id: number; cookie: string; csrf: string };
    admin: { id: number; cookie: string; csrf: string };
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: opts.seerrConfigured === false ? '' : 'http://192.168.1.10:5055',
      SEERR_API_KEY: opts.seerrConfigured === false ? '' : 'seerr-secret-key',
      TRACKSEERR_URL: opts.trackseerrConfigured === false ? '' : 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: opts.trackseerrConfigured === false ? '' : 'trackseerr-secret-key',
    });

    db = openDatabase(':memory:');
    const aliceUser = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bobUser = upsertUser(db, {
      plexUserId: '55502',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });
    const adminUser = upsertUser(db, {
      plexUserId: '55599',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'admin',
    });

    const aliceSession = createSession(db, { userId: aliceUser.id, ttlDays: 7 }, config.sessionSecret);
    const bobSession = createSession(db, { userId: bobUser.id, ttlDays: 7 }, config.sessionSecret);
    const adminSession = createSession(db, { userId: adminUser.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: opts.seerrFetch }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      logger: false,
    });

    return {
      app,
      db,
      alice: {
        id: aliceUser.id,
        cookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`,
        csrf: aliceSession.csrfToken,
      },
      bob: {
        id: bobUser.id,
        cookie: `${SESSION_COOKIE_NAME}=${bobSession.rawToken}`,
        csrf: bobSession.csrfToken,
      },
      admin: {
        id: adminUser.id,
        cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
        csrf: adminSession.csrfToken,
      },
    };
  }

  describe('GET/PUT /api/account/discover-layout', () => {
    it('enforces authentication and CSRF protection', async () => {
      const { app: server, alice } = await setupApp();

      const unauthGet = await server.inject({
        method: 'GET',
        url: '/api/account/discover-layout',
      });
      expect(unauthGet.statusCode).toBe(401);

      const unauthPut = await server.inject({
        method: 'PUT',
        url: '/api/account/discover-layout',
        payload: { rows: [] },
      });
      expect(unauthPut.statusCode).toBe(401);

      const noCsrfPut = await server.inject({
        method: 'PUT',
        url: '/api/account/discover-layout',
        headers: { cookie: alice.cookie },
        payload: { rows: [{ key: 'trending_media', hidden: false }] },
      });
      expect(noCsrfPut.statusCode).toBe(403);
    });

    it('persists layout preferences per user and isolates between users', async () => {
      const { app: server, alice, bob } = await setupApp();

      const initialAlice = await server.inject({
        method: 'GET',
        url: '/api/account/discover-layout',
        headers: { cookie: alice.cookie },
      });
      expect(initialAlice.statusCode).toBe(200);
      expect(DiscoverLayoutResponseSchema.parse(initialAlice.json())).toEqual({ rows: [] });

      const aliceRows = [
        { key: 'music_for_me', hidden: false },
        { key: 'trending_movies', hidden: true },
        { key: 'books_hot', hidden: false },
      ];
      const saveAlice = await server.inject({
        method: 'PUT',
        url: '/api/account/discover-layout',
        headers: {
          cookie: alice.cookie,
          [CSRF_HEADER_NAME]: alice.csrf,
        },
        payload: { rows: aliceRows },
      });
      expect(saveAlice.statusCode).toBe(200);
      expect(DiscoverLayoutResponseSchema.parse(saveAlice.json())).toEqual({ rows: aliceRows });

      const bobRows = [{ key: 'trending_tv', hidden: false }];
      const saveBob = await server.inject({
        method: 'PUT',
        url: '/api/account/discover-layout',
        headers: {
          cookie: bob.cookie,
          [CSRF_HEADER_NAME]: bob.csrf,
        },
        payload: { rows: bobRows },
      });
      expect(saveBob.statusCode).toBe(200);

      const getAlice = await server.inject({
        method: 'GET',
        url: '/api/account/discover-layout',
        headers: { cookie: alice.cookie },
      });
      expect(DiscoverLayoutResponseSchema.parse(getAlice.json())).toEqual({ rows: aliceRows });

      const getBob = await server.inject({
        method: 'GET',
        url: '/api/account/discover-layout',
        headers: { cookie: bob.cookie },
      });
      expect(DiscoverLayoutResponseSchema.parse(getBob.json())).toEqual({ rows: bobRows });
    });

    it('accepts up to 200 layout rows and rejects more', async () => {
      const { app: server, alice } = await setupApp();
      const put = (count: number) =>
        server.inject({
          method: 'PUT',
          url: '/api/account/discover-layout',
          headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
          payload: { rows: Array.from({ length: count }, (_, i) => ({ key: `row_${i}`, hidden: false })) },
        });

      const many = await put(31);
      expect(many.statusCode).toBe(200);
      expect(DiscoverLayoutResponseSchema.parse(many.json()).rows).toHaveLength(31);
      expect((await put(200)).statusCode).toBe(200);
      expect((await put(201)).statusCode).toBe(400);
    });

    it('validates discover layout payloads with Zod', async () => {
      const { app: server, alice } = await setupApp();

      const emptyKeyRes = await server.inject({
        method: 'PUT',
        url: '/api/account/discover-layout',
        headers: {
          cookie: alice.cookie,
          [CSRF_HEADER_NAME]: alice.csrf,
        },
        payload: { rows: [{ key: '   ', hidden: false }] },
      });
      expect(emptyKeyRes.statusCode).toBe(400);

      const tooLongKeyRes = await server.inject({
        method: 'PUT',
        url: '/api/account/discover-layout',
        headers: {
          cookie: alice.cookie,
          [CSRF_HEADER_NAME]: alice.csrf,
        },
        payload: { rows: [{ key: 'k'.repeat(65), hidden: false }] },
      });
      expect(tooLongKeyRes.statusCode).toBe(400);

      const tooManyRows = Array.from({ length: 201 }, (_, i) => ({
        key: `row_${i}`,
        hidden: false,
      }));
      const tooManyRes = await server.inject({
        method: 'PUT',
        url: '/api/account/discover-layout',
        headers: {
          cookie: alice.cookie,
          [CSRF_HEADER_NAME]: alice.csrf,
        },
        payload: { rows: tooManyRows },
      });
      expect(tooManyRes.statusCode).toBe(400);
    });
  });

  describe('GET /api/requests/recent', () => {
    it('requires authentication', async () => {
      const { app: server } = await setupApp();
      const res = await server.inject({ method: 'GET', url: '/api/requests/recent' });
      expect(res.statusCode).toBe(401);
    });

    function musicOnlyFetch(requests: ReadonlyArray<Record<string, unknown>>): typeof fetch {
      return vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/requests') {
          return new Response(JSON.stringify({ requests }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      });
    }

    function playlistTrack(
      id: string,
      createdAt: string,
      status: string,
      coverUrl: string | null,
      ref = 'p1',
    ): Record<string, unknown> {
      return {
        id,
        user_id: '55501',
        item_type: 'track',
        title: `Track ${id}`,
        artist: 'Artist',
        status,
        cover_url: coverUrl,
        trigger: 'playlist',
        trigger_ref: ref,
        trigger_label: 'Cottagecore Mix',
        created_at: createdAt,
      };
    }

    async function fetchRecent(trackseerrFetch: typeof fetch) {
      const { app: server, alice } = await setupApp({
        seerrConfigured: false,
        trackseerrFetch,
      });
      const res = await server.inject({
        method: 'GET',
        url: '/api/requests/recent',
        headers: { cookie: alice.cookie },
      });
      expect(res.statusCode).toBe(200);
      return RecentRequestsResponseSchema.parse(res.json());
    }

    it('collapses playlist-triggered music requests into one group item', async () => {
      const body = await fetchRecent(
        musicOnlyFetch([
          playlistTrack('t1', '2025-12-15T01:00:00.000Z', 'available', null),
          playlistTrack('t2', '2025-12-15T02:00:00.000Z', 'processing', 'https://img.example.com/t2.jpg'),
          playlistTrack('t3', '2025-12-15T03:00:00.000Z', 'processing', null),
          {
            id: 'a1',
            user_id: '55501',
            item_type: 'album',
            title: 'Discovery',
            artist: 'Daft Punk',
            status: 'pending',
            created_at: '2025-12-15T00:30:00.000Z',
          },
        ]),
      );
      const music = body.items.filter((i) => i.domain === 'music');
      expect(music).toHaveLength(2);
      const group = music.find((i) => i.group !== null);
      expect(group?.title).toBe('Cottagecore Mix');
      expect(group?.group).toMatchObject({ id: 'playlist:p1', kind: 'playlist', count: 3, availableCount: 1 });
      expect(group?.status).toBe('processing');
      expect(group?.imageUrl).toBe('https://img.example.com/t2.jpg');
      expect(group?.createdAt).toBe('2025-12-15T03:00:00.000Z');
      expect(group?.subtitle).toBe('3 tracks');
      const album = music.find((i) => i.title === 'Discovery');
      expect(album?.group).toBeNull();
    });

    it('a group with one member stays a single item', async () => {
      const body = await fetchRecent(
        musicOnlyFetch([playlistTrack('t1', '2025-12-15T01:00:00.000Z', 'pending', null)]),
      );
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.title).toBe('Track t1');
      expect(body.items[0]?.group).toBeNull();
    });

    it('30 grouped tracks plus 5 other requests all fit', async () => {
      const tracks = Array.from({ length: 30 }, (_, i) =>
        playlistTrack(
          `g${i}`,
          `2025-12-15T01:${String(i).padStart(2, '0')}:00.000Z`,
          'pending',
          null,
        ),
      );
      const others = Array.from({ length: 5 }, (_, i) => ({
        id: `o${i}`,
        user_id: '55501',
        item_type: 'album',
        title: `Other ${i}`,
        artist: 'Artist',
        status: 'pending',
        created_at: `2025-12-14T0${i}:00:00.000Z`,
      }));
      const body = await fetchRecent(musicOnlyFetch([...tracks, ...others]));
      expect(body.items).toHaveLength(6);
      expect(body.items.filter((i) => i.group !== null)).toHaveLength(1);
      expect(body.items.filter((i) => i.title.startsWith('Other '))).toHaveLength(5);
    });

    it('scopes requests strictly to the current non-admin user across all 3 services', async () => {
      const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/v1/user') {
          return new Response(
            JSON.stringify({
              results: [{ id: 101, plexId: '55501', plexUsername: 'alice', email: 'alice@example.com' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          url.pathname === '/api/v1/request' &&
          url.searchParams.get('requestedBy') === '101'
        ) {
          return new Response(
            JSON.stringify({
              pageInfo: { results: 1 },
              results: [
                {
                  id: 11,
                  status: 2,
                  is4k: false,
                  createdAt: '2025-12-15T01:00:00.000Z',
                  requestedBy: { displayName: 'alice', plexId: '55501' },
                  media: {
                    mediaType: 'movie',
                    tmdbId: 603,
                    title: 'The Matrix',
                    posterPath: '/matrix.jpg',
                    releaseDate: '1999-03-31',
                    status: 5,
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ error: 'unexpected path' }), { status: 404 });
      });

      const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/requests') {
          return new Response(
            JSON.stringify({
              requests: [
                {
                  id: 'm1',
                  user_id: '55501',
                  item_type: 'album',
                  title: 'Discovery',
                  artist: 'Daft Punk',
                  status: 'downloading',
                  created_at: '2025-12-15T02:00:00.000Z',
                },
                {
                  id: 'm2',
                  user_id: '55502',
                  item_type: 'album',
                  title: 'Other User Album',
                  artist: 'Other Artist',
                  status: 'pending',
                  created_at: '2025-12-15T02:30:00.000Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const { app: server, db: database, alice } = await setupApp({
        seerrFetch,
        trackseerrFetch,
      });

      const aliceRecord = upsertUser(database, {
        plexUserId: '55501',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
        role: 'user',
      });
      const bobRecord = upsertUser(database, {
        plexUserId: '55502',
        username: 'bob',
        email: 'bob@example.com',
        thumb: null,
        role: 'user',
      });

      createBookRequest(database, aliceRecord, {
        kind: 'ebook',
        externalId: 'OL123',
        title: 'Dune',
        authors: ['Frank Herbert'],
        publishYear: 1965,
        isbn: null,
        coverUrl: null,
        provider: null,
        seriesName: null,
        seriesPosition: null,
        sourceUrl: null,
        note: '',
      });
      createBookRequest(database, bobRecord, {
        kind: 'audiobook',
        externalId: 'OL999',
        title: 'Bob Secret Book',
        authors: ['Secret Author'],
        publishYear: 2020,
        isbn: null,
        coverUrl: null,
        provider: null,
        seriesName: null,
        seriesPosition: null,
        sourceUrl: null,
        note: '',
      });

      const res = await server.inject({
        method: 'GET',
        url: '/api/requests/recent',
        headers: { cookie: alice.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = RecentRequestsResponseSchema.parse(res.json());

      // Bob's music request and Bob's book request must NOT be present
      expect(body.items.map((i) => i.title)).toEqual(['Dune', 'Discovery', 'The Matrix']);
      expect(body.items.every((i) => i.requestedBy === 'alice')).toBe(true);
      expect(body.items[0]?.domain).toBe('books');
      expect(body.items[1]?.domain).toBe('music');
      expect(body.items[1]?.status).toBe('downloading');
      expect(body.items[2]?.domain).toBe('media');
      expect(body.items[2]?.status).toBe('available');
    });

    it('returns all users requests with requestedBy populated for admins', async () => {
      const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/v1/request') {
          expect(url.searchParams.get('take')).toBe('20');
          expect(url.searchParams.get('sort')).toBe('added');
          return new Response(
            JSON.stringify({
              pageInfo: { results: 2 },
              results: [
                {
                  id: 21,
                  status: 1,
                  is4k: false,
                  createdAt: '2025-12-15T01:00:00.000Z',
                  requestedBy: { displayName: 'bob', plexId: '55502' },
                  media: {
                    mediaType: 'tv',
                    tmdbId: 1399,
                    name: 'Game of Thrones',
                    posterPath: '/got.jpg',
                    firstAirDate: '2011-04-17',
                    status: 3,
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/requests') {
          return new Response(
            JSON.stringify({
              requests: [
                {
                  id: 'm10',
                  user_id: '55501',
                  item_type: 'album',
                  title: 'Random Access Memories',
                  artist: 'Daft Punk',
                  status: 'available',
                  created_at: '2025-12-15T02:00:00.000Z',
                },
                {
                  id: 'm11',
                  user_id: '55502',
                  item_type: 'artist',
                  title: 'Boards of Canada',
                  artist: 'Boards of Canada',
                  status: 'pending',
                  created_at: '2025-12-15T03:00:00.000Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const { app: server, db: database, admin } = await setupApp({
        seerrFetch,
        trackseerrFetch,
      });

      const bobRecord = upsertUser(database, {
        plexUserId: '55502',
        username: 'bob',
        email: 'bob@example.com',
        thumb: null,
        role: 'user',
      });
      createBookRequest(database, bobRecord, {
        kind: 'ebook',
        externalId: 'OL500',
        title: 'Neuromancer',
        authors: ['William Gibson'],
        publishYear: 1984,
        isbn: null,
        coverUrl: null,
        provider: null,
        seriesName: null,
        seriesPosition: null,
        sourceUrl: null,
        note: '',
      });

      const res = await server.inject({
        method: 'GET',
        url: '/api/requests/recent',
        headers: { cookie: admin.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = RecentRequestsResponseSchema.parse(res.json());

      expect(body.items.map((i) => ({ title: i.title, by: i.requestedBy }))).toEqual([
        { title: 'Neuromancer', by: 'bob' },
        { title: 'Boards of Canada', by: 'bob' },
        { title: 'Random Access Memories', by: 'alice' },
        { title: 'Game of Thrones', by: 'bob' },
      ]);
    });

    describe('filters, book details and playlist art', () => {
      function routedFetch(
        requests: ReadonlyArray<Record<string, unknown>>,
        playlists: 'ok' | 'fail',
      ): ReturnType<typeof vi.fn<typeof fetch>> {
        return vi.fn<typeof fetch>().mockImplementation(async (input) => {
          const url = new URL(String(input));
          if (url.pathname === '/api/requests') {
            return new Response(JSON.stringify({ requests }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (url.pathname === '/api/playlists') {
            if (playlists === 'fail') {
              return new Response('boom', { status: 500 });
            }
            return new Response(
              JSON.stringify([
                { id: 'p1', name: 'Cottagecore Mix', poster_url: 'https://img.example.com/pl.jpg' },
              ]),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response('{}', { status: 404 });
        });
      }

      const groupRequests = [
        { id: 't1', user_id: '55501', item_type: 'track', title: 'T1', artist: 'A', status: 'pending',
          cover_url: 'https://img.example.com/t1.jpg', trigger: 'playlist', trigger_ref: 'p1',
          trigger_label: 'Cottagecore Mix', created_at: '2025-12-15T01:00:00.000Z' },
        { id: 't2', user_id: '55501', item_type: 'track', title: 'T2', artist: 'A', status: 'pending',
          cover_url: null, trigger: 'playlist', trigger_ref: 'p1',
          trigger_label: 'Cottagecore Mix', created_at: '2025-12-15T02:00:00.000Z' },
      ];

      it('uses the playlist poster as group art', async () => {
        const { app: server, alice } = await setupApp({
          seerrConfigured: false,
          trackseerrFetch: routedFetch(groupRequests, 'ok'),
        });
        const res = await server.inject({
          method: 'GET',
          url: '/api/requests/recent',
          headers: { cookie: alice.cookie },
        });
        const body = RecentRequestsResponseSchema.parse(res.json());
        expect(body.items[0]?.imageUrl).toBe('https://img.example.com/pl.jpg');
      });

      it('falls back to member covers when the playlist lookup fails', async () => {
        const { app: server, alice } = await setupApp({
          seerrConfigured: false,
          trackseerrFetch: routedFetch(groupRequests, 'fail'),
        });
        const res = await server.inject({
          method: 'GET',
          url: '/api/requests/recent',
          headers: { cookie: alice.cookie },
        });
        expect(res.statusCode).toBe(200);
        const body = RecentRequestsResponseSchema.parse(res.json());
        expect(body.items[0]?.group?.kind).toBe('playlist');
        expect(body.items[0]?.imageUrl).toBe('https://img.example.com/t1.jpg');
      });

      it('domain filter skips other providers; mediaType filters items; invalid is 400', async () => {
        const seerrFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 500 }));
        const tsFetch = routedFetch(groupRequests, 'ok');
        const { app: server, db: database, alice } = await setupApp({
          seerrFetch,
          trackseerrFetch: tsFetch,
        });
        const aliceRecord = upsertUser(database, {
          plexUserId: '55501',
          username: 'alice',
          email: 'alice@example.com',
          thumb: null,
          role: 'user',
        });
        createBookRequest(database, aliceRecord, {
          kind: 'audiobook',
          externalId: 'OL1',
          title: 'Dune',
          authors: ['Frank Herbert'],
          publishYear: 1965,
          isbn: '9780441013593',
          coverUrl: null,
          provider: null,
          seriesName: null,
          seriesPosition: null,
          sourceUrl: null,
          note: '',
        });

        const books = await server.inject({
          method: 'GET',
          url: '/api/requests/recent?domain=books',
          headers: { cookie: alice.cookie },
        });
        expect(books.statusCode).toBe(200);
        const booksBody = RecentRequestsResponseSchema.parse(books.json());
        expect(booksBody.items).toHaveLength(1);
        expect(booksBody.items[0]?.book).toEqual({
          requestId: expect.any(Number),
          kind: 'audiobook',
          authors: ['Frank Herbert'],
          publishYear: 1965,
          isbn: '9780441013593',
        });
        expect(seerrFetch).not.toHaveBeenCalled();
        expect(tsFetch).not.toHaveBeenCalled();

        const music = await server.inject({
          method: 'GET',
          url: '/api/requests/recent?mediaType=track',
          headers: { cookie: alice.cookie },
        });
        const musicBody = RecentRequestsResponseSchema.parse(music.json());
        expect(musicBody.items.every((i) => i.mediaType === 'track')).toBe(true);
        expect(musicBody.items.some((i) => i.domain === 'books')).toBe(false);
        expect(musicBody.items[0]?.book).toBeNull();

        const bad = await server.inject({
          method: 'GET',
          url: '/api/requests/recent?domain=bogus',
          headers: { cookie: alice.cookie },
        });
        expect(bad.statusCode).toBe(400);
      });
    });

    it('degrades gracefully when external backends are unconfigured or fail', async () => {
      const failingFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('network down'));

      const { app: server, db: database, alice } = await setupApp({
        seerrFetch: failingFetch,
        trackseerrConfigured: false,
      });

      const aliceRecord = upsertUser(database, {
        plexUserId: '55501',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
        role: 'user',
      });
      createBookRequest(database, aliceRecord, {
        kind: 'ebook',
        externalId: 'OL777',
        title: 'Snow Crash',
        authors: ['Neal Stephenson'],
        publishYear: 1992,
        isbn: null,
        coverUrl: null,
        provider: null,
        seriesName: null,
        seriesPosition: null,
        sourceUrl: null,
        note: '',
      });

      const res = await server.inject({
        method: 'GET',
        url: '/api/requests/recent',
        headers: { cookie: alice.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = RecentRequestsResponseSchema.parse(res.json());
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.title).toBe('Snow Crash');
      expect(body.items[0]?.domain).toBe('books');
    });

    it('surfaces partially_available for a partially available Seerr request', async () => {
      const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/api/v1/user') {
          return new Response(
            JSON.stringify({
              results: [{ id: 101, plexId: '55501', plexUsername: 'alice', email: 'alice@example.com' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.pathname === '/api/v1/request') {
          return new Response(
            JSON.stringify({
              pageInfo: { results: 1 },
              results: [
                {
                  id: 12,
                  status: 2,
                  is4k: false,
                  createdAt: '2025-12-15T01:00:00.000Z',
                  requestedBy: { displayName: 'alice', plexId: '55501' },
                  media: {
                    mediaType: 'tv',
                    tmdbId: 1399,
                    title: 'Partial Show',
                    posterPath: '/p.jpg',
                    releaseDate: '2011-04-17',
                    status: 4,
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const { app: server, alice } = await setupApp({ seerrFetch, trackseerrConfigured: false });
      const res = await server.inject({
        method: 'GET',
        url: '/api/requests/recent',
        headers: { cookie: alice.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = RecentRequestsResponseSchema.parse(res.json());
      expect(body.items.map((i) => [i.title, i.status])).toEqual([['Partial Show', 'partially_available']]);
    });
  });
});
