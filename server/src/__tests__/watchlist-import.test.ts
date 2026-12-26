import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  WatchlistResponseSchema,
  type AuthUser,
  type MediaRequestType,
  type WatchlistMutation,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations, upsertUser } from '../db/index.js';
import { hasWatchlistImport } from '../db/watchlistItems.js';
import { createSeerrClient } from '../providers/index.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type CreatedSession,
} from '../security/sessions.js';
import {
  createWatchlistImportRegistry,
  createWatchlistSourceRegistry,
  WatchlistAccessLostError,
  type WatchlistAdapter,
  type WatchlistEntry,
  type WatchlistImportRegistry,
  type WatchlistImportSource,
  type WatchlistSourceRegistry,
} from '../services/watchlist/index.js';

interface Identity {
  readonly user: AuthUser;
  readonly cookie: string;
  readonly csrf: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly alice: Identity;
  readonly bob: Identity;
  readonly carol: Identity;
}

let apps: FastifyInstance[] = [];
let callCount = 0;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('network access is not allowed in tests');
    }),
  );
});

afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function identityOf(user: AuthUser, session: CreatedSession): Identity {
  return {
    user,
    cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    csrf: session.csrfToken,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function setup(options: {
  readonly db?: Database.Database;
  readonly watchlistSources?: WatchlistSourceRegistry;
  readonly watchlistImports?: WatchlistImportRegistry;
  readonly seerrFetch?: typeof fetch;
} = {}): Promise<Harness> {
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    ...(options.seerrFetch
      ? { SEERR_URL: 'http://192.168.1.10:5055', SEERR_API_KEY: 'seerr-secret-key' }
      : {}),
  });
  const db = options.db ?? openDatabase(':memory:');
  const alice = upsertUser(db, {
    plexUserId: '55501',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const bob = upsertUser(db, {
    plexUserId: '55502',
    username: 'bob',
    email: 'bob@example.com',
    thumb: null,
    role: 'user',
  });
  const carol = upsertUser(db, {
    plexUserId: '55503',
    username: 'carol',
    email: 'carol@example.com',
    thumb: null,
    role: 'user',
  });
  const app = await buildApp({
    config,
    db,
    logger: false,
    startBackgroundWorkers: false,
    ...(options.watchlistSources !== undefined
      ? { watchlistSources: options.watchlistSources }
      : {}),
    ...(options.watchlistImports !== undefined
      ? { watchlistImports: options.watchlistImports }
      : {}),
    ...(options.seerrFetch !== undefined
      ? { seerr: createSeerrClient({ config, fetchImpl: options.seerrFetch }) }
      : {}),
  });
  apps.push(app);
  return {
    app,
    db,
    alice: identityOf(
      alice,
      createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret),
    ),
    bob: identityOf(
      bob,
      createSession(db, { userId: bob.id, ttlDays: 7 }, config.sessionSecret),
    ),
    carol: identityOf(
      carol,
      createSession(db, { userId: carol.id, ttlDays: 7 }, config.sessionSecret),
    ),
  };
}

async function call(
  h: Harness,
  who: 'alice' | 'bob' | 'carol',
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const id = h[who];
  const res = await h.app.inject({
    method,
    url,
    remoteAddress: `10.5.${Math.floor(callCount / 250)}.${(callCount += 1) % 250}`,
    headers: { cookie: id.cookie, [CSRF_HEADER_NAME]: id.csrf },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = res.json();
    if (typeof parsed === 'object' && parsed !== null) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = {};
  }
  return { status: res.statusCode, body };
}

describe('migration 061_watchlist_imports and import registry', () => {
  it('creates watchlist_imports on migration and cascades user deletes', () => {
    const db = openDatabase(':memory:');
    db.exec('DROP TABLE watchlist_imports; DELETE FROM schema_migrations WHERE version = 61;');
    expect(
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'watchlist_imports'").get(),
    ).toBeUndefined();

    runMigrations(db);
    const cols = db
      .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('watchlist_imports')")
      .all();
    expect(cols.map((c) => c.name)).toEqual(['user_id', 'source_id', 'imported_at', 'item_count']);

    const user = upsertUser(db, {
      plexUserId: 'plex-temp',
      username: 'temp',
      email: null,
      thumb: null,
      role: 'user',
    });
    db.prepare(
      "INSERT INTO watchlist_imports (user_id, source_id, imported_at, item_count) VALUES (?, 'fake-old', '2026-01-01T00:00:00.000Z', 2)",
    ).run(user.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    expect(hasWatchlistImport(db, user.id, 'fake-old')).toBe(false);
    db.close();
  });

  it('validates import source slugs and rejects duplicates', () => {
    const stubSource = (id: string): WatchlistImportSource => ({
      id,
      listForImport: async () => [],
    });

    const registry = createWatchlistImportRegistry();
    expect(() => registry.register(stubSource('INVALID_ID'))).toThrow(
      /Invalid watchlist import source id/,
    );
    registry.register(stubSource('fake-old'));
    expect(() => registry.register(stubSource('fake-old'))).toThrow(/already registered/);
    expect(registry.list().map((s) => s.id)).toEqual(['fake-old']);
  });
});

describe('watchlist one-time import', () => {
  it('imports entries once into the local list, records count, and does not call the source again', async () => {
    const listForImport = vi.fn<WatchlistImportSource['listForImport']>(async () => [
      { mediaType: 'movie', tmdbId: 603, title: 'The Matrix', addedAt: '2026-01-01T00:00:00.000Z' },
      { mediaType: 'tv', tmdbId: 1396, title: 'Breaking Bad', addedAt: null },
    ]);
    const h = await setup({
      watchlistImports: createWatchlistImportRegistry([{ id: 'fake-old', listForImport }]),
    });

    const first = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(first.status).toBe(200);
    const parsedFirst = WatchlistResponseSchema.parse(first.body);
    expect(parsedFirst.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(parsedFirst.totalResults).toBe(2);
    expect(parsedFirst.items.map((i) => ({ id: i.id, title: i.title }))).toEqual(
      expect.arrayContaining([
        { id: 603, title: 'The Matrix' },
        { id: 1396, title: 'Breaking Bad' },
      ]),
    );
    expect(listForImport).toHaveBeenCalledTimes(1);

    const importRow = h.db
      .prepare<[number, string], { item_count: number }>(
        'SELECT item_count FROM watchlist_imports WHERE user_id = ? AND source_id = ?',
      )
      .get(h.alice.user.id, 'fake-old');
    expect(importRow).toEqual({ item_count: 2 });

    const second = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(second.status).toBe(200);
    expect(WatchlistResponseSchema.parse(second.body).totalResults).toBe(2);
    expect(listForImport).toHaveBeenCalledTimes(1);
  });

  it('returns 200 and retries later when an import source throws', async () => {
    let shouldFail = true;
    const listForImport = vi.fn<WatchlistImportSource['listForImport']>(async () => {
      if (shouldFail) {
        throw new Error('Upstream temporary error');
      }
      return [{ mediaType: 'movie', tmdbId: 27205, title: 'Inception', addedAt: null }];
    });
    const h = await setup({
      watchlistImports: createWatchlistImportRegistry([{ id: 'fake-old', listForImport }]),
    });

    const first = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(first.status).toBe(200);
    const parsedFirst = WatchlistResponseSchema.parse(first.body);
    expect(parsedFirst.items).toEqual([]);
    expect(hasWatchlistImport(h.db, h.alice.user.id, 'fake-old')).toBe(false);

    shouldFail = false;
    const second = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(second.status).toBe(200);
    const parsedSecond = WatchlistResponseSchema.parse(second.body);
    expect(parsedSecond.items.map((i) => ({ id: i.id, title: i.title }))).toEqual([
      { id: 27205, title: 'Inception' },
    ]);
    expect(hasWatchlistImport(h.db, h.alice.user.id, 'fake-old')).toBe(true);
    expect(listForImport).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent first GET requests per user so the import source runs once', async () => {
    let releaseImport: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseImport = resolve;
    });
    const listForImport = vi.fn<WatchlistImportSource['listForImport']>(async () => {
      await gate;
      return [
        { mediaType: 'movie', tmdbId: 603, title: 'The Matrix', addedAt: null },
        { mediaType: 'movie', tmdbId: 157336, title: 'Interstellar', addedAt: null },
      ];
    });
    const h = await setup({
      watchlistImports: createWatchlistImportRegistry([{ id: 'fake-old', listForImport }]),
    });

    const pending = Promise.all([
      call(h, 'alice', 'GET', '/api/watchlist'),
      call(h, 'alice', 'GET', '/api/watchlist'),
      call(h, 'alice', 'GET', '/api/watchlist'),
    ]);
    // Yield a microtask so all three requests enter prepare().
    await new Promise((resolve) => setTimeout(resolve, 10));
    releaseImport?.();

    const results = await pending;
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(WatchlistResponseSchema.parse(res.body).totalResults).toBe(2);
    }
    expect(listForImport).toHaveBeenCalledTimes(1);
  });
});

describe('watchlist push-up to synced adapter', () => {
  function createSyncedFake(options: {
    readonly allowedUsername: string;
    readonly initial?: WatchlistEntry[];
    readonly failAddTmdbId?: number;
    readonly throwAccessLostOnAdd?: boolean;
    readonly throwAccessLostOnList?: boolean;
  }): {
    readonly adapter: WatchlistAdapter;
    readonly items: WatchlistEntry[];
    readonly addedOrder: number[];
  } {
    const items: WatchlistEntry[] = [...(options.initial ?? [])];
    const addedOrder: number[] = [];
    const adapter: WatchlistAdapter = {
      id: 'fake-sync',
      label: 'Fake Sync',
      synced: true,
      isAvailableFor: async (user) => user.username === options.allowedUsername,
      list: async () => {
        if (options.throwAccessLostOnList) {
          throw new WatchlistAccessLostError('fake-sync', 'Revoked token');
        }
        return [...items];
      },
      add: async (_user, input: WatchlistMutation) => {
        if (options.throwAccessLostOnAdd) {
          throw new WatchlistAccessLostError('fake-sync', 'Revoked token');
        }
        if (options.failAddTmdbId !== undefined && input.tmdbId === options.failAddTmdbId) {
          throw new Error('Temporary add failure');
        }
        addedOrder.push(input.tmdbId);
        if (!items.some((e) => e.mediaType === input.mediaType && e.tmdbId === input.tmdbId)) {
          items.unshift({
            mediaType: input.mediaType,
            tmdbId: input.tmdbId,
            title: input.title ?? null,
            addedAt: new Date().toISOString(),
          });
        }
      },
      remove: async (
        _user,
        input: { readonly mediaType: MediaRequestType; readonly tmdbId: number },
      ) => {
        const idx = items.findIndex(
          (e) => e.mediaType === input.mediaType && e.tmdbId === input.tmdbId,
        );
        if (idx >= 0) {
          items.splice(idx, 1);
        }
      },
    };
    return { adapter, items, addedOrder };
  }

  it('pushes local rows oldest-first into a synced adapter and empties the local table for that user', async () => {
    const fake = createSyncedFake({
      allowedUsername: 'alice',
      initial: [
        { mediaType: 'movie', tmdbId: 27205, title: 'Inception', addedAt: '2026-02-01T00:00:00.000Z' },
      ],
    });
    const h = await setup({
      watchlistSources: createWatchlistSourceRegistry([fake.adapter]),
      watchlistImports: createWatchlistImportRegistry(),
    });

    // Seed two local items for Alice (older first, newer second) and one for Bob.
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-01-01T00:00:00.000Z')",
      )
      .run(h.alice.user.id);
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'tv', 1396, 'Breaking Bad', '2026-01-05T00:00:00.000Z')",
      )
      .run(h.alice.user.id);
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 155, 'The Dark Knight', '2026-01-02T00:00:00.000Z')",
      )
      .run(h.bob.user.id);

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'fake-sync', label: 'Fake Sync', synced: true });
    expect(parsed.items.map((i) => i.id)).toEqual([1396, 603, 27205]);
    expect(fake.addedOrder).toEqual([603, 1396]);

    // Alice's local table is now empty; Bob's row is untouched.
    const aliceLocal = h.db
      .prepare<[number], { n: number }>(
        'SELECT COUNT(*) AS n FROM watchlist_items WHERE user_id = ?',
      )
      .get(h.alice.user.id);
    expect(aliceLocal?.n).toBe(0);
    const bobLocal = h.db
      .prepare<[number], { n: number }>(
        'SELECT COUNT(*) AS n FROM watchlist_items WHERE user_id = ?',
      )
      .get(h.bob.user.id);
    expect(bobLocal?.n).toBe(1);
  });

  it('breaks push-up on plain Error, skips during cooldown, backs off, and retries after cooldown expires', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T10:00:00.000Z'));

    let shouldFail = true;
    const syncedItems: WatchlistEntry[] = [];
    const addSpy = vi.fn<WatchlistAdapter['add']>(async (_user, input) => {
      if (shouldFail) {
        throw new Error('Upstream 503');
      }
      if (!syncedItems.some((e) => e.mediaType === input.mediaType && e.tmdbId === input.tmdbId)) {
        syncedItems.unshift({
          mediaType: input.mediaType,
          tmdbId: input.tmdbId,
          title: input.title ?? null,
          addedAt: new Date().toISOString(),
        });
      }
    });
    const adapter: WatchlistAdapter = {
      id: 'fake-sync',
      label: 'Fake Sync',
      synced: true,
      isAvailableFor: async (user) => user.username === 'alice',
      list: async () => [...syncedItems],
      add: addSpy,
      remove: async () => undefined,
    };

    const h = await setup({
      watchlistSources: createWatchlistSourceRegistry([adapter]),
      watchlistImports: createWatchlistImportRegistry(),
    });

    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-01-01T00:00:00.000Z')",
      )
      .run(h.alice.user.id);
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'tv', 1396, 'Breaking Bad', '2026-01-02T00:00:00.000Z')",
      )
      .run(h.alice.user.id);
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 155, 'The Dark Knight', '2026-01-03T00:00:00.000Z')",
      )
      .run(h.alice.user.id);

    // First GET fails on item 1 of 3 and breaks immediately (only 1 add call).
    const first = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(first.status).toBe(200);
    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(addSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ username: 'alice' }),
      expect.objectContaining({ tmdbId: 603, mediaType: 'movie' }),
    );
    // Unpushed local items remain visible in GET.
    expect(WatchlistResponseSchema.parse(first.body).items.map((i) => i.id)).toEqual([
      155, 1396, 603,
    ]);

    // Immediate second GET skips push-up entirely (in 60 s cooldown).
    const second = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(second.status).toBe(200);
    expect(addSpy).toHaveBeenCalledTimes(1);

    // After advancing 61 s, push-up is retried and succeeds for all 3 items.
    shouldFail = false;
    vi.setSystemTime(new Date('2026-03-01T10:01:01.000Z'));
    const third = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(third.status).toBe(200);
    expect(addSpy).toHaveBeenCalledTimes(4);
    expect(WatchlistResponseSchema.parse(third.body).items.map((i) => i.id)).toEqual([
      155, 1396, 603,
    ]);

    const remaining = h.db
      .prepare<[number], { tmdb_id: number }>(
        'SELECT tmdb_id FROM watchlist_items WHERE user_id = ?',
      )
      .all(h.alice.user.id);
    expect(remaining).toEqual([]);
  });

  it('stops pushing and falls back to local without removing local items on WatchlistAccessLostError', async () => {
    const fake = createSyncedFake({
      allowedUsername: 'alice',
      throwAccessLostOnAdd: true,
      throwAccessLostOnList: true,
    });
    const h = await setup({
      watchlistSources: createWatchlistSourceRegistry([fake.adapter]),
      watchlistImports: createWatchlistImportRegistry(),
    });

    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-01-01T00:00:00.000Z')",
      )
      .run(h.alice.user.id);
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'tv', 1396, 'Breaking Bad', '2026-01-02T00:00:00.000Z')",
      )
      .run(h.alice.user.id);

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(parsed.items.map((i) => i.id)).toEqual([1396, 603]);

    const remaining = h.db
      .prepare<[number], { tmdb_id: number }>(
        'SELECT tmdb_id FROM watchlist_items WHERE user_id = ? ORDER BY tmdb_id ASC',
      )
      .all(h.alice.user.id);
    expect(remaining.map((r) => r.tmdb_id)).toEqual([603, 1396]);
  });
});

describe('Seerr watchlist import source', () => {
  const seerrUsers = {
    results: [
      { id: 7, plexId: '55501', plexUsername: 'alice' },
      { id: 9, plexId: '55502', plexUsername: 'bob' },
    ],
  };

  function makePageEntries(from: number, count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: from + i,
      title: `Movie ${from + i}`,
      mediaType: 'movie',
      tmdbId: from + i,
    }));
  }

  it('imports all entries across 2 pages (no 30-item cap) for a linked Seerr user', async () => {
    const pages: string[] = [];
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/discover/watchlist')) {
        const page = new URL(url).searchParams.get('page') ?? '1';
        pages.push(page);
        const results = page === '1' ? makePageEntries(1, 20) : makePageEntries(21, 15);
        return json({ page: Number(page), totalPages: 2, totalResults: 35, results });
      }
      const match = /\/api\/v1\/(movie|tv)\/(\d+)$/.exec(url);
      if (match) {
        const id = Number(match[2]);
        return json({
          id,
          title: `Movie ${id}`,
          overview: '',
          releaseDate: '2020-01-01',
          posterPath: null,
          voteAverage: 7.0,
          mediaInfo: { status: 1 },
        });
      }
      return new Response('nf', { status: 404 });
    });

    const h = await setup({ seerrFetch });

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(parsed.totalResults).toBe(35);
    expect(parsed.items).toHaveLength(35);
    expect(pages).toEqual(['1', '2']);

    const importRow = h.db
      .prepare<[number, string], { item_count: number }>(
        'SELECT item_count FROM watchlist_imports WHERE user_id = ? AND source_id = ?',
      )
      .get(h.alice.user.id, 'seerr');
    expect(importRow).toEqual({ item_count: 35 });

    // Second GET does not re-fetch Seerr's watchlist.
    pages.length = 0;
    const second = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(second.status).toBe(200);
    expect(pages).toEqual([]);
  });

  it('records count 0 and imports nothing for an unlinked user', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      return new Response('nf', { status: 404 });
    });

    const h = await setup({ seerrFetch });

    const res = await call(h, 'carol', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.items).toEqual([]);
    expect(parsed.totalResults).toBe(0);

    const importRow = h.db
      .prepare<[number, string], { item_count: number }>(
        'SELECT item_count FROM watchlist_imports WHERE user_id = ? AND source_id = ?',
      )
      .get(h.carol.user.id, 'seerr');
    expect(importRow).toEqual({ item_count: 0 });

    const urls = seerrFetch.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('/discover/watchlist'))).toBe(false);
  });

  it('scopes listWatchlistEntries per user via X-API-User, deduplicates entries, stops on single page, and returns [] when unconfigured', async () => {
    const watchlistCalls: { user: string | undefined; page: string | null }[] = [];
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/discover/watchlist')) {
        const headers = init?.headers as Record<string, string> | undefined;
        const user = headers?.['X-API-User'];
        const page = new URL(url).searchParams.get('page');
        watchlistCalls.push({ user, page });
        const results =
          user === '7'
            ? [
                { id: 1, title: 'The Matrix', mediaType: 'movie', tmdbId: 603 },
                { id: 2, title: 'Dup Matrix', mediaType: 'movie', tmdbId: 603 },
                { id: 3, title: 'Breaking Bad', mediaType: 'tv', tmdbId: 1396 },
              ]
            : [{ id: 4, title: 'The Dark Knight', mediaType: 'movie', tmdbId: 155 }];
        return json({ page: 1, totalPages: 1, totalResults: results.length, results });
      }
      return new Response('nf', { status: 404 });
    });

    const configuredClient = createSeerrClient({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SEERR_URL: 'http://192.168.1.10:5055',
        SEERR_API_KEY: 'seerr-secret-key',
      }),
      fetchImpl: seerrFetch,
    });

    const db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bob = upsertUser(db, {
      plexUserId: '55502',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    const aliceEntries = await configuredClient.listWatchlistEntries(alice);
    expect(aliceEntries).toEqual([
      { mediaType: 'movie', tmdbId: 603, title: 'The Matrix' },
      { mediaType: 'tv', tmdbId: 1396, title: 'Breaking Bad' },
    ]);
    const bobEntries = await configuredClient.listWatchlistEntries(bob);
    expect(bobEntries).toEqual([{ mediaType: 'movie', tmdbId: 155, title: 'The Dark Knight' }]);
    expect(watchlistCalls).toEqual([
      { user: '7', page: '1' },
      { user: '9', page: '1' },
    ]);

    const unconfiguredFetch = vi.fn<typeof fetch>();
    const unconfiguredClient = createSeerrClient({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SEERR_URL: '',
        SEERR_API_KEY: '',
      }),
      fetchImpl: unconfiguredFetch,
    });
    expect(await unconfiguredClient.listWatchlistEntries(alice)).toEqual([]);
    expect(unconfiguredFetch).not.toHaveBeenCalled();
    db.close();
  });

  it('does not record an import row while Seerr is unconfigured and imports in source order once Seerr is configured later', async () => {
    const db = openDatabase(':memory:');
    const firstHarness = await setup({ db });

    const beforeRes = await call(firstHarness, 'alice', 'GET', '/api/watchlist');
    expect(beforeRes.status).toBe(200);
    expect(WatchlistResponseSchema.parse(beforeRes.body).items).toEqual([]);
    expect(hasWatchlistImport(db, firstHarness.alice.user.id, 'seerr')).toBe(false);

    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/discover/watchlist')) {
        return json({
          page: 1,
          totalPages: 1,
          totalResults: 3,
          results: [
            { id: 1, title: 'First Item', mediaType: 'movie', tmdbId: 10 },
            { id: 2, title: 'Second Item', mediaType: 'movie', tmdbId: 900 },
            { id: 3, title: 'Third Item', mediaType: 'movie', tmdbId: 50 },
          ],
        });
      }
      return new Response('nf', { status: 404 });
    });

    const secondHarness = await setup({ db, seerrFetch });
    const afterRes = await call(secondHarness, 'alice', 'GET', '/api/watchlist');
    expect(afterRes.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(afterRes.body);
    // Source order preserved via importedAt - i ms timestamps.
    expect(parsed.items.map((i) => i.id)).toEqual([10, 900, 50]);
    expect(hasWatchlistImport(db, secondHarness.alice.user.id, 'seerr')).toBe(true);
  });

  it('does not record an import row when Seerr users endpoint returns 500 and imports on the next request once Seerr recovers', async () => {
    let usersEndpointDown = true;
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        if (usersEndpointDown) {
          return new Response('Internal Server Error', { status: 500 });
        }
        return json(seerrUsers);
      }
      if (url.includes('/api/v1/discover/watchlist')) {
        return json({
          page: 1,
          totalPages: 1,
          totalResults: 1,
          results: [{ id: 1, title: 'The Matrix', mediaType: 'movie', tmdbId: 603 }],
        });
      }
      return new Response('nf', { status: 404 });
    });

    const h = await setup({ seerrFetch });

    const duringOutage = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(duringOutage.status).toBe(200);
    expect(WatchlistResponseSchema.parse(duringOutage.body).items).toEqual([]);
    expect(hasWatchlistImport(h.db, h.alice.user.id, 'seerr')).toBe(false);

    usersEndpointDown = false;
    const afterRecovery = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(afterRecovery.status).toBe(200);
    expect(WatchlistResponseSchema.parse(afterRecovery.body).items.map((i) => i.id)).toEqual([603]);
    expect(hasWatchlistImport(h.db, h.alice.user.id, 'seerr')).toBe(true);
  });
});
