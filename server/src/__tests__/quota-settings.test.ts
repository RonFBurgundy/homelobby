import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminQuotasResponseSchema,
  type AdminQuotaIntegration,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookMetadataClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createDefaultQuotaRegistry } from '../integrations/index.js';
import { createQuotaSettings, recordLocalRequest, QUOTA_OVERRIDES_KEY, UnknownQuotaError } from '../services/quotas/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

interface Who {
  readonly user: AuthUser;
  readonly cookie: string;
  readonly csrf: string;
}

let apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
});

function identity(db: Database.Database, secret: string, plexId: string, role: 'admin' | 'user'): Who {
  const user = upsertUser(db, {
    plexUserId: plexId,
    username: `user-${plexId}`,
    email: null,
    thumb: null,
    role,
  });
  const session = createSession(db, { userId: user.id, ttlDays: 7 }, secret);
  return { user, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly alice: Who;
  readonly admin: Who;
  readonly fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
}

async function setup(
  quotaEnv: Record<string, string>,
  existingDb?: Database.Database,
): Promise<Harness> {
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SHELFMARK_URL: 'http://192.168.1.10:8084',
    SHELFMARK_API_KEY: 'k',
  });
  const db = existingDb ?? openDatabase(':memory:');
  const alice = identity(db, config.sessionSecret, 'alice', 'user');
  const admin = identity(db, config.sessionSecret, 'root', 'admin');
  const fetchMock = vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify({ id: 5 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const app = await buildApp({
    config,
    db,
    logger: false,
    quotaEnv,
    quotaRegistry: createDefaultQuotaRegistry(createTestShared()),
    bookMetadata: createBookMetadataClient({ config, fetchImpl: fetchMock }),
  });
  apps.push(app);
  return { app, db, alice, admin, fetchMock };
}

function put(h: Harness, who: Who | undefined, url: string, payload: unknown, csrf = true) {
  return h.app.inject({
    method: 'PUT',
    url,
    headers: {
      ...(who ? { cookie: who.cookie } : {}),
      ...(who && csrf ? { [CSRF_HEADER_NAME]: who.csrf } : {}),
    },
    payload: payload as object,
  });
}

async function books(h: Harness): Promise<AdminQuotaIntegration> {
  const res = await h.app.inject({
    method: 'GET',
    url: '/api/admin/quotas',
    headers: { cookie: h.admin.cookie },
  });
  expect(res.statusCode).toBe(200);
  const found = AdminQuotasResponseSchema.parse(res.json()).integrations.find(
    (i) => i.integration === 'books',
  );
  if (!found) throw new Error('books missing');
  return found;
}

const kindOf = (i: AdminQuotaIntegration, kind: string) => i.kinds.find((k) => k.kind === kind);

function postBook(h: Harness, title: string) {
  return h.app.inject({
    method: 'POST',
    url: '/api/requests/books',
    headers: { cookie: h.alice.cookie, [CSRF_HEADER_NAME]: h.alice.csrf },
    payload: { kind: 'ebook', externalId: `shelfmark:${title}`, title, authors: ['B'] },
  });
}

function seedBook(h: Harness, _title: string, createdAt: string): void {
  // Quota usage is read from the ledger, which the create route writes.
  recordLocalRequest(h.db, { userId: h.alice.user.id, integration: 'books', kind: 'ebook', createdAt });
}

const stored = (db: Database.Database): string | undefined =>
  db.prepare<[string], { value_json: string }>('SELECT value_json FROM app_settings WHERE key = ?').get(
    QUOTA_OVERRIDES_KEY,
  )?.value_json;

const custom = (value: number | null) => ({ source: 'custom', value });
const daysAgo = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();

describe('admin quota settings', () => {
  it('shows env values with overridden false and keeps enforcement unchanged', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '1', REQUEST_LIMIT_DAYS_BOOKS: '3' });
    const b = await books(h);
    expect(kindOf(b, 'ebook')).toMatchObject({ limit: 1, fallback: 1, overridden: false });
    expect(kindOf(b, 'audiobook')).toMatchObject({ limit: null, fallback: null, overridden: false });
    expect(b).toMatchObject({ days: 3, fallbackDays: 3, daysOverridden: false });
    expect((await postBook(h, 'One')).statusCode).toBe(201);
    expect((await postBook(h, 'Two')).statusCode).toBe(429);
    expect(stored(h.db)).toBeUndefined();
  });

  it('applies a custom limit on the next request without a restart', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '5' });
    const res = await put(h, h.admin, '/api/admin/quotas/books', {
      limits: { ebook: custom(0) },
    });
    expect(res.statusCode).toBe(200);
    expect(kindOf((AdminQuotasResponseSchema.parse(res.json()).integrations[0] as AdminQuotaIntegration), 'ebook'))
      .toMatchObject({ limit: 0, fallback: 5, overridden: true });
    const refused = await postBook(h, 'Nope');
    expect(refused.statusCode).toBe(429);
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it('lets a null override beat a finite env limit', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '1' });
    seedBook(h, 'Already', daysAgo(1));
    expect((await postBook(h, 'Blocked')).statusCode).toBe(429);
    expect(
      (await put(h, h.admin, '/api/admin/quotas/books', { limits: { ebook: custom(null) } })).statusCode,
    ).toBe(200);
    expect(kindOf(await books(h), 'ebook')).toMatchObject({ limit: null, fallback: 1, overridden: true });
    expect((await postBook(h, 'Allowed')).statusCode).toBe(201);
  });

  it('restores the env value and removes the stored entry for source env', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '5' });
    await put(h, h.admin, '/api/admin/quotas/books', {
      days: custom(30),
      limits: { ebook: custom(0) },
    });
    expect(stored(h.db)).toBeDefined();
    const res = await put(h, h.admin, '/api/admin/quotas/books', {
      days: { source: 'env' },
      limits: { ebook: { source: 'env' } },
    });
    expect(res.statusCode).toBe(200);
    expect(kindOf(await books(h), 'ebook')).toMatchObject({ limit: 5, overridden: false });
    expect(await books(h)).toMatchObject({ days: 7, daysOverridden: false });
    expect(stored(h.db)).toBeUndefined();
  });

  it('a custom window changes which past requests count', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '2' });
    seedBook(h, 'Old', daysAgo(10));
    // Default 7-day window: Old is outside it, so only one request counts afterwards.
    expect((await postBook(h, 'First')).statusCode).toBe(201);
    const res = await put(h, h.admin, '/api/admin/quotas/books', { days: custom(30) });
    expect(res.statusCode).toBe(200);
    expect(await books(h)).toMatchObject({ days: 30, fallbackDays: 7, daysOverridden: true });
    // 30-day window: Old and First both count now.
    expect((await postBook(h, 'Second')).statusCode).toBe(429);
  });

  it('patching one kind leaves the other kind and the window alone', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_AUDIOBOOK: '4' });
    await put(h, h.admin, '/api/admin/quotas/books', {
      days: { source: 'custom', value: 20 },
      limits: { audiobook: custom(2) },
    });
    await put(h, h.admin, '/api/admin/quotas/books', { limits: { ebook: custom(9) } });
    const b = await books(h);
    expect(kindOf(b, 'ebook')).toMatchObject({ limit: 9, overridden: true });
    expect(kindOf(b, 'audiobook')).toMatchObject({ limit: 2, fallback: 4, overridden: true });
    expect(b).toMatchObject({ days: 20, daysOverridden: true });
  });

  it('survives rebuilding the app on the same database', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '5' });
    await put(h, h.admin, '/api/admin/quotas/books', { limits: { ebook: custom(null) } });
    await h.app.close();
    apps = apps.filter((a) => a !== h.app);
    const h2 = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '5' }, h.db);
    expect(kindOf(await books(h2), 'ebook')).toMatchObject({ limit: null, fallback: 5, overridden: true });
  });

  it('falls back to env with exactly one warning when the stored row is corrupt', async () => {
    const db = openDatabase(':memory:');
    db.prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      QUOTA_OVERRIDES_KEY,
      '{not json',
      new Date().toISOString(),
    );
    const warn = vi.fn();
    const settings = createQuotaSettings({
      registry: createDefaultQuotaRegistry(createTestShared()),
      envLimits: { limitFor: () => 5, daysFor: () => 7 },
      db,
      logger: { warn },
    });
    expect(settings.limitFor('books', 'ebook')).toBe(5);
    expect(settings.daysFor('books')).toBe(7);
    expect(warn).toHaveBeenCalledTimes(1);
    // The same row through the full app also falls back to env.
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '5' }, db);
    expect(kindOf(await books(h), 'ebook')).toMatchObject({ limit: 5, overridden: false });
  });

  it('requires a session, an admin and a CSRF token', async () => {
    const h = await setup({});
    expect((await h.app.inject({ method: 'GET', url: '/api/admin/quotas' })).statusCode).toBe(401);
    expect(
      (await h.app.inject({ method: 'GET', url: '/api/admin/quotas', headers: { cookie: h.alice.cookie } }))
        .statusCode,
    ).toBe(403);
    const body = { limits: { ebook: custom(1) } };
    expect((await put(h, undefined, '/api/admin/quotas/books', body)).statusCode).toBe(401);
    expect((await put(h, h.alice, '/api/admin/quotas/books', body)).statusCode).toBe(403);
    expect((await put(h, h.admin, '/api/admin/quotas/books', body, false)).statusCode).toBe(403);
    expect(stored(h.db)).toBeUndefined();
  });

  it.each([
    ['negative limit', { limits: { ebook: custom(-1) } }],
    ['fractional limit', { limits: { ebook: custom(1.5) } }],
    ['limit above max', { limits: { ebook: custom(10001) } }],
    ['days 0', { days: { source: 'custom', value: 0 } }],
    ['days 366', { days: { source: 'custom', value: 366 } }],
    ['unknown field', { days: { source: 'env' }, extra: true }],
    ['unknown field in member', { days: { source: 'env', value: 3 } }],
    ['bad kind slug', { limits: { 'Bad Kind': custom(1) } }],
    ['empty body', {}],
  ])('rejects %s with 400 and stores nothing', async (_name, payload) => {
    const h = await setup({});
    const res = await put(h, h.admin, '/api/admin/quotas/books', payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'Invalid quota update' });
    expect(stored(h.db)).toBeUndefined();
  });

  it.each([
    ['unknown integration', '/api/admin/quotas/nothing', { limits: { ebook: custom(1) } }],
    ['unknown kind', '/api/admin/quotas/books', { limits: { nothing: custom(1) } }],
    ['constructor kind', '/api/admin/quotas/books', { limits: { constructor: custom(1) } }],
    ['__proto__ integration', '/api/admin/quotas/__proto__', { days: { source: 'custom', value: 3 } }],
    ['constructor integration', '/api/admin/quotas/constructor', { days: { source: 'custom', value: 3 } }],
  ])('answers 404 for %s and stores nothing', async (_name, url, payload) => {
    const h = await setup({});
    const res = await put(h, h.admin, url, payload);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'Unknown quota' });
    expect(stored(h.db)).toBeUndefined();
  });

  it('refuses a __proto__ key in the body before it reaches the service', async () => {
    const h = await setup({});
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/quotas/books',
      headers: {
        cookie: h.admin.cookie,
        [CSRF_HEADER_NAME]: h.admin.csrf,
        'content-type': 'application/json',
      },
      payload: '{"limits":{"__proto__":{"source":"env"}}}',
    });
    expect(res.statusCode).toBe(400);
    expect(stored(h.db)).toBeUndefined();
  });

  it('treats __proto__ and constructor as unknown names in the service itself', () => {
    const db = openDatabase(':memory:');
    const registry = createDefaultQuotaRegistry(createTestShared());
    const settings = createQuotaSettings({
      registry,
      envLimits: { limitFor: () => null, daysFor: () => 7 },
      db,
    });
    for (const kind of ['__proto__', 'constructor']) {
      const limits = Object.fromEntries([[kind, { source: 'env' as const }]]);
      expect(() => settings.update('books', { limits })).toThrow(UnknownQuotaError);
    }
    expect(() => settings.update('__proto__', { days: { source: 'env' } })).toThrow(UnknownQuotaError);
    expect(settings.limitFor('constructor', 'x')).toBeNull();
    expect(stored(db)).toBeUndefined();
    db.close();
  });

  it('stores nothing for a patch mixing a valid and an unknown kind', async () => {
    const h = await setup({ REQUEST_LIMIT_BOOKS_EBOOK: '5' });
    const res = await put(h, h.admin, '/api/admin/quotas/books', {
      days: { source: 'custom', value: 3 },
      limits: { ebook: custom(0), nothing: custom(1) },
    });
    expect(res.statusCode).toBe(404);
    expect(stored(h.db)).toBeUndefined();
    expect(kindOf(await books(h), 'ebook')).toMatchObject({ limit: 5, overridden: false });
  });
});
