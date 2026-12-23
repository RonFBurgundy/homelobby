import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AccountSummaryResponseSchema,
  AuthMeResponseSchema,
  MusicAccountResponseSchema,
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, resolveIdentityUser } from '../db/index.js';
import { createSeerrClient, createTautulliClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

interface UpstreamCall {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(init?.headers).forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

describe('users without a Plex identity', () => {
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

  async function setup() {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.12:5055',
      SEERR_API_KEY: 'seerr-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-key',
      TAUTULLI_URL: 'http://192.168.1.11:8181',
      TAUTULLI_API_KEY: 'tautulli-key',
    });
    db = openDatabase(':memory:');
    const resolved = resolveIdentityUser(
      db,
      {
        provider: 'fake-idp',
        externalId: 'subject-1',
        username: 'oidc-user',
        email: 'oidc-user@example.com',
        emailVerified: true,
        thumb: null,
        role: 'user',
      },
      { matchByVerifiedEmail: false, autoRegister: true },
    );
    if (resolved.status !== 'ok') throw new Error('fixture user was not created');
    const session = createSession(db, {
      userId: resolved.userId,
      sessionSecret: config.sessionSecret,
      ttlDays: 7,
    });

    const calls: UpstreamCall[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      calls.push({
        url: typeof input === 'string' ? input : input.toString(),
        headers: headersOf(init),
        body: typeof init?.body === 'string' ? init.body : '',
      });
      return new Response(JSON.stringify({ results: [], requests: [], response: { result: 'success', data: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({ config, fetchImpl }),
      trackseerr: createTrackseerrClient({ config, fetchImpl }),
      tautulli: createTautulliClient({ config, fetchImpl }),
    });

    return { app, calls, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  function expectNoNullPlexIdUpstream(calls: readonly UpstreamCall[]): void {
    for (const call of calls) {
      const url = new URL(call.url);
      expect(call.headers['x-api-user']).toBeUndefined();
      expect(url.searchParams.get('user_id')).toBeNull();
      expect(call.body).not.toMatch(/"plexIds?":\s*\[?\s*(null|"")/);
      expect(call.body).not.toContain('"plex_id":null');
    }
  }

  it('/api/auth/me reports a null plexUserId and the auth provider', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    const parsed = AuthMeResponseSchema.parse(res.json());
    expect(parsed.authenticated).toBe(true);
    if (parsed.authenticated) {
      expect(parsed.user.plexUserId).toBeNull();
      expect(parsed.user.authProvider).toBe('fake-idp');
    }
  });

  it('/api/auth/verify allows the user and sends no X-Plex-User-Id header', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/auth/verify', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-plex-user-id']).toBeUndefined();
    expect(res.headers['remote-user']).toBe('oidc-user');
  });

  it('/api/auth/verify denies an allowlist service for a user without a Plex id', async () => {
    const h = await setup();
    if (!db) throw new Error('db missing');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO services (slug, name, category, categories, launch_url, visibility, allowed_plex_user_ids, created_at, updated_at)
       VALUES ('wiki', 'Wiki', 'media', '["media"]', 'https://wiki.example.com', 'allowlist', '["plex-1"]', ?, ?)`,
    ).run(now, now);
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/auth/verify?service=wiki',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it('/api/account/summary returns a null plexId without erroring', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/account/summary', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    const parsed = AccountSummaryResponseSchema.parse(res.json());
    expect(parsed.user.plexId).toBeNull();
    expectNoNullPlexIdUpstream(h.calls);
  });

  it('/api/features returns 200 for the signed-in user', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/features', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
  });

  it('music account route reports unlinked and never calls TrackSeerr', async () => {
    const h = await setup();
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/requests/music/account',
      headers: { cookie: h.cookie },
    });
    expect(res.statusCode).toBe(200);
    const parsed = MusicAccountResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(false);
    expect(parsed.plexUserId).toBeNull();
    expect(h.calls).toHaveLength(0);
  });

  it('stats and watch history report not-linked and never call Tautulli', async () => {
    const h = await setup();
    const stats = await h.app.inject({ method: 'GET', url: '/api/stats/me', headers: { cookie: h.cookie } });
    expect(stats.statusCode).toBe(200);
    expect(UserStatsResponseSchema.parse(stats.json()).configured).toBe(false);

    const history = await h.app.inject({
      method: 'GET',
      url: '/api/stats/me/history',
      headers: { cookie: h.cookie },
    });
    expect(history.statusCode).toBe(200);
    expect(WatchHistoryResponseSchema.parse(history.json()).configured).toBe(false);
    expect(h.calls.filter((c) => c.url.includes(':8181'))).toHaveLength(0);
  });

  it('recent requests feed returns 200 and never sends a null Plex id upstream', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/requests/recent', headers: { cookie: h.cookie } });
    expect(res.statusCode).toBe(200);
    expectNoNullPlexIdUpstream(h.calls);
  });

  it('TrackSeerr client treats the user as unlinked for requests, covers and account linking', async () => {
    const h = await setup();
    const config = loadConfig({
      NODE_ENV: 'test',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-key',
    });
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    const client = createTrackseerrClient({ config, fetchImpl });
    const user = {
      id: 9,
      plexUserId: null,
      authProvider: 'fake-idp',
      subject: null,
      username: 'oidc-user',
      email: null,
      thumb: null,
      role: 'user' as const,
    };
    const list = await client.listRequests(user);
    expect(list.requests).toEqual([]);
    expect(await client.fetchCover(user, '/api/covers/x.jpg')).toBeNull();
    expect((await client.ensureAccount(user)).status).toBe('unavailable');
    await expect(client.deleteRequest(user, '1')).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });
});
