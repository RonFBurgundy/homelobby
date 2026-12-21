import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Seerr discover prefs', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(seerrFetch: typeof fetch): Promise<{
    app: FastifyInstance;
    alice: { cookie: string; csrf: string };
    dave: { cookie: string; csrf: string };
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    db = openDatabase(':memory:');
    const out: { cookie: string; csrf: string }[] = [];
    for (const [plexUserId, username] of [
      ['66601', 'alice'],
      ['66604', 'dave'],
    ] as const) {
      const u = upsertUser(db, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role: 'user',
      });
      const s = createSession(db, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      out.push({ cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken });
    }
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: seerrFetch }),
      logger: false,
    });
    return {
      app,
      alice: out[0] ?? { cookie: '', csrf: '' },
      dave: out[1] ?? { cookie: '', csrf: '' },
    };
  }

  function header(init: RequestInit | undefined, name: string): string | undefined {
    return (init?.headers as Record<string, string> | undefined)?.[name];
  }

  function makeFetch(posts: { user: string | undefined; body: Record<string, unknown> }[]) {
    return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/main')) {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          posts.push({ user: header(init, 'X-API-User'), body });
          return json(body);
        }
        return json({
          username: 'alice',
          region: 'US',
          originalLanguage: 'en',
          discoverRegion: 'x',
          watchlistSyncMovies: true,
        });
      }
      if (url.includes('/api/v1/user')) {
        return json({ results: [{ id: 7, plexId: '66601', plexUsername: 'alice' }] });
      }
      return new Response('nf', { status: 404 });
    });
  }

  it('reads prefs as the caller', async () => {
    const posts: { user: string | undefined; body: Record<string, unknown> }[] = [];
    const fetchMock = makeFetch(posts);
    const ctx = await setup(fetchMock);
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ region: 'US', originalLanguage: 'en' });
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/settings/main'));
    expect(String(call?.[0])).toContain('/api/v1/user/7/settings/main');
    expect(header(call?.[1], 'X-API-User')).toBe('7');
  });

  it('changes only region and originalLanguage, as the caller', async () => {
    const posts: { user: string | undefined; body: Record<string, unknown> }[] = [];
    const ctx = await setup(makeFetch(posts));
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie, 'x-csrf-token': ctx.alice.csrf },
      payload: { region: 'GB', originalLanguage: 'ja|ko' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ region: 'GB', originalLanguage: 'ja|ko' });
    expect(posts).toHaveLength(1);
    expect(posts[0]?.user).toBe('7');
    expect(posts[0]?.body).toEqual({
      username: 'alice',
      region: 'GB',
      originalLanguage: 'ja|ko',
      discoverRegion: 'x',
      watchlistSyncMovies: true,
    });
  });

  it('clears values with null', async () => {
    const posts: { user: string | undefined; body: Record<string, unknown> }[] = [];
    const ctx = await setup(makeFetch(posts));
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie, 'x-csrf-token': ctx.alice.csrf },
      payload: { region: null },
    });
    expect(res.statusCode).toBe(200);
    expect(posts[0]?.body['region']).toBe('');
    expect(posts[0]?.body['originalLanguage']).toBe('en');
  });

  it('round-trips non-ISO regions like "United States" and normalizes empty strings to null', async () => {
    const posts: { user: string | undefined; body: Record<string, unknown> }[] = [];
    let storedRegion = '  United States  ';
    let storedLanguage = '';
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/settings/main')) {
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          posts.push({ user: header(init, 'X-API-User'), body });
          storedRegion = String(body['region'] ?? '');
          storedLanguage = String(body['originalLanguage'] ?? '');
          return json(body);
        }
        return json({
          username: 'alice',
          region: storedRegion,
          originalLanguage: storedLanguage,
        });
      }
      if (url.includes('/api/v1/user')) {
        return json({ results: [{ id: 7, plexId: '66601', plexUsername: 'alice' }] });
      }
      return new Response('nf', { status: 404 });
    });
    const ctx = await setup(fetchMock);

    const initial = await ctx.app.inject({
      method: 'GET',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({ region: 'United States', originalLanguage: null });

    const saved = await ctx.app.inject({
      method: 'PUT',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie, 'x-csrf-token': ctx.alice.csrf },
      payload: { region: 'United States', originalLanguage: 'all' },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ region: 'United States', originalLanguage: 'all' });

    const reloaded = await ctx.app.inject({
      method: 'GET',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie },
    });
    expect(reloaded.statusCode).toBe(200);
    expect(reloaded.json()).toEqual({ region: 'United States', originalLanguage: 'all' });

    const cleared = await ctx.app.inject({
      method: 'PUT',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie, 'x-csrf-token': ctx.alice.csrf },
      payload: { region: '', originalLanguage: '' },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ region: null, originalLanguage: null });
    expect(posts[1]?.body['region']).toBe('');
    expect(posts[1]?.body['originalLanguage']).toBe('');
  });

  it('rejects missing CSRF and invalid payloads without calling Seerr', async () => {
    const posts: { user: string | undefined; body: Record<string, unknown> }[] = [];
    const ctx = await setup(makeFetch(posts));
    const noCsrf = await ctx.app.inject({
      method: 'PUT',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.alice.cookie },
      payload: { region: 'GB' },
    });
    expect(noCsrf.statusCode).toBe(403);
    for (const payload of [
      { region: 123 },
      { region: 'x'.repeat(101) },
      { originalLanguage: 42 },
      { originalLanguage: 'y'.repeat(101) },
      { region: 'GB', admin: true },
    ]) {
      const res = await ctx.app.inject({
        method: 'PUT',
        url: '/api/account/seerr/discover-prefs',
        headers: { cookie: ctx.alice.cookie, 'x-csrf-token': ctx.alice.csrf },
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
    expect(posts).toHaveLength(0);
  });

  it('returns 404 for a user with no Seerr account and never writes', async () => {
    const posts: { user: string | undefined; body: Record<string, unknown> }[] = [];
    const ctx = await setup(makeFetch(posts));
    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.dave.cookie },
    });
    expect(get.statusCode).toBe(404);
    const put = await ctx.app.inject({
      method: 'PUT',
      url: '/api/account/seerr/discover-prefs',
      headers: { cookie: ctx.dave.cookie, 'x-csrf-token': ctx.dave.csrf },
      payload: { region: 'GB' },
    });
    expect(put.statusCode).toBe(404);
    expect(posts).toHaveLength(0);
  });

  it('requires authentication', async () => {
    const ctx = await setup(makeFetch([]));
    const res = await ctx.app.inject({ method: 'GET', url: '/api/account/seerr/discover-prefs' });
    expect(res.statusCode).toBe(401);
  });
});
