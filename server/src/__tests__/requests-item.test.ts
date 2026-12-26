import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { RecentRequestItemSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createRequestSourceRegistry,
  type RequestSource,
  type SourceRecentRequestItem,
} from '../services/requests/index.js';

function makeItem(id: string, requestedBy: string): SourceRecentRequestItem {
  return {
    id,
    domain: 'media',
    mediaType: 'movie',
    externalId: id,
    title: `Title ${id}`,
    subtitle: null,
    imageUrl: null,
    status: 'pending',
    requestedBy,
    createdAt: '2026-01-01T00:00:00.000Z',
    group: null,
    book: null,
  };
}

/** Honors ownership the way real sources do: non-admins only see their own requests. */
function fakeSource(featureIds?: readonly string[]): RequestSource {
  const all = [makeItem('r1', 'alice'), makeItem('r2', 'bob')];
  return {
    id: 'fakeflix',
    label: 'Fakeflix',
    domain: 'media',
    mediaTypes: ['movie'],
    nativeInbox: false,
    ...(featureIds ? { featureIds } : {}),
    isConfigured: () => true,
    listRecent: vi.fn(async (ctx) =>
      ctx.allUsers ? all : all.filter((i) => i.requestedBy === ctx.viewer.username),
    ),
  };
}

/** A busy source: 60 items, newest first, the target being the 50th. Honors `take` like a real source. */
function deepSource(): RequestSource {
  const items = Array.from({ length: 60 }, (_, i) => ({
    ...makeItem(`d${i + 1}`, 'alice'),
    createdAt: new Date(Date.UTC(2025, 0, 1) - i * 60_000).toISOString(),
  }));
  return {
    id: 'deepflix',
    label: 'Deepflix',
    domain: 'media',
    mediaTypes: ['movie'],
    nativeInbox: false,
    isConfigured: () => true,
    listRecent: vi.fn(async (ctx) => items.slice(0, ctx.take)),
  };
}

/** 30 requests newer than everything in deepflix, so they crowd it out of the shared feed. */
function crowdSource(): RequestSource {
  const items = Array.from({ length: 30 }, (_, i) => ({
    ...makeItem(`c${i + 1}`, 'alice'),
    createdAt: new Date(Date.UTC(2026, 5, 1) - i * 60_000).toISOString(),
  }));
  return {
    id: 'crowdflix',
    label: 'Crowdflix',
    domain: 'media',
    mediaTypes: ['movie'],
    nativeInbox: false,
    isConfigured: () => true,
    listRecent: vi.fn(async (ctx) => items.slice(0, ctx.take)),
  };
}

describe('GET /api/requests/item/:sourceId/:itemId', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(featureIds?: readonly string[], extra: readonly RequestSource[] = []) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'k',
    });
    const database = openDatabase(':memory:');
    db = database;
    const mk = (plexUserId: string, username: string, role: 'user' | 'admin') =>
      upsertUser(database, { plexUserId, username, email: `${username}@example.com`, thumb: null, role });
    const session = (id: number) => createSession(database, { userId: id, ttlDays: 7 }, config.sessionSecret);
    const alice = session(mk('55501', 'alice', 'user').id);
    const bob = session(mk('55502', 'bob', 'user').id);
    const admin = session(mk('55599', 'root', 'admin').id);
    const registry = createRequestSourceRegistry();
    registry.register(fakeSource(featureIds));
    for (const source of extra) registry.register(source);
    app = await buildApp({ config, db: database, requestSources: registry, logger: false, startBackgroundWorkers: false });
    const cookie = (s: { rawToken: string }): string => `${SESSION_COOKIE_NAME}=${s.rawToken}`;
    return {
      app,
      alice: cookie(alice),
      bob: cookie(bob),
      admin: cookie(admin),
      adminCsrf: admin.csrfToken,
    };
  }

  const get = (h: Awaited<ReturnType<typeof setup>>, cookie: string, url: string, extra: Record<string, string> = {}) =>
    h.app.inject({ method: 'GET', url, headers: { cookie, ...extra } });

  it('returns the owner their item, hides it from other users, shows it to admins', async () => {
    const h = await setup();
    const own = await get(h, h.alice, '/api/requests/item/fakeflix/r1');
    expect(own.statusCode).toBe(200);
    expect(RecentRequestItemSchema.parse(own.json())).toMatchObject({ id: 'r1', sourceId: 'fakeflix' });

    expect((await get(h, h.bob, '/api/requests/item/fakeflix/r1')).statusCode).toBe(404);
    expect((await get(h, h.admin, '/api/requests/item/fakeflix/r1')).statusCode).toBe(200);
  });

  it('rejects an unknown source with 400 and an unknown id with 404', async () => {
    const h = await setup();
    expect((await get(h, h.alice, '/api/requests/item/nope/r1')).statusCode).toBe(400);
    expect((await get(h, h.alice, `/api/requests/item/fakeflix/${'x'.repeat(100)}`)).statusCode).toBe(404);
    expect((await get(h, h.alice, '/api/requests/item/fakeflix/missing')).statusCode).toBe(404);
  });

  it('finds a request that is far older than the recent feed window', async () => {
    const h = await setup(undefined, [deepSource(), crowdSource()]);
    // 30 newer items in another source (2026) would push d50 well past the 24-item feed.
    const feed = await get(h, h.alice, '/api/requests/recent');
    expect(feed.statusCode).toBe(200);
    expect((feed.json() as { items: { id: string }[] }).items.some((i) => i.id === 'd50')).toBe(false);
    const res = await get(h, h.alice, '/api/requests/item/deepflix/d50');
    expect(res.statusCode).toBe(200);
    expect(RecentRequestItemSchema.parse(res.json())).toMatchObject({ id: 'd50', sourceId: 'deepflix' });
  });

  it('requires a session', async () => {
    const h = await setup();
    const res = await h.app.inject({ method: 'GET', url: '/api/requests/item/fakeflix/r1' });
    expect(res.statusCode).toBe(401);
  });

  it('404s when the source feature is switched off for the viewer', async () => {
    const h = await setup(['music']);
    expect((await get(h, h.alice, '/api/requests/item/fakeflix/r1')).statusCode).toBe(200);
    const off = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/features/music',
      headers: { cookie: h.admin, [CSRF_HEADER_NAME]: h.adminCsrf },
      payload: { enabled: false },
    });
    expect(off.statusCode).toBe(200);
    const res = await get(h, h.alice, '/api/requests/item/fakeflix/r1', { 'cache-control': 'no-cache' });
    expect(res.statusCode).toBe(404);
  });
});
