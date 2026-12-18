import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { TrackseerrListensResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function upstreamListens(n: number): unknown[] {
  return Array.from({ length: n }, (_, i) => ({
    id: 100 + i,
    artist: 'Daft Punk',
    title: `Track ${i}`,
    album: i === 0 ? null : 'Discovery',
    played_at: '2026-12-17T11:55:00Z',
    source: 'plex',
    lastfm_status: 'sent',
    listenbrainz_status: 'pending',
  }));
}

describe('TrackSeerr listening history proxy', () => {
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

  async function setupApp(trackseerrFetch: typeof fetch): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: '',
      SEERR_API_KEY: '',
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
      seerr: createSeerrClient({ config }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: trackseerrFetch }),
      logger: false,
    });
    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  function unknownUserFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(JSON.stringify({ detail: 'Unknown user in X-Api-User' }), {
          status: 401,
          headers: JSON_HEADERS,
        }),
    );
  }

  function okFetch(n: number): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi.fn<typeof fetch>().mockImplementation(
      async () => new Response(JSON.stringify(upstreamListens(n)), { status: 200, headers: JSON_HEADERS }),
    );
  }

  it('maps snake_case rows to camelCase with stringified ids', async () => {
    const fetchMock = okFetch(2);
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/music/listens',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const parsed = TrackseerrListensResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.hasMore).toBe(false);
    expect(parsed.items[0]).toEqual({
      id: '100',
      artist: 'Daft Punk',
      title: 'Track 0',
      album: null,
      playedAt: '2026-12-17T11:55:00Z',
      source: 'plex',
      lastfmStatus: 'sent',
      listenbrainzStatus: 'pending',
    });
    expect(parsed.items[1]?.album).toBe('Discovery');
  });

  it('limit=20 asks upstream for 21 and reports hasMore, returning 20 items', async () => {
    const fetchMock = okFetch(21);
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/music/listens?limit=20&offset=40',
      headers: { cookie: cookieHeader },
    });
    const parsed = TrackseerrListensResponseSchema.parse(res.json());
    expect(parsed.items).toHaveLength(20);
    expect(parsed.hasMore).toBe(true);
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/api/scrobbles/listens');
    expect(url.searchParams.get('limit')).toBe('21');
    expect(url.searchParams.get('offset')).toBe('40');
  });

  it('never sends user_id upstream even when the client passes one', async () => {
    const fetchMock = okFetch(1);
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    await server.inject({
      method: 'GET',
      url: '/api/account/music/listens?user_id=999',
      headers: { cookie: cookieHeader },
    });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.has('user_id')).toBe(false);
    expect(url.search).not.toContain('user_id');
  });

  it('requires authentication', async () => {
    const fetchMock = okFetch(1);
    const { app: server } = await setupApp(fetchMock);
    const res = await server.inject({ method: 'GET', url: '/api/account/music/listens' });
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to defaults for bad params', async () => {
    const fetchMock = okFetch(1);
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    await server.inject({
      method: 'GET',
      url: '/api/account/music/listens?limit=abc&offset=-5',
      headers: { cookie: cookieHeader },
    });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.get('limit')).toBe('21');
    expect(url.searchParams.get('offset')).toBe('0');
  });

  it('returns an empty configured result for a user unknown to TrackSeerr', async () => {
    const { app: server, cookieHeader } = await setupApp(unknownUserFetch());
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/music/listens',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ configured: true, items: [], hasMore: false });
  });
});
