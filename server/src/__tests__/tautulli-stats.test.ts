import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { UserStatsResponseSchema, type AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createTautulliClient } from '../providers/index.js';

const SECRET_API_KEY = 'super-secret-tautulli-api-key-999';

function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 1,
    plexUserId: 'plex-user-42',
    authProvider: 'plex',
    subject: null,
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
    ...overrides,
  };
}

function makeTautulliFetchMock() {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const cmd = url.searchParams.get('cmd');

    if (cmd === 'get_user_watch_time_stats') {
      return new Response(
        JSON.stringify({
          response: {
            result: 'success',
            data: [
              { query_days: '1', total_plays: '2', total_time: '3600' },
              { query_days: 7, total_plays: 10, total_time: 18000 },
              { query_days: 30, total_plays: 35, total_time: 72000 },
              { query_days: 0, total_plays: 120, total_time: 360000 },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (cmd === 'get_user_player_stats') {
      return new Response(
        JSON.stringify({
          response: {
            result: 'success',
            data: [
              { player_name: 'Shield TV', platform_name: 'Android', total_plays: '45' },
              { player_name: 'Web Chrome', platform: 'Chrome', total_plays: 12 },
              { player_name: 'iPhone 15', platform_name: 'iOS', total_plays: 60 },
              { player_name: 'Apple TV', platform_name: 'tvOS', total_plays: 30 },
              { player_name: 'MacBook', platform_name: 'macOS', total_plays: 18 },
              { player_name: 'Roku', platform_name: 'Roku', total_plays: 9 },
              { player_name: 'Old Tablet', platform_name: 'Android', total_plays: 2 },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (cmd === 'get_history') {
      return new Response(
        JSON.stringify({
          response: {
            result: 'success',
            data: {
              data: [
                {
                  title: 'Dune: Part Two',
                  full_title: 'Dune: Part Two',
                  media_type: 'movie',
                  year: '2024',
                  date: 1710000000,
                  duration: '9960',
                  watched_status: '1',
                  player: 'Shield TV',
                },
                {
                  title: 'Track 01',
                  full_title: '',
                  media_type: 'track',
                  year: '',
                  date: 1709990000,
                  duration: 240,
                  watched_status: 0.5,
                  player: 'iPhone 15',
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    return new Response('Not Found', { status: 404 });
  });
}

describe('Tautulli stats service and /api/stats/me route', () => {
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

  it('returns configured:false when TAUTULLI_URL or TAUTULLI_API_KEY is empty', async () => {
    const fetchMock = makeTautulliFetchMock();
    const user = makeAuthUser();

    const noUrlClient = createTautulliClient({
      config: loadConfig({
        NODE_ENV: 'test',
        TAUTULLI_URL: '',
        TAUTULLI_API_KEY: SECRET_API_KEY,
      }),
      fetchImpl: fetchMock,
    });
    const res1 = await noUrlClient.getStatsForUser(user);
    expect(res1).toEqual({
      configured: false,
      reason: 'Tautulli integration is not configured',
    });

    const noKeyClient = createTautulliClient({
      config: loadConfig({
        NODE_ENV: 'test',
        TAUTULLI_URL: 'http://192.168.1.11:8181',
        TAUTULLI_API_KEY: '   ',
      }),
      fetchImpl: fetchMock,
    });
    const res2 = await noKeyClient.getStatsForUser(user);
    expect(res2).toEqual({
      configured: false,
      reason: 'Tautulli integration is not configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects SSRF-blocked TAUTULLI_URL without calling fetch and never leaks API key in error', async () => {
    const fetchMock = makeTautulliFetchMock();
    const client = createTautulliClient({
      config: loadConfig({
        NODE_ENV: 'test',
        TAUTULLI_URL: 'http://169.254.169.254:8181',
        TAUTULLI_API_KEY: SECRET_API_KEY,
      }),
      fetchImpl: fetchMock,
    });

    let caughtError: unknown;
    try {
      await client.getStatsForUser(makeAuthUser());
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(Error);
    expect((caughtError as Error).message).toBe('Invalid TAUTULLI_URL configuration');
    expect((caughtError as Error).message).not.toContain(SECRET_API_KEY);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('parses watch time, top players, and recent history for the signed-in plexUserId and caches responses', async () => {
    const fetchMock = makeTautulliFetchMock();
    const client = createTautulliClient({
      config: loadConfig({
        NODE_ENV: 'test',
        TAUTULLI_URL: 'http://192.168.1.11:8181',
        TAUTULLI_API_KEY: SECRET_API_KEY,
        TAUTULLI_CACHE_TTL_MS: '60000',
      }),
      fetchImpl: fetchMock,
    });

    const user = makeAuthUser({ plexUserId: 'plex-user-777', authProvider: 'plex', username: 'alice' });
    const first = await client.getStatsForUser(user);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls) {
      const calledUrl = new URL(String(call[0]));
      expect(calledUrl.searchParams.get('user_id')).toBe('plex-user-777');
      expect(calledUrl.searchParams.get('apikey')).toBe(SECRET_API_KEY);
    }

    const parsed = UserStatsResponseSchema.parse(first);
    expect(parsed.configured).toBe(true);
    if (!parsed.configured) {
      throw new Error('Expected configured:true');
    }

    expect(parsed.username).toBe('alice');
    expect(parsed.watchTime).toEqual([
      { queryDays: 1, totalPlays: 2, totalTimeSeconds: 3600 },
      { queryDays: 7, totalPlays: 10, totalTimeSeconds: 18000 },
      { queryDays: 30, totalPlays: 35, totalTimeSeconds: 72000 },
      { queryDays: 0, totalPlays: 120, totalTimeSeconds: 360000 },
    ]);

    expect(parsed.topPlayers).toHaveLength(6);
    expect(parsed.topPlayers[0]).toEqual({
      playerName: 'iPhone 15',
      platform: 'iOS',
      totalPlays: 60,
    });
    expect(parsed.topPlayers[5]).toEqual({
      playerName: 'Roku',
      platform: 'Roku',
      totalPlays: 9,
    });

    expect(parsed.recentHistory).toEqual([
      {
        title: 'Dune: Part Two',
        fullTitle: 'Dune: Part Two',
        mediaType: 'movie',
        year: 2024,
        playedAt: new Date(1710000000 * 1000).toISOString(),
        durationSeconds: 9960,
        watchedStatus: 1,
        player: 'Shield TV',
      },
      {
        title: 'Track 01',
        fullTitle: 'Track 01',
        mediaType: 'track',
        year: null,
        playedAt: new Date(1709990000 * 1000).toISOString(),
        durationSeconds: 240,
        watchedStatus: 0.5,
        player: 'iPhone 15',
      },
    ]);

    // Second call uses cache
    const second = await client.getStatsForUser(user);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // bypassCache forces a fresh fetch
    await client.getStatsForUser(user, { bypassCache: true });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('GET /api/stats/me returns 401 unauthenticated and 200 user-scoped stats when authenticated (with refresh=1 bypassing cache)', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TAUTULLI_URL: 'http://192.168.1.11:8181',
      TAUTULLI_API_KEY: SECRET_API_KEY,
    });
    db = openDatabase(':memory:');
    const fetchMock = makeTautulliFetchMock();
    const tautulli = createTautulliClient({ config, fetchImpl: fetchMock });

    app = await buildApp({
      config,
      db,
      tautulli,
      logger: false,
    });

    const unauthRes = await app.inject({
      method: 'GET',
      url: '/api/stats/me',
    });
    expect(unauthRes.statusCode).toBe(401);

    const user = upsertUser(db, {
      plexUserId: 'plex-session-user-1',
      username: 'member1',
      email: 'member1@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, {
      userId: user.id,
      ttlDays: 14,
      sessionSecret: config.sessionSecret,
    });
    const cookieHeader = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

    const res1 = await app.inject({
      method: 'GET',
      url: '/api/stats/me?user_id=attacker-override',
      headers: { cookie: cookieHeader },
    });
    expect(res1.statusCode).toBe(200);
    const body1 = UserStatsResponseSchema.parse(res1.json());
    expect(body1.configured).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls) {
      const calledUrl = new URL(String(call[0]));
      expect(calledUrl.searchParams.get('user_id')).toBe('plex-session-user-1');
    }

    // Cached call
    const res2 = await app.inject({
      method: 'GET',
      url: '/api/stats/me',
      headers: { cookie: cookieHeader },
    });
    expect(res2.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // refresh=1 bypasses cache
    const res3 = await app.inject({
      method: 'GET',
      url: '/api/stats/me?refresh=1',
      headers: { cookie: cookieHeader },
    });
    expect(res3.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('GET /api/stats/me returns 502 without leaking TAUTULLI_API_KEY when upstream Tautulli fails', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TAUTULLI_URL: 'http://192.168.1.11:8181',
      TAUTULLI_API_KEY: SECRET_API_KEY,
    });
    db = openDatabase(':memory:');
    const failingFetch = vi.fn<typeof fetch>(async (input) => {
      throw new Error(`connect ECONNREFUSED ${String(input)}`);
    });
    const tautulli = createTautulliClient({ config, fetchImpl: failingFetch });

    app = await buildApp({
      config,
      db,
      tautulli,
      logger: false,
    });

    const user = upsertUser(db, {
      plexUserId: 'plex-user-err',
      username: 'erruser',
      email: 'err@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, {
      userId: user.id,
      ttlDays: 14,
      sessionSecret: config.sessionSecret,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/stats/me',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });

    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain(SECRET_API_KEY);
    expect(res.json()).toEqual({ error: 'Unable to fetch stats from Tautulli' });
  });
});
