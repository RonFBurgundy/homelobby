import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { MusicForMeResponseSchema, MusicForMeRowPageSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createTrackseerrClient } from '../providers/index.js';

const RAW_ITEM = {
  id: 'alb-1',
  item_type: 'album',
  title: 'Random Access Memories',
  artist: 'Daft Punk',
  cover_url: '/api/library/42/cover',
  artist_discovery_id: 'art-1',
  album_discovery_id: 'alb-1',
};

describe('GET /api/requests/music/for-me/rows/:key', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) await app.close();
    if (db) db.close();
    app = undefined;
    db = undefined;
  });

  async function setup(trackseerrFetch: typeof fetch): Promise<{ server: FastifyInstance; cookie: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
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
      trackseerr: createTrackseerrClient({ config, fetchImpl: trackseerrFetch }),
      logger: false,
    });
    return { server: app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  it('requests the upstream row page with offset/limit and maps items like the for-me feed', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname === '/api/discovery/for-me/rows/recent') {
        return jsonResponse({
          key: 'recent',
          title: 'Recently Played',
          kind: 'albums',
          offset: 20,
          items: [RAW_ITEM],
        });
      }
      if (url.pathname === '/api/discovery/for-me') {
        return jsonResponse({
          rows: [{ key: 'recent', title: 'Recently Played', kind: 'albums', items: [RAW_ITEM] }],
        });
      }
      return new Response('{}', { status: 404 });
    });
    const { server, cookie } = await setup(fetchMock);

    const pageRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/for-me/rows/recent?offset=20&limit=5',
      headers: { cookie },
    });
    expect(pageRes.statusCode).toBe(200);
    const page = MusicForMeRowPageSchema.parse(pageRes.json());
    expect(page.offset).toBe(20);
    expect(page.hasMore).toBe(false);
    expect(page.items).toHaveLength(1);

    const upstream = fetchMock.mock.calls
      .map(([input]) => new URL(typeof input === 'string' ? input : input.toString()))
      .find((u) => u.pathname === '/api/discovery/for-me/rows/recent');
    expect(upstream?.searchParams.get('offset')).toBe('20');
    expect(upstream?.searchParams.get('limit')).toBe('5');

    const feedRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/for-me',
      headers: { cookie },
    });
    const feed = MusicForMeResponseSchema.parse(feedRes.json());
    expect(page.items[0]).toEqual(feed.rows[0]?.items[0]);
    expect(page.items[0]?.coverUrl).toBe(
      `/api/requests/music/cover?path=${encodeURIComponent('/api/library/42/cover')}`,
    );
  });

  it('sets hasMore when the upstream page is full', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse({
        key: 'recent',
        title: 'Recently Played',
        kind: 'albums',
        items: [RAW_ITEM, { ...RAW_ITEM, id: 'alb-2', album_discovery_id: 'alb-2' }],
      }),
    );
    const { server, cookie } = await setup(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/for-me/rows/recent?limit=2',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const page = MusicForMeRowPageSchema.parse(res.json());
    expect(page.hasMore).toBe(true);
    expect(page.offset).toBe(0);
  });

  it('rejects a malformed key and out-of-range paging params with 400', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({}));
    const { server, cookie } = await setup(fetchMock);
    for (const url of [
      '/api/requests/music/for-me/rows/bad%20key',
      '/api/requests/music/for-me/rows/ok?limit=51',
      '/api/requests/music/for-me/rows/ok?limit=0',
      '/api/requests/music/for-me/rows/ok?offset=-1',
    ]) {
      const res = await server.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({}));
    const { server } = await setup(fetchMock);
    const res = await server.inject({ method: 'GET', url: '/api/requests/music/for-me/rows/recent' });
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
