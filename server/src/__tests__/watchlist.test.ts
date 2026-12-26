import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  WatchlistResponseSchema,
  type AuthUser,
  type MediaRequestType,
  type SeerrMediaDetail,
  type WatchlistMutation,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations, upsertUser } from '../db/index.js';
import { resetCorruptValueWarnings } from '../db/corruptData.js';
import { createSeerrClient } from '../providers/index.js';
import { registerWatchlistRoutes } from '../routes/watchlist.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type CreatedSession,
} from '../security/sessions.js';
import {
  createMediaAvailabilityService,
  createMediaAvailabilitySourceRegistry,
} from '../services/mediaAvailability/index.js';
import {
  createMediaBackendRegistry,
  type MediaRequestBackend,
} from '../services/mediaBackends/index.js';
import {
  createLocalWatchlistAdapter,
  createWatchlistImportRegistry,
  createWatchlistService,
  createWatchlistSourceRegistry,
  WatchlistAccessLostError,
  type WatchlistAdapter,
  type WatchlistEntry,
  type WatchlistImportRegistry,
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
  resetCorruptValueWarnings();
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

async function setup(options: {
  readonly db?: Database.Database;
  readonly watchlistSources?: WatchlistSourceRegistry;
  readonly watchlistImports?: WatchlistImportRegistry;
  readonly readOnly?: boolean;
} = {}): Promise<Harness> {
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    ...(options.readOnly ? { READ_ONLY: 'true' } : {}),
  });
  const db = options.db ?? openDatabase(':memory:');
  const alice = upsertUser(db, {
    plexUserId: 'plex-alice',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const bob = upsertUser(db, {
    plexUserId: 'plex-bob',
    username: 'bob',
    email: 'bob@example.com',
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
  };
}

async function call(
  h: Harness,
  who: 'alice' | 'bob',
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }> {
  const id = h[who];
  const res = await h.app.inject({
    method,
    url,
    remoteAddress: `10.4.${Math.floor(callCount / 250)}.${(callCount += 1) % 250}`,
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
  return {
    status: res.statusCode,
    body,
    headers: res.headers as Record<string, unknown>,
  };
}

describe('migration 059_watchlist_items', () => {
  it('creates watchlist_items and its index on a fresh database', () => {
    const db = openDatabase(':memory:');
    const cols = db
      .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('watchlist_items')")
      .all();
    expect(cols.map((c) => c.name)).toEqual([
      'user_id',
      'media_type',
      'tmdb_id',
      'title',
      'added_at',
    ]);
    const idx = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_watchlist_items_user_added'",
      )
      .get();
    expect(idx?.name).toBe('idx_watchlist_items_user_added');
    db.close();
  });

  it('creates watchlist_items on a database at version 58 and cascades user deletes', () => {
    const db = openDatabase(':memory:');
    db.exec('DROP TABLE watchlist_items; DELETE FROM schema_migrations WHERE version = 59;');
    expect(
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'watchlist_items'").get(),
    ).toBeUndefined();

    runMigrations(db);
    const row = db
      .prepare<[], { name: string }>('SELECT name FROM schema_migrations WHERE version = 59')
      .get();
    expect(row?.name).toBe('059_watchlist_items');

    const user = upsertUser(db, {
      plexUserId: 'plex-temp',
      username: 'temp',
      email: null,
      thumb: null,
      role: 'user',
    });
    db.prepare(
      "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-01-01T00:00:00.000Z')",
    ).run(user.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    const remaining = db
      .prepare<[number], { n: number }>(
        'SELECT COUNT(*) AS n FROM watchlist_items WHERE user_id = ?',
      )
      .get(user.id);
    expect(remaining?.n).toBe(0);
    db.close();
  });
});

describe('watchlist source registry', () => {
  it('validates adapter slugs and rejects duplicates', () => {
    const stubAdapter = (id: string): WatchlistAdapter => ({
      id,
      label: id,
      synced: true,
      isAvailableFor: async () => true,
      list: async () => [],
      add: async () => {},
      remove: async () => {},
    });

    const registry = createWatchlistSourceRegistry();
    expect(() => registry.register(stubAdapter('INVALID_ID'))).toThrow(/Invalid watchlist source id/);
    registry.register(stubAdapter('fake-tv'));
    expect(() => registry.register(stubAdapter('fake-tv'))).toThrow(/already registered/);
    expect(registry.list().map((a) => a.id)).toEqual(['fake-tv']);
  });
});

describe('watchlist routes: auth, CSRF, and validation', () => {
  it('rejects unauthenticated requests with 401 and missing/bad CSRF on mutations with 403', async () => {
    const h = await setup();

    expect((await h.app.inject({ method: 'GET', url: '/api/watchlist' })).statusCode).toBe(401);
    expect(
      (
        await h.app.inject({
          method: 'POST',
          url: '/api/watchlist',
          payload: { tmdbId: 603, mediaType: 'movie' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await h.app.inject({ method: 'DELETE', url: '/api/watchlist/603?mediaType=movie' }))
        .statusCode,
    ).toBe(401);

    const postNoCsrf = await h.app.inject({
      method: 'POST',
      url: '/api/watchlist',
      headers: { cookie: h.alice.cookie },
      payload: { tmdbId: 603, mediaType: 'movie' },
    });
    expect(postNoCsrf.statusCode).toBe(403);

    const postBadCsrf = await h.app.inject({
      method: 'POST',
      url: '/api/watchlist',
      headers: { cookie: h.alice.cookie, [CSRF_HEADER_NAME]: 'wrong-token' },
      payload: { tmdbId: 603, mediaType: 'movie' },
    });
    expect(postBadCsrf.statusCode).toBe(403);

    const delNoCsrf = await h.app.inject({
      method: 'DELETE',
      url: '/api/watchlist/603?mediaType=movie',
      headers: { cookie: h.alice.cookie },
    });
    expect(delNoCsrf.statusCode).toBe(403);

    const delBadCsrf = await h.app.inject({
      method: 'DELETE',
      url: '/api/watchlist/603?mediaType=movie',
      headers: { cookie: h.alice.cookie, [CSRF_HEADER_NAME]: 'wrong-token' },
    });
    expect(delBadCsrf.statusCode).toBe(403);
  });

  it('returns 400 on invalid POST bodies and invalid DELETE params/query', async () => {
    const h = await setup();

    for (const badBody of [
      {},
      { tmdbId: 0, mediaType: 'movie' },
      { tmdbId: -5, mediaType: 'movie' },
      { tmdbId: 1.5, mediaType: 'movie' },
      { tmdbId: 603, mediaType: 'book' },
      { tmdbId: 603, mediaType: 'movie', title: '   ' },
      { tmdbId: 603, mediaType: 'movie', extra: true },
    ]) {
      const res = await call(h, 'alice', 'POST', '/api/watchlist', badBody);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid watchlist payload' });
    }

    for (const badDeleteUrl of [
      '/api/watchlist/0?mediaType=movie',
      '/api/watchlist/-1?mediaType=movie',
      '/api/watchlist/abc?mediaType=movie',
      '/api/watchlist/603',
      '/api/watchlist/603?mediaType=anime',
    ]) {
      const res = await call(h, 'alice', 'DELETE', badDeleteUrl);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid watchlist payload' });
    }
  });
});

describe('watchlist local adapter, enrichment fallback, and per-user isolation', () => {
  it('supports POST, newest-first GET with fallback enrichment, idempotent POST/DELETE, and Cache-Control', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T10:00:00.000Z'));

    const h = await setup();

    const first = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 603,
      mediaType: 'movie',
      title: 'The Matrix',
    });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true });

    // Duplicate POST is idempotent (keeps a single row).
    vi.setSystemTime(new Date('2026-03-01T10:02:00.000Z'));
    const dup = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 603,
      mediaType: 'movie',
      title: 'The Matrix Reloaded Title Ignored',
    });
    expect(dup.status).toBe(200);

    // Second item added later appears first; omitted title falls back to "TV #<id>".
    vi.setSystemTime(new Date('2026-03-01T10:05:00.000Z'));
    const second = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 1396,
      mediaType: 'tv',
    });
    expect(second.status).toBe(200);

    const listed = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(listed.status).toBe(200);
    expect(listed.headers['cache-control']).toBe('private, no-store');

    const parsed = WatchlistResponseSchema.parse(listed.body);
    expect(parsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(parsed.totalResults).toBe(2);
    expect(parsed.items).toEqual([
      {
        id: 1396,
        mediaType: 'tv',
        title: 'TV #1396',
        overview: '',
        releaseDate: null,
        posterUrl: null,
        voteAverage: null,
        status: 'unknown',
      },
      {
        id: 603,
        mediaType: 'movie',
        title: 'The Matrix',
        overview: '',
        releaseDate: null,
        posterUrl: null,
        voteAverage: null,
        status: 'unknown',
      },
    ]);

    // Verify only 2 rows in SQLite (duplicate POST did not create a third).
    const countRow = h.db
      .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM watchlist_items WHERE user_id = ?')
      .get(h.alice.user.id);
    expect(countRow?.n).toBe(2);

    // DELETE removes the item; deleting it again is still 200 (idempotent).
    const del1 = await call(h, 'alice', 'DELETE', '/api/watchlist/603?mediaType=movie');
    expect(del1.status).toBe(200);
    expect(del1.body).toEqual({ ok: true });

    const del2 = await call(h, 'alice', 'DELETE', '/api/watchlist/603?mediaType=movie');
    expect(del2.status).toBe(200);
    expect(del2.body).toEqual({ ok: true });

    const afterDelete = WatchlistResponseSchema.parse(
      (await call(h, 'alice', 'GET', '/api/watchlist')).body,
    );
    expect(afterDelete.items.map((i) => i.id)).toEqual([1396]);
    expect(afterDelete.totalResults).toBe(1);
  });

  it('isolates watchlist items per user', async () => {
    const h = await setup();

    expect(
      (
        await call(h, 'alice', 'POST', '/api/watchlist', {
          tmdbId: 603,
          mediaType: 'movie',
          title: 'The Matrix',
        })
      ).status,
    ).toBe(200);

    const bobGet = await call(h, 'bob', 'GET', '/api/watchlist');
    expect(bobGet.status).toBe(200);
    expect(WatchlistResponseSchema.parse(bobGet.body).items).toEqual([]);

    // Bob deleting Alice's tmdbId does not remove Alice's row.
    expect((await call(h, 'bob', 'DELETE', '/api/watchlist/603?mediaType=movie')).status).toBe(200);
    const aliceGet = WatchlistResponseSchema.parse(
      (await call(h, 'alice', 'GET', '/api/watchlist')).body,
    );
    expect(aliceGet.items.map((i) => i.id)).toEqual([603]);
  });

  it('skips corrupt rows in watchlist_items without failing GET /api/watchlist', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await setup();

    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-03-01T10:00:00.000Z')",
      )
      .run(h.alice.user.id);
    // Insert a row with an empty added_at string (allowed by TEXT NOT NULL, rejected by Zod min(1)).
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'tv', 1396, 'Corrupt Timestamp', '')",
      )
      .run(h.alice.user.id);

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.items.map((i) => i.id)).toEqual([603]);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

describe('watchlist registry end-to-end (invariant 7) and access-lost fallback', () => {
  function createFakeAdapter(options: {
    readonly allowedUsername: string;
    readonly entries?: WatchlistEntry[];
    readonly throwAccessLostOnList?: boolean;
    readonly throwUnexpectedOnList?: boolean;
  }): { readonly adapter: WatchlistAdapter; readonly items: WatchlistEntry[] } {
    const items: WatchlistEntry[] = [...(options.entries ?? [])];
    const adapter: WatchlistAdapter = {
      id: 'fake-tv',
      label: 'Fake TV',
      synced: true,
      isAvailableFor: async (user) => user.username === options.allowedUsername,
      list: async () => {
        if (options.throwAccessLostOnList) {
          throw new WatchlistAccessLostError('fake-tv', 'Revoked token');
        }
        if (options.throwUnexpectedOnList) {
          throw new Error('Upstream 500');
        }
        return [...items];
      },
      add: async (_user, input: WatchlistMutation) => {
        if (options.throwAccessLostOnList) {
          throw new WatchlistAccessLostError('fake-tv', 'Revoked token');
        }
        const exists = items.some(
          (e) => e.mediaType === input.mediaType && e.tmdbId === input.tmdbId,
        );
        if (!exists) {
          items.unshift({
            mediaType: input.mediaType,
            tmdbId: input.tmdbId,
            title: input.title ?? null,
            addedAt: new Date().toISOString(),
          });
        }
      },
      remove: async (_user, input: { readonly mediaType: MediaRequestType; readonly tmdbId: number }) => {
        const idx = items.findIndex(
          (e) => e.mediaType === input.mediaType && e.tmdbId === input.tmdbId,
        );
        if (idx >= 0) {
          items.splice(idx, 1);
        }
      },
    };
    return { adapter, items };
  }

  it('routes user A through a registered external adapter while user B stays on local', async () => {
    const fake = createFakeAdapter({
      allowedUsername: 'alice',
      entries: [
        {
          mediaType: 'movie',
          tmdbId: 27205,
          title: 'Inception',
          addedAt: '2026-03-01T12:00:00.000Z',
        },
      ],
    });
    const h = await setup({
      watchlistSources: createWatchlistSourceRegistry([fake.adapter]),
    });

    // Alice GETs from fake-tv.
    const aliceInitial = WatchlistResponseSchema.parse(
      (await call(h, 'alice', 'GET', '/api/watchlist')).body,
    );
    expect(aliceInitial.provider).toEqual({ id: 'fake-tv', label: 'Fake TV', synced: true });
    expect(aliceInitial.items.map((i) => ({ id: i.id, title: i.title }))).toEqual([
      { id: 27205, title: 'Inception' },
    ]);

    // Alice POSTs -> stored in fake, local SQLite table remains empty.
    expect(
      (
        await call(h, 'alice', 'POST', '/api/watchlist', {
          tmdbId: 157336,
          mediaType: 'movie',
          title: 'Interstellar',
        })
      ).status,
    ).toBe(200);
    expect(fake.items.map((i) => i.tmdbId)).toEqual([157336, 27205]);

    const localCount = h.db
      .prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM watchlist_items')
      .get();
    expect(localCount?.n).toBe(0);

    // Alice DELETEs -> removed from fake.
    expect((await call(h, 'alice', 'DELETE', '/api/watchlist/27205?mediaType=movie')).status).toBe(
      200,
    );
    expect(fake.items.map((i) => i.tmdbId)).toEqual([157336]);

    // Bob is not available on fake-tv, so Bob uses local.
    expect(
      (
        await call(h, 'bob', 'POST', '/api/watchlist', {
          tmdbId: 603,
          mediaType: 'movie',
          title: 'The Matrix',
        })
      ).status,
    ).toBe(200);
    const bobGet = WatchlistResponseSchema.parse(
      (await call(h, 'bob', 'GET', '/api/watchlist')).body,
    );
    expect(bobGet.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(bobGet.items.map((i) => ({ id: i.id, title: i.title }))).toEqual([
      { id: 603, title: 'The Matrix' },
    ]);
  });

  it('falls back to local when an external adapter throws WatchlistAccessLostError', async () => {
    const fake = createFakeAdapter({
      allowedUsername: 'alice',
      throwAccessLostOnList: true,
    });
    const h = await setup({
      watchlistSources: createWatchlistSourceRegistry([fake.adapter]),
    });

    // Seed a local item for Alice directly so we see it after fallback.
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-03-01T10:00:00.000Z')",
      )
      .run(h.alice.user.id);

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(parsed.items.map((i) => ({ id: i.id, title: i.title }))).toEqual([
      { id: 603, title: 'The Matrix' },
    ]);
  });

  it('returns 502 on unexpected adapter errors instead of silently falling back', async () => {
    const fake = createFakeAdapter({
      allowedUsername: 'alice',
      throwUnexpectedOnList: true,
    });
    const h = await setup({
      watchlistSources: createWatchlistSourceRegistry([fake.adapter]),
    });

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'Unable to load your watchlist' });
  });
});

describe('watchlist READ_ONLY mode and summary enrichment', () => {
  it('allows GET without DB writes, imports, or push-up when READ_ONLY=true, and returns 409 on POST/DELETE from watchlist routes', async () => {
    const syncedAdd = vi.fn<WatchlistAdapter['add']>(async () => undefined);
    const listForImport = vi.fn(async () => [
      { mediaType: 'movie' as const, tmdbId: 27205, title: 'Inception', addedAt: null },
    ]);
    const syncedAdapter: WatchlistAdapter = {
      id: 'fake-sync',
      label: 'Fake Sync',
      synced: true,
      isAvailableFor: async (user) => user.username === 'alice',
      list: async () => [
        { mediaType: 'movie', tmdbId: 155, title: 'The Dark Knight', addedAt: '2026-03-01T10:00:00.000Z' },
      ],
      add: syncedAdd,
      remove: async () => undefined,
    };

    const db = openDatabase(':memory:');
    const h = await setup({
      db,
      readOnly: true,
      watchlistSources: createWatchlistSourceRegistry([syncedAdapter]),
      watchlistImports: createWatchlistImportRegistry([{ id: 'fake-old', listForImport }]),
    });

    // Seed a local item that would normally be pushed up to fake-sync.
    db.prepare(
      "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-03-01T09:00:00.000Z')",
    ).run(h.alice.user.id);

    const getRes = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(getRes.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(getRes.body);
    expect(parsed.provider.id).toBe('fake-sync');
    expect(parsed.items.map((i) => i.id)).toEqual([155, 603]);
    expect(syncedAdd).not.toHaveBeenCalled();
    expect(listForImport).not.toHaveBeenCalled();

    const localItems = db
      .prepare<[number], { tmdb_id: number }>('SELECT tmdb_id FROM watchlist_items WHERE user_id = ?')
      .all(h.alice.user.id);
    expect(localItems.map((r) => r.tmdb_id)).toEqual([603]);
    const importCount = db
      .prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM watchlist_imports')
      .get();
    expect(importCount?.n).toBe(0);

    // Mount watchlist routes directly with a readOnly service to verify the route's 409 contract.
    const routeApp = Fastify({ logger: false });
    await routeApp.register(cookie);
    apps.push(routeApp);
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const service = createWatchlistService({
      registry: createWatchlistSourceRegistry([syncedAdapter]),
      imports: createWatchlistImportRegistry([{ id: 'fake-old', listForImport }]),
      local: createLocalWatchlistAdapter(db),
      db,
      mediaBackends: createMediaBackendRegistry(),
      mediaAvailability: createMediaAvailabilityService({
        sources: createMediaAvailabilitySourceRegistry(),
        logger: { warn: () => undefined },
      }),
      logger: { warn: () => undefined },
      readOnly: true,
    });
    await registerWatchlistRoutes(routeApp, {
      db,
      watchlist: service,
      sessionSecret: config.sessionSecret,
    });
    const session = createSession(db, { userId: h.alice.user.id, ttlDays: 7 }, config.sessionSecret);
    const headers = {
      cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      [CSRF_HEADER_NAME]: session.csrfToken,
    };

    const postRes = await routeApp.inject({
      method: 'POST',
      url: '/api/watchlist',
      headers,
      payload: { tmdbId: 27205, mediaType: 'movie', title: 'Inception' },
    });
    expect(postRes.statusCode).toBe(409);
    expect(postRes.json()).toEqual({ error: 'Watchlist changes are disabled on this instance' });

    const delRes = await routeApp.inject({
      method: 'DELETE',
      url: '/api/watchlist/603?mediaType=movie',
      headers,
    });
    expect(delRes.statusCode).toBe(409);
    expect(delRes.json()).toEqual({ error: 'Watchlist changes are disabled on this instance' });
    expect(syncedAdd).not.toHaveBeenCalled();
  });

  it('prefers getMediaSummary over getMediaDetail for watchlist enrichment and caches Seerr summaries without fetching recommendations', async () => {
    const db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: 'plex-summary-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    db.prepare(
      "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'Fallback Matrix', '2026-03-01T10:00:00.000Z')",
    ).run(alice.id);

    const sampleDetail: SeerrMediaDetail = {
      id: 603,
      mediaType: 'movie',
      title: 'The Matrix',
      tagline: null,
      overview: 'Welcome to the real world.',
      releaseDate: '1999-03-31',
      runtime: 136,
      voteAverage: 8.2,
      posterUrl: 'https://image.tmdb.org/t/p/w500/matrix.jpg',
      backdropUrl: null,
      genres: ['Sci-Fi'],
      status: 'available',
      status4k: 'unknown',
      releaseStatus: 'Released',
      seasons: [],
      mediaDbId: null,
      trailerUrl: null,
      cast: [],
      recommendations: [],
      collection: null,
    };

    const getMediaSummary = vi.fn(async () => sampleDetail);
    const getMediaDetail = vi.fn(async () => sampleDetail);
    const fakeBackend: MediaRequestBackend = {
      id: 'fake-backend',
      label: 'Fake Backend',
      priority: 1,
      capabilities: { editSeasons: false, request4k: false, cancelOwn: false },
      isConfigured: () => true,
      discover: async () => ({
        configured: true,
        feed: 'trending',
        query: '',
        page: 1,
        totalPages: 1,
        results: [],
      }),
      discoverHome: async () => ({ configured: true, rows: [] }),
      getMediaDetail,
      getMediaSummary,
      createRequest: async () => {
        throw new Error('not used');
      },
      listRequests: async () => ({
        configured: true,
        scope: 'mine',
        totalResults: 0,
        requests: [],
        hasMore: false,
        seerrUrl: null,
      }),
      deleteRequest: async () => ({ ok: true }),
    };

    const mediaBackends = createMediaBackendRegistry();
    mediaBackends.register(fakeBackend);
    const service = createWatchlistService({
      registry: createWatchlistSourceRegistry(),
      imports: createWatchlistImportRegistry(),
      local: createLocalWatchlistAdapter(db),
      db,
      mediaBackends,
      mediaAvailability: createMediaAvailabilityService({
        sources: createMediaAvailabilitySourceRegistry(),
        logger: { warn: () => undefined },
      }),
      logger: { warn: () => undefined },
    });

    const response = await service.list(alice);
    expect(response.items).toHaveLength(1);
    expect(response.items[0]?.title).toBe('The Matrix');
    expect(getMediaSummary).toHaveBeenCalledTimes(1);
    expect(getMediaSummary).toHaveBeenCalledWith('movie', 603);
    expect(getMediaDetail).not.toHaveBeenCalled();

    // Verify Seerr's getMediaSummary fetches only /api/v1/movie/603 (no /recommendations) and caches it.
    const fetchedUrls: string[] = [];
    const seerrFetch = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      return new Response(
        JSON.stringify({
          id: 603,
          title: 'The Matrix',
          overview: 'Welcome to the real world.',
          releaseDate: '1999-03-31',
          voteAverage: 8.2,
          mediaInfo: { status: 5 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const seerr = createSeerrClient({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SEERR_URL: 'http://192.168.1.10:5055',
        SEERR_API_KEY: 'seerr-secret-key',
      }),
      fetchImpl: seerrFetch,
    });
    const first = await seerr.getMediaSummary?.('movie', 603);
    const second = await seerr.getMediaSummary?.('movie', 603);
    expect(first?.title).toBe('The Matrix');
    expect(second?.title).toBe('The Matrix');
    expect(fetchedUrls).toHaveLength(1);
    expect(fetchedUrls[0]).toMatch(/\/api\/v1\/movie\/603$/);
    db.close();
  });
});
