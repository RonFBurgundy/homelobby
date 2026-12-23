import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  MusicLayoutResponseSchema,
  MusicPlaylistSchema,
  MusicUnifiedSearchResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  MIN_TRACKSEERR_SECRET_LENGTH,
  signTrackseerrAssertion,
} from '../services/trackseerrGatewayAuth.js';

const TEST_SECRET = '0123456789abcdef0123456789abcdef';

describe('TrackSeerr Gateway Assertions, unified search, layout, and playlist CRUD', () => {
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
    readonly trackseerrFetch?: typeof fetch;
    readonly useGatewaySecret?: boolean;
    readonly includeApiKey?: boolean;
  }): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: opts.includeApiKey ? 'legacy-api-key' : '',
      TRACKSEERR_INTERNAL_SECRET: opts.useGatewaySecret === false ? '' : TEST_SECRET,
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55501',
      username: "alice! (test)*'",
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      logger: false,
    });

    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('signTrackseerrAssertion produces exact HMAC-SHA256 hex and enforces secret/input constraints', () => {
    expect(MIN_TRACKSEERR_SECRET_LENGTH).toBe(32);

    const body = JSON.stringify({ url_or_id: 'spotify:playlist:123' });
    const headers = signTrackseerrAssertion({
      secret: TEST_SECRET,
      method: 'post',
      target: '/api/playlists?foo=bar',
      userId: '55501',
      userName: "alice! (test)*'",
      body,
      timestamp: 1700000000,
      nonce: 'fixed-nonce',
      sessionIssuedAt: 1699999000,
    });

    const expectedWireName = 'alice%21%20%28test%29%2A%27';
    const expectedBodySha = createHash('sha256').update(body).digest('hex');
    const expectedCanonical = [
      'POST',
      '/api/playlists?foo=bar',
      '55501',
      expectedWireName,
      '1700000000',
      'fixed-nonce',
      expectedBodySha,
      '1699999000',
    ].join('\n');
    const expectedSig = createHmac('sha256', TEST_SECRET)
      .update(expectedCanonical)
      .digest('hex');

    expect(headers).toEqual({
      'X-TS-User-Id': '55501',
      'X-TS-User-Name': expectedWireName,
      'X-TS-Timestamp': '1700000000',
      'X-TS-Nonce': 'fixed-nonce',
      'X-TS-Signature': expectedSig,
      'X-TS-Session-Issued-At': '1699999000',
    });

    expect(() =>
      signTrackseerrAssertion({
        secret: 'too-short-secret',
        method: 'GET',
        target: '/api/playlists',
        userId: '55501',
      }),
    ).toThrow(/32/);

    expect(() =>
      signTrackseerrAssertion({
        secret: TEST_SECRET,
        method: 'GET',
        target: '/api/playlists\nX-Injected: 1',
        userId: '55501',
      }),
    ).toThrow(/target/i);

    expect(() =>
      signTrackseerrAssertion({
        secret: TEST_SECRET,
        method: 'GET',
        target: '/api/playlists',
        userId: '55501\r\nadmin',
      }),
    ).toThrow(/userId/i);
  });

  it('uses X-TS-Signature and omits X-Api-Key when TRACKSEERR_INTERNAL_SECRET is configured', async () => {
    const capturedHeaders: Record<string, string>[] = [];
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      const hdrs = (init?.headers ?? {}) as Record<string, string>;
      capturedHeaders.push(hdrs);
      return new Response(
        JSON.stringify({
          rows: [{ key: 'recent', title: 'Recently Played', hidden: false }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const { app: server, cookieHeader } = await setupApp({
      trackseerrFetch,
      useGatewaySecret: true,
      includeApiKey: true,
    });

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/for-me/layout',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    expect(capturedHeaders).toHaveLength(1);
    const sent = capturedHeaders[0] ?? {};
    expect(sent['X-Api-Key']).toBeUndefined();
    expect(sent['X-Api-User']).toBeUndefined();
    expect(sent['X-TS-User-Id']).toBe('55501');
    expect(sent['X-TS-Signature']).toMatch(/^[a-f0-9]{64}$/);
    expect(sent['X-TS-Nonce']).toBeTruthy();
    expect(sent['X-TS-Timestamp']).toBeTruthy();
    expect(sent['X-TS-Session-Issued-At']).toBeTruthy();
  });

  it('GET /api/requests/music/search returns grouped artists, albums, and tracks', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const type = url.searchParams.get('type');
      if (url.pathname === '/api/discovery/search' && type === 'artist') {
        return new Response(
          JSON.stringify({
            items: [{ id: 'art-1', item_type: 'artist', title: 'Daft Punk' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/discovery/search' && type === 'album') {
        return new Response(
          JSON.stringify({
            items: [{ id: 'alb-1', item_type: 'album', title: 'Discovery', artist: 'Daft Punk' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/discovery/search' && type === 'track') {
        return new Response('Upstream error', { status: 500 });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });

    const unauth = await server.inject({
      method: 'GET',
      url: '/api/requests/music/search?q=daft',
    });
    expect(unauth.statusCode).toBe(401);

    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/search?q=daft',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const parsed = MusicUnifiedSearchResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.query).toBe('daft');
    expect(parsed.artists).toHaveLength(1);
    expect(parsed.albums).toHaveLength(1);
    expect(parsed.tracks).toEqual([]);
  });

  it('GET/PUT /api/requests/music/for-me/layout and POST /api/requests/music/for-me/refresh enforce auth + CSRF', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname === '/api/discovery/for-me/layout' && init?.method === 'GET') {
        return new Response(
          JSON.stringify({
            rows: [{ key: 'recent', title: 'Recently Played', hidden: false }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/discovery/for-me/layout' && init?.method === 'PUT') {
        return new Response(
          JSON.stringify({
            rows: [{ key: 'recent', title: 'Recently Played', hidden: true }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/discovery/for-me/refresh' && init?.method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ trackseerrFetch });

    const getRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/for-me/layout',
      headers: { cookie: cookieHeader },
    });
    expect(getRes.statusCode).toBe(200);
    expect(MusicLayoutResponseSchema.parse(getRes.json()).rows[0]?.hidden).toBe(false);

    const noCsrfPut = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/for-me/layout',
      headers: { cookie: cookieHeader },
      payload: { rows: [{ key: 'recent', hidden: true }] },
    });
    expect(noCsrfPut.statusCode).toBe(403);

    const badPut = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/for-me/layout',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { rows: [] },
    });
    expect(badPut.statusCode).toBe(400);

    const okPut = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/for-me/layout',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { rows: [{ key: 'recent', hidden: true }] },
    });
    expect(okPut.statusCode).toBe(200);
    expect(MusicLayoutResponseSchema.parse(okPut.json()).rows[0]?.hidden).toBe(true);

    const noCsrfRefresh = await server.inject({
      method: 'POST',
      url: '/api/requests/music/for-me/refresh',
      headers: { cookie: cookieHeader },
    });
    expect(noCsrfRefresh.statusCode).toBe(403);

    const okRefresh = await server.inject({
      method: 'POST',
      url: '/api/requests/music/for-me/refresh',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(okRefresh.statusCode).toBe(200);
    expect(okRefresh.json()).toEqual({ ok: true });
  });

  it('POST/PUT/DELETE /api/requests/music/playlists* enforce auth + CSRF and validate payloads', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname === '/api/playlists' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          url_or_id?: string;
          service?: string;
        };
        expect(body.url_or_id).toBe('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M');
        expect(body.service).toBe('spotify');
        return new Response(
          JSON.stringify({
            id: 'pl-99',
            name: "Today's Top Hits",
            service: 'spotify',
            description: 'Curated hits',
            poster_url: '/api/library/99/cover',
            enabled: true,
            track_count: 50,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/playlists/pl-99/enabled' && init?.method === 'PUT') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname === '/api/playlists/pl-99' && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response('{}', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ trackseerrFetch });

    const noCsrfCreate = await server.inject({
      method: 'POST',
      url: '/api/requests/music/playlists',
      headers: { cookie: cookieHeader },
      payload: { urlOrId: 'spotify:playlist:1' },
    });
    expect(noCsrfCreate.statusCode).toBe(403);

    const createRes = await server.inject({
      method: 'POST',
      url: '/api/requests/music/playlists',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        urlOrId: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        service: 'spotify',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json() as { playlist: unknown };
    const playlist = MusicPlaylistSchema.parse(createdBody.playlist);
    expect(playlist.id).toBe('pl-99');
    expect(playlist.posterUrl).toBe(
      `/api/requests/music/cover?path=${encodeURIComponent('/api/library/99/cover')}`,
    );

    const toggleRes = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/playlists/pl-99/enabled',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { enabled: false },
    });
    expect(toggleRes.statusCode).toBe(200);
    expect(toggleRes.json()).toEqual({ ok: true, enabled: false });

    const badDeleteRes = await server.inject({
      method: 'DELETE',
      url: '/api/requests/music/playlists/bad!id',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(badDeleteRes.statusCode).toBe(400);

    const deleteRes = await server.inject({
      method: 'DELETE',
      url: '/api/requests/music/playlists/pl-99',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json()).toEqual({ ok: true });
  });

  describe('admin account API key fallback', () => {
    const ADMIN_DETAIL = 'Admin accounts sign in on TrackSeerr Core, not the Requests site';
    const mkUser = (id: number, plexUserId: string, name: string) => ({
      id,
      plexUserId,
      authProvider: 'plex',
      subject: null,
      username: name,
      email: null,
      thumb: null,
      role: 'user' as const,
    });
    const userA = mkUser(1, '1001', 'adminA');
    const userB = mkUser(2, '1002', 'plainB');
    const json = (status: number, body: unknown): Response =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    interface Seen {
      readonly mode: 'signed' | 'key';
      readonly user: string;
      readonly target: string;
      readonly method: string;
      readonly body: string | undefined;
    }

    function makeClient(opts: { apiKey: boolean; detail?: string }) {
      const seen: Seen[] = [];
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        const h = new Headers(init?.headers);
        const signed = h.has('X-TS-Signature');
        const user = signed ? (h.get('X-TS-User-Id') ?? '') : (h.get('X-Api-User') ?? '');
        seen.push({
          mode: signed ? 'signed' : 'key',
          user,
          target: url.pathname + url.search,
          method: init?.method ?? 'GET',
          body: typeof init?.body === 'string' ? init.body : undefined,
        });
        if (signed && user === userA.plexUserId) {
          return json(401, { detail: opts.detail ?? ADMIN_DETAIL });
        }
        return json(200, { rows: [{ key: 'recent', title: 'Recent', hidden: false }] });
      });
      const config = loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        TRACKSEERR_URL: 'http://192.168.1.10:5251',
        TRACKSEERR_API_KEY: opts.apiKey ? 'legacy-api-key' : '',
        TRACKSEERR_INTERNAL_SECRET: TEST_SECRET,
      });
      return { seen, client: createTrackseerrClient({ config, fetchImpl }) };
    }

    it('retries once with API key for admin users and remembers key mode', async () => {
      const { seen, client } = makeClient({ apiKey: true });
      const first = await client.getLayout(userA);
      expect(first.rows).toHaveLength(1);
      expect(seen.map((s) => s.mode)).toEqual(['signed', 'key']);
      expect(seen[1]?.user).toBe('1001');

      await client.getLayout(userA);
      expect(seen.map((s) => s.mode)).toEqual(['signed', 'key', 'key']);
    });

    it('cover fetch as first call for an admin user succeeds via one key-mode retry', async () => {
      const seen: string[] = [];
      const config = loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        TRACKSEERR_URL: 'http://192.168.1.10:5251',
        TRACKSEERR_API_KEY: 'legacy-api-key',
        TRACKSEERR_INTERNAL_SECRET: TEST_SECRET,
      });
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
        const h = new Headers(init?.headers);
        if (h.has('X-TS-Signature')) {
          seen.push('signed');
          return json(401, { detail: ADMIN_DETAIL });
        }
        seen.push(h.get('X-Api-User') === '1001' ? 'key' : 'bad');
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      });
      const client = createTrackseerrClient({ config, fetchImpl });
      const cover = await client.fetchCover(userA, '/api/library/cover/abc');
      expect(cover).not.toBeNull();
      expect(seen).toEqual(['signed', 'key']);
    });

    it('keeps non-admin users on signed requests only', async () => {
      const { seen, client } = makeClient({ apiKey: true });
      await client.getLayout(userB);
      expect(seen.map((s) => s.mode)).toEqual(['signed']);
    });

    it('does not retry on a different 401 detail', async () => {
      const { seen, client } = makeClient({ apiKey: true, detail: 'Invalid signature' });
      await expect(client.getLayout(userA)).rejects.toThrow();
      expect(seen.map((s) => s.mode)).toEqual(['signed']);
    });

    it('does not retry when no API key is configured', async () => {
      const { seen, client } = makeClient({ apiKey: false });
      await expect(client.getLayout(userA)).rejects.toThrow();
      expect(seen.map((s) => s.mode)).toEqual(['signed']);
    });

    it('retry carries identical method, path, query and body', async () => {
      const { seen, client } = makeClient({ apiKey: true });
      await client.updateLayout(userA, { rows: [{ key: 'recent', hidden: true }] } as never);
      expect(seen).toHaveLength(2);
      const [a, b] = seen;
      expect(b?.method).toBe('PUT');
      expect(b?.method).toBe(a?.method);
      expect(b?.target).toBe(a?.target);
      expect(b?.body).toBe(a?.body);
      expect(b?.body).toContain('recent');
    });
  });

  describe('discover and discoverForMe TTL cache', () => {
    const mkUser = (id: number, plexUserId: string, name: string) => ({
      id,
      plexUserId,
      authProvider: 'plex',
      subject: null,
      username: name,
      email: null,
      thumb: null,
      role: 'user' as const,
    });
    const user1 = mkUser(1, '2001', 'user1');
    const user2 = mkUser(2, '2002', 'user2');

    const json = (body: unknown): Response =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    function makeDiscoverClient() {
      const calls: string[] = [];
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        const h = new Headers(init?.headers);
        const uid = h.get('X-TS-User-Id') ?? '';
        calls.push(`${uid}:${url.pathname}${url.search}`);

        if (url.pathname === '/api/discovery/for-me') {
          return json({
            rows: [
              {
                key: 'picks',
                title: `Picks for ${uid}`,
                kind: 'albums',
                items: [{ id: `a-${uid}`, item_type: 'album', title: `Album ${uid}` }],
              },
            ],
            setup: null,
          });
        }

        return json({
          items: [
            {
              id: `item-${uid}-${url.pathname}-${url.searchParams.get('q') ?? ''}`,
              item_type: url.searchParams.get('type') ?? 'album',
              title: `Result ${calls.length}`,
            },
          ],
        });
      });

      const config = loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        TRACKSEERR_URL: 'http://192.168.1.10:5251',
        TRACKSEERR_API_KEY: '',
        TRACKSEERR_INTERNAL_SECRET: TEST_SECRET,
      });

      return { calls, client: createTrackseerrClient({ config, fetchImpl }) };
    }

    it('caches discover per user, feed, and query within TTL and expires after 30s', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      try {
        const { calls, client } = makeDiscoverClient();

        const first = await client.discover(user1, { feed: 'trending' });
        const second = await client.discover(user1, { feed: 'trending' });
        expect(second).toEqual(first);
        expect(calls).toHaveLength(1);

        // Distinct user gets its own cache entry
        const otherUser = await client.discover(user2, { feed: 'trending' });
        expect(otherUser).not.toEqual(first);
        expect(calls).toHaveLength(2);

        // Distinct feed gets its own cache entry
        await client.discover(user1, { feed: 'new_releases' });
        expect(calls).toHaveLength(3);

        // Distinct query/type gets its own cache entry, then hits cache on repeat
        const search1 = await client.discover(user1, { feed: 'trending', query: 'daft', type: 'artist' });
        const search2 = await client.discover(user1, { feed: 'trending', query: 'daft', type: 'artist' });
        expect(search2).toEqual(search1);
        expect(calls).toHaveLength(4);

        // Expires after 30s TTL
        vi.advanceTimersByTime(30_001);
        await client.discover(user1, { feed: 'trending' });
        expect(calls).toHaveLength(5);
      } finally {
        vi.useRealTimers();
      }
    });

    it('caches discoverForMe per user within TTL and expires after 30s', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      try {
        const { calls, client } = makeDiscoverClient();

        const first = await client.discoverForMe(user1);
        const second = await client.discoverForMe(user1);
        expect(second).toEqual(first);
        expect(calls).toHaveLength(1);

        // Distinct user gets its own cache entry
        const otherUser = await client.discoverForMe(user2);
        expect(otherUser.rows[0]?.title).toBe('Picks for 2002');
        expect(calls).toHaveLength(2);

        // Expires after 30s TTL
        vi.advanceTimersByTime(30_001);
        await client.discoverForMe(user1);
        expect(calls).toHaveLength(3);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
