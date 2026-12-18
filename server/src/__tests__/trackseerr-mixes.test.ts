import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  MusicMixGenerateResponseSchema,
  MusicMixPreviewResponseSchema,
  MusicMixResultResponseSchema,
  MusicMixSchema,
  MusicMixesResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const RAW_MIX = {
  id: 'mix-1',
  user_id: 'u-internal',
  mix_type: 'discover_weekly',
  name: 'Discover Weekly',
  seed_artist: null,
  track_count: 30,
  discovery_ratio: 0.7,
  seed_window_days: 14,
  excluded_genres: ['polka'],
  auto_acquire_missing: false,
  max_weekly_acquisitions: 10,
  quality_profile_id: 'q1',
  enabled: true,
  last_generated_at: '2026-12-10T00:00:00Z',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('TrackSeerr tailored mixes routes', () => {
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

  async function setupApp(
    trackseerrFetch: typeof fetch,
    trackseerrConfigured = true,
  ): Promise<{ app: FastifyInstance; cookieHeader: string; csrfToken: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      TRACKSEERR_URL: trackseerrConfigured ? 'http://192.168.1.10:5251' : '',
      TRACKSEERR_API_KEY: trackseerrConfigured ? 'trackseerr-secret-key' : '',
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
      seerr: createSeerrClient({ config, fetchImpl: vi.fn<typeof fetch>() }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: trackseerrFetch }),
      logger: false,
    });
    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  function mixCalls(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
    return fetchMock.mock.calls.filter(([input]) => new URL(String(input)).pathname.startsWith('/api/mixes'));
  }

  function headerOf(init: RequestInit | undefined, name: string): string | null {
    return new Headers(init?.headers).get(name);
  }

  it('lists mixes mapped to camelCase, as the signed-in user', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async () => json([RAW_MIX]));
    const { app: server, cookieHeader } = await setupApp(f);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/mixes',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const parsed = MusicMixesResponseSchema.parse(res.json());
    expect(parsed.maxMixes).toBe(10);
    expect(parsed.mixes[0]).toEqual({
      id: 'mix-1',
      mixType: 'discover_weekly',
      name: 'Discover Weekly',
      seedArtist: null,
      trackCount: 30,
      discoveryRatio: 0.7,
      seedWindowDays: 14,
      excludedGenres: ['polka'],
      autoAcquireMissing: false,
      maxWeeklyAcquisitions: 10,
      enabled: true,
      lastGeneratedAt: '2026-12-10T00:00:00Z',
    });
    const [, init] = mixCalls(f)[0] ?? [];
    expect(headerOf(init, 'X-Api-User')).toBe('55501');
    expect(JSON.stringify(res.json())).not.toContain('user_id');
  });

  it('returns configured:false when TrackSeerr is not configured and 503 on mutations', async () => {
    const f = vi.fn<typeof fetch>();
    const { app: server, cookieHeader, csrfToken } = await setupApp(f, false);
    const list = await server.inject({
      method: 'GET',
      url: '/api/requests/music/mixes',
      headers: { cookie: cookieHeader },
    });
    expect(list.json()).toEqual({ configured: false, mixes: [], maxMixes: 10 });
    const gen = await server.inject({
      method: 'POST',
      url: '/api/requests/music/mixes/mix-1/generate',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(gen.statusCode).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });

  it('create forwards an allow-listed snake_case body with defaults', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async () => json(RAW_MIX, 201));
    const { app: server, cookieHeader, csrfToken } = await setupApp(f);
    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/music/mixes',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { mixType: 'daily_blend', name: 'Blend', excludedGenres: ['polka'] },
    });
    expect(res.statusCode).toBe(201);
    MusicMixSchema.parse(res.json());
    const [url, init] = mixCalls(f)[0] ?? [];
    expect(new URL(String(url)).pathname).toBe('/api/mixes');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      mix_type: 'daily_blend',
      name: 'Blend',
      track_count: 30,
      discovery_ratio: 0.7,
      seed_window_days: 14,
      excluded_genres: ['polka'],
      auto_acquire_missing: false,
      max_weekly_acquisitions: 10,
      enabled: true,
    });
  });

  it('rejects user_id / quality_profile_id / bad input / artist_radio without seed with no upstream call', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async () => json(RAW_MIX, 201));
    const { app: server, cookieHeader, csrfToken } = await setupApp(f);
    const headers = { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken };
    const bodies: unknown[] = [
      { mixType: 'daily_blend', user_id: 'other' },
      { mixType: 'daily_blend', quality_profile_id: 'q9' },
      { mixType: 'daily_blend', userId: 'other' },
      { mixType: 'artist_radio' },
      { mixType: 'daily_blend', trackCount: 4 },
      { mixType: 'nope' },
    ];
    for (const payload of bodies) {
      const res = await server.inject({
        method: 'POST',
        url: '/api/requests/music/mixes',
        headers,
        payload: payload as object,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'Invalid mix', code: 'invalid' });
    }
    const put = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/mixes/mix-1',
      headers,
      payload: { user_id: 'x' },
    });
    expect(put.statusCode).toBe(400);
    const empty = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/mixes/mix-1',
      headers,
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
    expect(mixCalls(f)).toHaveLength(0);
  });

  it('update sends a partial allow-listed body; delete returns 204', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return json({ ...RAW_MIX, name: 'Renamed' });
    });
    const { app: server, cookieHeader, csrfToken } = await setupApp(f);
    const headers = { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken };
    const put = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/mixes/mix-1',
      headers,
      payload: { name: 'Renamed', enabled: false },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().name).toBe('Renamed');
    const [, putInit] = mixCalls(f)[0] ?? [];
    expect(putInit?.method).toBe('PUT');
    expect(JSON.parse(String(putInit?.body))).toEqual({ name: 'Renamed', enabled: false });

    const del = await server.inject({
      method: 'DELETE',
      url: '/api/requests/music/mixes/mix-1',
      headers,
    });
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');
  });

  it('preview, generate and result map shapes', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/preview')) {
        return json({ tracks: [{ artist: 'A', title: 'T', album: 'Al', origin: 'discovery' }] });
      }
      if (path.endsWith('/generate')) {
        return json({ status: 'queued' }, 202);
      }
      return json({
        mix_id: 'mix-1',
        generated_at: '2026-12-16T00:00:00Z',
        total: 2,
        available: 1,
        missing: 1,
        acquisitions_queued: 1,
        quota_remaining: 4,
        synced: true,
        tracks: [{ artist: 'A', title: 'T', origin: 'history', status: 'available' }],
      });
    });
    const { app: server, cookieHeader, csrfToken } = await setupApp(f);
    const headers = { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken };

    const preview = await server.inject({
      method: 'POST',
      url: '/api/requests/music/mixes/mix-1/preview',
      headers,
    });
    expect(preview.statusCode).toBe(200);
    expect(MusicMixPreviewResponseSchema.parse(preview.json()).tracks[0]).toEqual({
      artist: 'A',
      title: 'T',
      album: 'Al',
      origin: 'discovery',
      status: null,
    });

    const gen = await server.inject({
      method: 'POST',
      url: '/api/requests/music/mixes/mix-1/generate',
      headers,
    });
    expect(gen.statusCode).toBe(202);
    expect(MusicMixGenerateResponseSchema.parse(gen.json())).toEqual({ status: 'queued' });

    const result = await server.inject({
      method: 'GET',
      url: '/api/requests/music/mixes/mix-1/result',
      headers: { cookie: cookieHeader },
    });
    expect(result.statusCode).toBe(200);
    const parsed = MusicMixResultResponseSchema.parse(result.json());
    expect(parsed.result).toMatchObject({
      mixId: 'mix-1',
      total: 2,
      acquisitionsQueued: 1,
      quotaRemaining: 4,
      synced: true,
      syncError: null,
    });
  });

  it('result 404 upstream yields { result: null }', async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => json({ detail: 'No result yet' }, 404));
    const { app: server, cookieHeader } = await setupApp(f);
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/music/mixes/mix-1/result',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: null });
  });

  const errorCases: ReadonlyArray<{
    name: string;
    upstream: { status: number; detail: string };
    url: string;
    method: 'POST' | 'PUT' | 'DELETE';
    payload?: object;
    expectStatus: number;
    expectBody: Record<string, string>;
  }> = [
    {
      name: 'insufficient history',
      upstream: { status: 409, detail: 'Not enough listening history to build this mix yet' },
      url: '/api/requests/music/mixes/mix-1/preview',
      method: 'POST',
      expectStatus: 409,
      expectBody: {
        error: 'Not enough listening history to build this mix yet',
        code: 'insufficient_history',
      },
    },
    {
      name: 'mix limit',
      upstream: { status: 409, detail: 'Mix limit reached (maximum 10 mixes)' },
      url: '/api/requests/music/mixes',
      method: 'POST',
      payload: { mixType: 'daily_blend' },
      expectStatus: 409,
      expectBody: { error: 'You have reached the maximum of 10 mixes', code: 'mix_limit' },
    },
    {
      name: 'already running',
      upstream: { status: 409, detail: 'A generation is already running for this mix' },
      url: '/api/requests/music/mixes/mix-1/generate',
      method: 'POST',
      expectStatus: 409,
      expectBody: { error: 'A generation is already running for this mix', code: 'already_running' },
    },
    {
      name: 'cooldown',
      upstream: { status: 429, detail: 'secret upstream cooldown text' },
      url: '/api/requests/music/mixes/mix-1/generate',
      method: 'POST',
      expectStatus: 429,
      expectBody: {
        error: 'This mix was generated recently; try again in a few minutes',
        code: 'cooldown',
      },
    },
    {
      name: 'unprocessable',
      upstream: { status: 422, detail: 'internal validation detail 192.168.1.10' },
      url: '/api/requests/music/mixes/mix-1',
      method: 'PUT',
      payload: { name: 'x' },
      expectStatus: 400,
      expectBody: { error: 'Invalid mix', code: 'invalid' },
    },
    {
      name: 'not found',
      upstream: { status: 404, detail: 'Mix not found upstream' },
      url: '/api/requests/music/mixes/mix-1',
      method: 'DELETE',
      expectStatus: 404,
      expectBody: { error: 'Mix not found' },
    },
    {
      name: 'other upstream failure',
      upstream: { status: 500, detail: 'stack trace at /srv/app.py' },
      url: '/api/requests/music/mixes/mix-1/generate',
      method: 'POST',
      expectStatus: 502,
      expectBody: { error: 'Unable to reach TrackSeerr' },
    },
  ];

  for (const c of errorCases) {
    it(`maps upstream ${c.upstream.status} (${c.name}) without echoing upstream text`, async () => {
      const f = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => json({ detail: c.upstream.detail }, c.upstream.status));
      const { app: server, cookieHeader, csrfToken } = await setupApp(f);
      const res = await server.inject({
        method: c.method,
        url: c.url,
        headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
        ...(c.payload ? { payload: c.payload } : {}),
      });
      expect(res.statusCode).toBe(c.expectStatus);
      expect(res.json()).toEqual(c.expectBody);
      expect(res.body).not.toContain('192.168.1.10');
      expect(res.body).not.toContain('app.py');
    });
  }

  it('requires auth and CSRF on every route, and validates ids without upstream calls', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async () => json(RAW_MIX));
    const { app: server, cookieHeader, csrfToken } = await setupApp(f);

    const routes: ReadonlyArray<{ method: 'GET' | 'POST' | 'PUT' | 'DELETE'; url: string; mutation: boolean; payload?: object }> = [
      { method: 'GET', url: '/api/requests/music/mixes', mutation: false },
      { method: 'POST', url: '/api/requests/music/mixes', mutation: true, payload: { mixType: 'daily_blend' } },
      { method: 'PUT', url: '/api/requests/music/mixes/mix-1', mutation: true, payload: { enabled: true } },
      { method: 'DELETE', url: '/api/requests/music/mixes/mix-1', mutation: true },
      { method: 'POST', url: '/api/requests/music/mixes/mix-1/preview', mutation: true },
      { method: 'POST', url: '/api/requests/music/mixes/mix-1/generate', mutation: true },
      { method: 'GET', url: '/api/requests/music/mixes/mix-1/result', mutation: false },
    ];
    for (const r of routes) {
      const unauth = await server.inject({ method: r.method, url: r.url, ...(r.payload ? { payload: r.payload } : {}) });
      expect(unauth.statusCode, `${r.method} ${r.url} unauth`).toBe(401);
      if (r.mutation) {
        const noCsrf = await server.inject({
          method: r.method,
          url: r.url,
          headers: { cookie: cookieHeader },
          ...(r.payload ? { payload: r.payload } : {}),
        });
        expect(noCsrf.statusCode, `${r.method} ${r.url} csrf`).toBe(403);
      }
    }
    expect(mixCalls(f)).toHaveLength(0);

    const headers = { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken };
    for (const badId of ['bad.id', 'a%20b', 'x'.repeat(50) + '.' + 'y'.repeat(30)]) {
      for (const [method, suffix] of [
        ['DELETE', ''],
        ['POST', '/preview'],
        ['POST', '/generate'],
      ] as const) {
        const res = await server.inject({
          method,
          url: `/api/requests/music/mixes/${badId}${suffix}`,
          headers,
        });
        expect(res.statusCode).toBe(400);
      }
      const put = await server.inject({
        method: 'PUT',
        url: `/api/requests/music/mixes/${badId}`,
        headers,
        payload: { enabled: true },
      });
      expect(put.statusCode).toBe(400);
      const get = await server.inject({
        method: 'GET',
        url: `/api/requests/music/mixes/${badId}/result`,
        headers: { cookie: cookieHeader },
      });
      expect(get.statusCode).toBe(400);
    }
    expect(mixCalls(f)).toHaveLength(0);
  });

  it('url-encodes the id upstream and carries the signed-in identity on mutations', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async () => json({ status: 'queued' }, 202));
    const { app: server, cookieHeader, csrfToken } = await setupApp(f);
    await server.inject({
      method: 'POST',
      url: '/api/requests/music/mixes/Ab_c-9/generate',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    const [url, init] = mixCalls(f)[0] ?? [];
    expect(new URL(String(url)).pathname).toBe('/api/mixes/Ab_c-9/generate');
    expect(headerOf(init, 'X-Api-User')).toBe('55501');
  });
});
