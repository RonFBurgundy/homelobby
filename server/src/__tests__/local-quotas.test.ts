import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { AccountSummaryResponseSchema, type AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookRequest } from '../db/bookRequests.js';
import { createBookMetadataClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createQuotaRegistry,
  createQuotaService,
  ledgerCounter,
  recordLocalRequest,
  resolveQuotaLimits,
  type LocalQuotaDefinition,
} from '../services/quotas/index.js';
import { createDefaultQuotaRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

const NOW = new Date('2026-12-17T12:00:00.000Z');
const daysAgo = (n: number): string => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function makeUser(db: Database.Database, plexId: string, role: 'admin' | 'user' = 'user'): AuthUser {
  return upsertUser(db, {
    plexUserId: plexId,
    username: `user-${plexId}`,
    email: null,
    thumb: null,
    role,
  });
}

function seedBook(
  db: Database.Database,
  user: AuthUser,
  kind: 'ebook' | 'audiobook',
  title: string,
  createdAt: string,
  status: 'pending' | 'rejected' = 'pending',
): void {
  const rec = createBookRequest(db, user, {
    kind,
    externalId: null,
    title,
    authors: ['A'],
    publishYear: null,
    isbn: null,
    coverUrl: null,
    provider: null,
    seriesName: null,
    seriesPosition: null,
    sourceUrl: null,
    note: '',
  });
  db.prepare('UPDATE book_requests SET created_at = ?, status = ? WHERE id = ?').run(
    createdAt,
    status,
    rec.id,
  );
  // Quota usage is read from the ledger, which the create route writes.
  recordLocalRequest(db, { userId: user.id, integration: 'books', kind, createdAt });
}

const fakeDef = (integration: string, kind: string, count: () => number): LocalQuotaDefinition => ({
  integration,
  integrationLabel: 'Comics',
  kind,
  kindLabel: 'Issues',
  countUsed: () => count(),
});

describe('quota registry', () => {
  it('rejects duplicates and bad slugs', () => {
    const registry = createQuotaRegistry();
    registry.register(fakeDef('comics', 'issue', () => 0));
    expect(() => registry.register(fakeDef('comics', 'issue', () => 0))).toThrow(/already/);
    expect(() => registry.register(fakeDef('Bad-Slug', 'issue', () => 0))).toThrow(/slug/);
    expect(() => registry.register(fakeDef('comics', 'has space', () => 0))).toThrow(/slug/);
    expect(registry.get('comics', 'issue')).toBeDefined();
    expect(registry.get('comics', 'nope')).toBeUndefined();
    expect(registry.list()).toHaveLength(1);
  });
});

describe('quota env config', () => {
  it('resolves by convention, treating unset as unlimited and 0 as disabled', () => {
    const registry = createDefaultQuotaRegistry(createTestShared());
    const limits = resolveQuotaLimits(registry, {
      REQUEST_LIMIT_BOOKS_EBOOK: '5',
      REQUEST_LIMIT_BOOKS_AUDIOBOOK: '0',
      REQUEST_LIMIT_DAYS_BOOKS: '14',
      REQUEST_LIMIT_OTHER_THING: '3',
    });
    expect(limits.limitFor('books', 'ebook')).toBe(5);
    expect(limits.limitFor('books', 'audiobook')).toBe(0);
    expect(limits.daysFor('books')).toBe(14);
    expect(limits.limitFor('other', 'thing')).toBeNull();
  });

  it('defaults to unlimited and 7 days when unset or empty', () => {
    const limits = resolveQuotaLimits(createDefaultQuotaRegistry(createTestShared()), { REQUEST_LIMIT_BOOKS_EBOOK: '' });
    expect(limits.limitFor('books', 'ebook')).toBeNull();
    expect(limits.daysFor('books')).toBe(7);
  });

  it('warns and falls back on invalid values without throwing', () => {
    const warn = vi.fn();
    const limits = resolveQuotaLimits(
      createDefaultQuotaRegistry(createTestShared()),
      {
        REQUEST_LIMIT_BOOKS_EBOOK: 'lots',
        REQUEST_LIMIT_BOOKS_AUDIOBOOK: '-2',
        REQUEST_LIMIT_DAYS_BOOKS: '999',
      },
      { warn },
    );
    expect(limits.limitFor('books', 'ebook')).toBeNull();
    expect(limits.limitFor('books', 'audiobook')).toBeNull();
    expect(limits.daysFor('books')).toBe(7);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('lots');
  });
});

describe('quota service with books', () => {
  let db: Database.Database | undefined;
  afterEach(() => {
    db?.close();
    db = undefined;
  });

  function setup(env: Record<string, string>) {
    db = openDatabase(':memory:');
    const registry = createDefaultQuotaRegistry(createTestShared());
    const service = createQuotaService({
      registry,
      limits: resolveQuotaLimits(registry, env),
      db,
      now: () => NOW,
    });
    return { db, service };
  }

  it('allows under the limit and blocks at the limit with a clear message', () => {
    const { db, service } = setup({ REQUEST_LIMIT_BOOKS_EBOOK: '2' });
    const user = makeUser(db, '1');
    seedBook(db, user, 'ebook', 'One', daysAgo(1));
    expect(service.check(user, 'books', 'ebook')).toEqual({ ok: true });
    seedBook(db, user, 'ebook', 'Two', daysAgo(2));
    const blocked = service.check(user, 'books', 'ebook');
    expect(blocked).toEqual({
      ok: false,
      message: 'Request limit reached: 2 ebook requests per 7 days',
    });
    expect(service.getBucket(user, 'books', 'ebook')).toEqual({
      limit: 2,
      days: 7,
      used: 2,
      remaining: 0,
      restricted: true,
    });
    expect(service.check(user, 'books', 'audiobook')).toEqual({ ok: true });
  });

  it('0 disables requests entirely', () => {
    const { db, service } = setup({ REQUEST_LIMIT_BOOKS_AUDIOBOOK: '0' });
    const user = makeUser(db, '1');
    const res = service.check(user, 'books', 'audiobook');
    expect(res.ok).toBe(false);
  });

  it('only counts requests inside the window', () => {
    const { db, service } = setup({ REQUEST_LIMIT_BOOKS_EBOOK: '5', REQUEST_LIMIT_DAYS_BOOKS: '7' });
    const user = makeUser(db, '1');
    const other = makeUser(db, '2');
    seedBook(db, user, 'ebook', 'Old', daysAgo(10));
    seedBook(db, user, 'ebook', 'Recent', daysAgo(3));
    seedBook(db, other, 'ebook', 'Not mine', daysAgo(1));
    const bucket = service.getBucket(user, 'books', 'ebook');
    expect(bucket.used).toBe(1);
    expect(bucket.remaining).toBe(4);
    expect(bucket.restricted).toBe(false);
  });

  it('exempts admins from limits', () => {
    const { db, service } = setup({ REQUEST_LIMIT_BOOKS_EBOOK: '0' });
    const admin = makeUser(db, '9', 'admin');
    expect(service.check(admin, 'books', 'ebook')).toEqual({ ok: true });
    expect(service.getBucket(admin, 'books', 'ebook')).toMatchObject({ limit: null, restricted: false });
  });

  it('throws for unregistered quotas', () => {
    const { db, service } = setup({});
    const user = makeUser(db, '1');
    expect(() => service.check(user, 'nope', 'x')).toThrow(/not registered/);
  });
});

describe('local request ledger', () => {
  it('counts per user, integration, kind and window', () => {
    const db = openDatabase(':memory:');
    const user = makeUser(db, '1');
    const other = makeUser(db, '2');
    recordLocalRequest(db, { userId: user.id, integration: 'comics', kind: 'issue', createdAt: daysAgo(1) });
    recordLocalRequest(db, { userId: user.id, integration: 'comics', kind: 'issue', createdAt: daysAgo(20) });
    recordLocalRequest(db, { userId: user.id, integration: 'comics', kind: 'series', createdAt: daysAgo(1) });
    recordLocalRequest(db, { userId: other.id, integration: 'comics', kind: 'issue', createdAt: daysAgo(1) });

    const registry = createQuotaRegistry();
    registry.register({
      integration: 'comics',
      integrationLabel: 'Comics',
      kind: 'issue',
      kindLabel: 'Issues',
      countUsed: ledgerCounter('comics', 'issue'),
    });
    const service = createQuotaService({
      registry,
      limits: resolveQuotaLimits(registry, { REQUEST_LIMIT_COMICS_ISSUE: '1' }),
      db,
      now: () => NOW,
    });
    expect(service.getBucket(user, 'comics', 'issue').used).toBe(1);
    expect(service.check(user, 'comics', 'issue').ok).toBe(false);
    db.close();
  });
});

describe('quota routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setupApp(
    quotaEnv: Record<string, string>,
    extraDefs: readonly LocalQuotaDefinition[] = [],
    fetchImpl?: typeof fetch,
  ) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SHELFMARK_URL: 'http://192.168.1.10:8084',
      SHELFMARK_API_KEY: 'k',
    });
    db = openDatabase(':memory:');
    const user = makeUser(db, '77');
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const quotaRegistry = createDefaultQuotaRegistry(createTestShared());
    for (const def of extraDefs) quotaRegistry.register(def);
    app = await buildApp({
      config,
      db,
      logger: false,
      quotaEnv,
      quotaRegistry,
      bookMetadata: createBookMetadataClient({ config, fetchImpl }),
    });
    return {
      app,
      db,
      user,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('POST /api/requests/books returns 429 at the limit and never calls Shelfmark', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { app: server, db: database, user, cookieHeader, csrfToken } = await setupApp(
      { REQUEST_LIMIT_BOOKS_EBOOK: '1' },
      [],
      fetchMock,
    );
    seedBook(database, user, 'ebook', 'Already', new Date().toISOString());
    const res = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { kind: 'ebook', externalId: 'shelfmark:1', title: 'Another', authors: ['B'] },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json<{ error: string }>().error).toContain('Request limit reached');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const okShelfmark = (): Response =>
    new Response(JSON.stringify({ id: 5 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const postBook = (
    server: FastifyInstance,
    cookieHeader: string,
    csrfToken: string,
    title: string,
  ) =>
    server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { kind: 'ebook', externalId: `shelfmark:${title}`, title, authors: ['B'] },
    });

  it('still counts a book request after the user deletes it', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okShelfmark());
    const { app: server, db: database, cookieHeader, csrfToken } = await setupApp(
      { REQUEST_LIMIT_BOOKS_EBOOK: '1' },
      [],
      fetchMock,
    );
    const first = await postBook(server, cookieHeader, csrfToken, 'First');
    expect(first.statusCode).toBe(201);
    const id = first.json<{ request: { id: number } }>().request.id;
    // A request forwarded to Shelfmark is cancel-locked; make this one a local record.
    database
      .prepare('UPDATE book_requests SET fulfilment_backend = NULL, fulfilment_ref = NULL WHERE id = ?')
      .run(id);
    const del = await server.inject({
      method: 'DELETE',
      url: `/api/requests/books/${id}`,
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(del.statusCode).toBeLessThan(300);
    expect(database.prepare('SELECT COUNT(*) AS n FROM book_requests').get()).toEqual({ n: 0 });
    const second = await postBook(server, cookieHeader, csrfToken, 'Second');
    expect(second.statusCode).toBe(429);
  });

  it('does not write a ledger row for a 429 or a Shelfmark failure', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('nope', { status: 500 }));
    const { app: server, db: database, cookieHeader, csrfToken } = await setupApp(
      { REQUEST_LIMIT_BOOKS_EBOOK: '3' },
      [],
      fetchMock,
    );
    const res = await postBook(server, cookieHeader, csrfToken, 'Broken');
    expect(res.statusCode).toBe(502);
    expect(database.prepare('SELECT COUNT(*) AS n FROM local_request_ledger').get()).toEqual({ n: 0 });
  });

  it('rejects a second concurrent book POST from the same user', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn<typeof fetch>(async () => {
      await gate;
      return okShelfmark();
    });
    const { app: server, db: database, cookieHeader, csrfToken } = await setupApp(
      { REQUEST_LIMIT_BOOKS_EBOOK: '1' },
      [],
      fetchMock,
    );
    const first = postBook(server, cookieHeader, csrfToken, 'Slow One');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const second = await postBook(server, cookieHeader, csrfToken, 'Slow Two');
    expect(second.statusCode).toBe(429);
    expect(second.json<{ error: string }>().error).toBe('Another request is in progress');
    release();
    expect((await first).statusCode).toBe(201);
    expect(database.prepare('SELECT COUNT(*) AS n FROM book_requests').get()).toEqual({ n: 1 });
    // The guard is released afterwards.
    const third = await postBook(server, cookieHeader, csrfToken, 'Slow Three');
    expect(third.statusCode).toBe(429);
    expect(third.json<{ error: string }>().error).toContain('Request limit reached');
  });

  it('re-checks the quota after the Shelfmark call and creates nothing when it filled up meanwhile', async () => {
    let database: Database.Database | undefined;
    let userId = 0;
    const fetchMock = vi.fn<typeof fetch>(async () => {
      if (database) recordLocalRequest(database, { userId, integration: 'books', kind: 'ebook' });
      return okShelfmark();
    });
    const ctx = await setupApp({ REQUEST_LIMIT_BOOKS_EBOOK: '1' }, [], fetchMock);
    database = ctx.db;
    userId = ctx.user.id;
    const res = await postBook(ctx.app, ctx.cookieHeader, ctx.csrfToken, 'Late');
    expect(res.statusCode).toBe(429);
    expect(database.prepare('SELECT COUNT(*) AS n FROM book_requests').get()).toEqual({ n: 0 });
  });

  it('GET /api/account/summary lists a newly registered integration with no other changes', async () => {
    let used = 2;
    const { app: server, cookieHeader } = await setupApp({ REQUEST_LIMIT_COMICS_ISSUE: '3' }, [
      fakeDef('comics', 'issue', () => used),
    ]);
    used = 3;
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/summary',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const parsed = AccountSummaryResponseSchema.parse(res.json());
    const local = parsed.quotas.filter((q) => q.source === 'local');
    expect(local.map((q) => q.integration)).toEqual(['books', 'comics']);
    const comics = local.find((q) => q.integration === 'comics');
    expect(comics?.label).toBe('Comics');
    expect(comics?.buckets[0]?.bucket).toEqual({
      limit: 3,
      days: 7,
      used: 3,
      remaining: 0,
      restricted: true,
    });
    const books = local.find((q) => q.integration === 'books');
    expect(books?.icon).toBe('book');
    expect(books?.buckets.map((b) => b.kind)).toEqual(['ebook', 'audiobook']);
  });
});
