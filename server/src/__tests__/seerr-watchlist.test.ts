import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { SeerrWatchlistResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

interface WatchEntry {
  readonly id: number;
  readonly title: string;
  readonly mediaType: string;
  readonly tmdbId: number;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function entries(from: number, count: number): WatchEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    id: from + i,
    title: `Movie ${from + i}`,
    mediaType: 'movie',
    tmdbId: from + i,
  }));
}

describe('Seerr watchlist row', () => {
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
    readonly seerrFetch: typeof fetch;
    readonly configured?: boolean;
  }): Promise<{
    app: FastifyInstance;
    alice: string;
    bob: string;
    carol: string;
    aliceHeaders: Record<string, string>;
    bobHeaders: Record<string, string>;
    carolHeaders: Record<string, string>;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: opts.configured === false ? '' : 'http://192.168.1.10:5055',
      SEERR_API_KEY: opts.configured === false ? '' : 'seerr-secret-key',
    });
    db = openDatabase(':memory:');
    const cookies: string[] = [];
    const authHeaders: Record<string, string>[] = [];
    for (const [plexUserId, username] of [
      ['55501', 'alice'],
      ['55502', 'bob'],
      ['55503', 'carol'],
    ] as const) {
      const u = upsertUser(db, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role: 'user',
      });
      const s = createSession(db, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      const cookie = `${SESSION_COOKIE_NAME}=${s.rawToken}`;
      cookies.push(cookie);
      authHeaders.push({ cookie, [CSRF_HEADER_NAME]: s.csrfToken });
    }
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: opts.seerrFetch }),
      logger: false,
    });
    return {
      app,
      alice: cookies[0] ?? '',
      bob: cookies[1] ?? '',
      carol: cookies[2] ?? '',
      aliceHeaders: authHeaders[0] ?? {},
      bobHeaders: authHeaders[1] ?? {},
      carolHeaders: authHeaders[2] ?? {},
    };
  }

  function headerOf(init: RequestInit | undefined, name: string): string | undefined {
    const headers = init?.headers as Record<string, string> | undefined;
    return headers?.[name];
  }

  const seerrUsers = {
    results: [
      { id: 7, plexId: '55501', plexUsername: 'alice' },
      { id: 9, plexId: '55502', plexUsername: 'bob' },
    ],
  };

  function detailResponse(url: string): Response | undefined {
    const match = /\/api\/v1\/(movie|tv)\/(\d+)$/.exec(url);
    if (!match) {
      return undefined;
    }
    const id = Number(match[2]);
    return json({
      id,
      title: `Detail ${id}`,
      overview: `Overview ${id}`,
      releaseDate: '2020-01-01',
      posterPath: `/p${id}.jpg`,
      voteAverage: 7.1,
      mediaInfo: { status: 5 },
    });
  }

  it('returns enriched items in watchlist order, scoped per user via X-API-User', async () => {
    const watchlistCalls: { user: string | undefined; url: string }[] = [];
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/discover/watchlist')) {
        const user = headerOf(init, 'X-API-User');
        watchlistCalls.push({ user, url });
        const results =
          user === '7'
            ? [
                { id: 1, title: 'A', mediaType: 'movie', tmdbId: 603 },
                { id: 2, title: 'B', mediaType: 'tv', tmdbId: 1399 },
              ]
            : [{ id: 3, title: 'C', mediaType: 'movie', tmdbId: 155 }];
        return json({ page: 1, totalPages: 1, totalResults: results.length, results });
      }
      return detailResponse(url) ?? new Response('nf', { status: 404 });
    });
    const ctx = await setupApp({ seerrFetch });

    const aliceRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.alice },
    });
    expect(aliceRes.statusCode).toBe(200);
    expect(aliceRes.headers['cache-control']).toBe('private, max-age=60');
    const aliceBody = SeerrWatchlistResponseSchema.parse(aliceRes.json());
    expect(aliceBody.items.map((i) => `${i.mediaType}:${i.id}`)).toEqual(['movie:603', 'tv:1399']);
    expect(aliceBody.items[0]?.posterUrl).toContain('/p603.jpg');
    expect(aliceBody.items[0]?.title).toBe('Detail 603');
    expect(aliceBody.totalResults).toBe(2);

    const bobRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.bob },
    });
    const bobBody = SeerrWatchlistResponseSchema.parse(bobRes.json());
    expect(bobBody.items.map((i) => i.id)).toEqual([155]);
    expect(watchlistCalls.map((c) => c.user)).toEqual(['7', '9']);
  });

  it('keeps an item with a null poster when its detail lookup fails', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/discover/watchlist')) {
        return json({
          page: 1,
          totalPages: 1,
          totalResults: 2,
          results: [
            { id: 1, title: 'Broken One', mediaType: 'movie', tmdbId: 500 },
            { id: 2, title: 'Fine', mediaType: 'movie', tmdbId: 501 },
          ],
        });
      }
      if (url.endsWith('/api/v1/movie/500')) {
        return new Response('boom', { status: 500 });
      }
      return detailResponse(url) ?? new Response('nf', { status: 404 });
    });
    const ctx = await setupApp({ seerrFetch });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.alice },
    });
    expect(res.statusCode).toBe(200);
    const body = SeerrWatchlistResponseSchema.parse(res.json());
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toMatchObject({
      id: 500,
      title: 'Broken One',
      posterUrl: null,
      overview: '',
      status: 'unknown',
    });
    expect(body.items[1]?.posterUrl).toContain('/p501.jpg');
  });

  it('de-duplicates, caps at 30, and fetches page 2 only when totalPages >= 2', async () => {
    const pages: string[] = [];
    let totalPages = 2;
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/discover/watchlist')) {
        const page = new URL(url).searchParams.get('page') ?? '1';
        pages.push(page);
        const results =
          page === '1'
            ? [...entries(1, 20), { id: 99, title: 'Dup', mediaType: 'movie', tmdbId: 1 }]
            : entries(21, 20);
        return json({ page: Number(page), totalPages, totalResults: 40, results });
      }
      return detailResponse(url) ?? new Response('nf', { status: 404 });
    });
    const ctx = await setupApp({ seerrFetch });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.alice },
    });
    const body = SeerrWatchlistResponseSchema.parse(res.json());
    expect(pages).toEqual(['1', '2']);
    expect(body.items).toHaveLength(30);
    expect(new Set(body.items.map((i) => i.id)).size).toBe(30);
    expect(body.totalResults).toBe(40);

    pages.length = 0;
    totalPages = 1;
    const single = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.alice },
    });
    expect(single.statusCode).toBe(200);
    expect(pages).toEqual(['1']);
  });

  it('rejects unauthenticated callers with 401', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockResolvedValue(json({}));
    const ctx = await setupApp({ seerrFetch });
    const res = await ctx.app.inject({ method: 'GET', url: '/api/requests/media/watchlist' });
    expect(res.statusCode).toBe(401);
    expect(seerrFetch).not.toHaveBeenCalled();
  });

  it('reports configured:false when Seerr is not configured', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockResolvedValue(json({}));
    const ctx = await setupApp({ seerrFetch, configured: false });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.alice },
    });
    expect(res.statusCode).toBe(200);
    expect(SeerrWatchlistResponseSchema.parse(res.json())).toEqual({
      configured: false,
      items: [],
      totalResults: 0,
    });
    expect(seerrFetch).not.toHaveBeenCalled();
  });

  it('returns an empty list and makes no watchlist call for users without a Seerr account', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      return new Response('nf', { status: 404 });
    });
    const ctx = await setupApp({ seerrFetch });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.carol },
    });
    expect(res.statusCode).toBe(200);
    expect(SeerrWatchlistResponseSchema.parse(res.json())).toEqual({
      configured: true,
      items: [],
      totalResults: 0,
    });
    const urls = seerrFetch.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('/discover/watchlist'))).toBe(false);
  });

  it('forwards watchlist add and remove with X-API-User impersonation', async () => {
    const calls: { method: string; url: string; user: string | undefined; body: unknown }[] = [];
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/watchlist')) {
        calls.push({
          method: init?.method ?? 'GET',
          url,
          user: headerOf(init, 'X-API-User'),
          body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        });
        return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json({}, 201);
      }
      return new Response('nf', { status: 404 });
    });
    const ctx = await setupApp({ seerrFetch });

    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/watchlist',
      headers: ctx.aliceHeaders,
      payload: { tmdbId: 603, mediaType: 'movie' },
    });
    expect(addRes.statusCode).toBe(200);
    expect(addRes.json()).toEqual({ ok: true });

    const removeRes = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/requests/media/watchlist/1399',
      headers: ctx.bobHeaders,
    });
    expect(removeRes.statusCode).toBe(200);
    expect(removeRes.json()).toEqual({ ok: true });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      user: '7',
      body: { tmdbId: 603, mediaType: 'movie' },
    });
    expect(calls[0]?.url).toMatch(/\/api\/v1\/watchlist$/);
    expect(calls[1]).toMatchObject({
      method: 'DELETE',
      user: '9',
    });
    expect(calls[1]?.url).toMatch(/\/api\/v1\/watchlist\/1399$/);
  });

  it('rejects watchlist mutations with 403 for unlinked users without calling Seerr watchlist', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      return new Response('nf', { status: 404 });
    });
    const ctx = await setupApp({ seerrFetch });

    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/watchlist',
      headers: ctx.carolHeaders,
      payload: { tmdbId: 603, mediaType: 'movie' },
    });
    expect(addRes.statusCode).toBe(403);
    expect(addRes.json()).toMatchObject({ code: 'not_linked' });

    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/requests/media/watchlist/603',
      headers: ctx.carolHeaders,
    });
    expect(delRes.statusCode).toBe(403);
    expect(delRes.json()).toMatchObject({ code: 'not_linked' });

    const urls = seerrFetch.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('/api/v1/watchlist'))).toBe(false);
  });

  it('validates watchlist mutation payloads and requires CSRF', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockResolvedValue(json(seerrUsers));
    const ctx = await setupApp({ seerrFetch });

    const noCsrfPost = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/watchlist',
      headers: { cookie: ctx.alice },
      payload: { tmdbId: 603, mediaType: 'movie' },
    });
    expect(noCsrfPost.statusCode).toBe(403);

    const noCsrfDelete = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/requests/media/watchlist/603',
      headers: { cookie: ctx.alice },
    });
    expect(noCsrfDelete.statusCode).toBe(403);

    const badBody = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/watchlist',
      headers: ctx.aliceHeaders,
      payload: { tmdbId: -1, mediaType: 'book' },
    });
    expect(badBody.statusCode).toBe(400);

    const badParam = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/requests/media/watchlist/abc',
      headers: ctx.aliceHeaders,
    });
    expect(badParam.statusCode).toBe(400);

    expect(seerrFetch).not.toHaveBeenCalled();
  });
});
