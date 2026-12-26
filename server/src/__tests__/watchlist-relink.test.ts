import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import { WatchlistResponseSchema, type AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import {
  getUserById,
  openDatabase,
  resolveIdentityUser,
  runMigrations,
  upsertUser,
} from '../db/index.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type CreatedSession,
} from '../security/sessions.js';
import { createPlexUserTokenStore } from '../services/plexUserTokens/index.js';
import {
  createWatchlistSourceRegistry,
  WatchlistAccessLostError,
  WatchlistItemUnsupportedError,
  type WatchlistAdapter,
  type WatchlistSourceRegistry,
} from '../services/watchlist/index.js';

const SESSION_SECRET = 'test-session-secret-0123456789abcdef';
const ALICE_PLEX_TOKEN = 'plex-user-secret-token-alice-999';
const PLEX_CLIENT_ID = 'homelobby-test-client-id';

interface Identity {
  readonly user: AuthUser;
  readonly cookie: string;
  readonly csrf: string;
}

interface RecordedRequest {
  readonly url: string;
  readonly method: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly alice: Identity;
  readonly bob: Identity;
  readonly charlie: Identity;
  readonly requests: RecordedRequest[];
  readonly logLines: string[];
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
  vi.unstubAllGlobals();
});

function identityOf(user: AuthUser, session: CreatedSession): Identity {
  return {
    user,
    cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    csrf: session.csrfToken,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createNonPlexUser(db: Database.Database, username: string): AuthUser {
  const result = resolveIdentityUser(
    db,
    {
      provider: 'oidc',
      externalId: `oidc-${username}`,
      username,
      email: `${username}@example.com`,
      emailVerified: true,
      thumb: null,
      role: 'user',
    },
    { autoRegister: true, matchByVerifiedEmail: false },
  );
  if (result.status !== 'ok') {
    throw new Error(`Expected non-Plex user creation to succeed, got ${result.status}`);
  }
  const user = getUserById(db, result.userId);
  if (!user) {
    throw new Error(`Expected created user ${result.userId} to exist`);
  }
  return user;
}

async function setup(options: {
  readonly plexConfigured?: boolean;
  readonly seedAliceToken?: boolean;
  readonly captureLogs?: boolean;
  readonly onPlexFetch?: (req: RecordedRequest) => Response | Promise<Response>;
  readonly watchlistSources?: WatchlistSourceRegistry;
} = {}): Promise<Harness> {
  const plexConfigured = options.plexConfigured ?? true;
  const seedAliceToken = options.seedAliceToken ?? true;
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SESSION_SECRET,
    PLEX_CLIENT_IDENTIFIER: PLEX_CLIENT_ID,
    ...(plexConfigured
      ? {
          PLEX_SERVER_URL: 'http://plex.local:32400',
          PLEX_SERVER_TOKEN: 'server-token-secret',
        }
      : {}),
  });
  const db = openDatabase(':memory:');
  const alice = upsertUser(db, {
    plexUserId: 'plex-alice-101',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const bob = upsertUser(db, {
    plexUserId: 'plex-bob-202',
    username: 'bob',
    email: 'bob@example.com',
    thumb: null,
    role: 'user',
  });
  const charlie = createNonPlexUser(db, 'charlie');

  if (seedAliceToken) {
    const tokenStore = createPlexUserTokenStore({
      sessionSecret: config.sessionSecret,
      logger: { warn: () => undefined },
    });
    tokenStore.stashPending('plex-alice-101', ALICE_PLEX_TOKEN);
    tokenStore.commitPending(db, alice);
  }

  const requests: RecordedRequest[] = [];
  const logLines: string[] = [];

  const plexWatchlistFetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const req: RecordedRequest = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
    };
    requests.push(req);
    if (options.onPlexFetch) {
      return await options.onPlexFetch(req);
    }
    return jsonResponse({ MediaContainer: { totalSize: 0, size: 0, Metadata: [] } });
  };

  const app = await buildApp({
    config,
    db,
    logger: options.captureLogs ?? false,
    ...(options.captureLogs ? { logStream: { write: (line) => logLines.push(line) } } : {}),
    startBackgroundWorkers: false,
    plexWatchlistFetch,
    ...(options.watchlistSources !== undefined
      ? { watchlistSources: options.watchlistSources }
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
    charlie: identityOf(
      charlie,
      createSession(db, { userId: charlie.id, ttlDays: 7 }, config.sessionSecret),
    ),
    requests,
    logLines,
  };
}

async function call(
  h: Harness,
  who: 'alice' | 'bob' | 'charlie',
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const id = h[who];
  const res = await h.app.inject({
    method,
    url,
    remoteAddress: `10.6.${Math.floor(callCount / 250)}.${(callCount += 1) % 250}`,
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

describe('watchlist relink signal', () => {
  it('reports relink: { label: "Plex" } only for a Plex user without a token when Plex is configured', async () => {
    const h = await setup({ plexConfigured: true, seedAliceToken: true });

    // Plex user without token -> local provider + relink prompt.
    const bobRes = await call(h, 'bob', 'GET', '/api/watchlist');
    expect(bobRes.status).toBe(200);
    const bobParsed = WatchlistResponseSchema.parse(bobRes.body);
    expect(bobParsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(bobParsed.relink).toEqual({ label: 'Plex' });

    // Plex user with token -> plex provider + relink null.
    const aliceRes = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(aliceRes.status).toBe(200);
    const aliceParsed = WatchlistResponseSchema.parse(aliceRes.body);
    expect(aliceParsed.provider).toEqual({ id: 'plex', label: 'Plex', synced: true });
    expect(aliceParsed.relink).toBeNull();

    // Non-Plex user -> local provider + relink null.
    const charlieRes = await call(h, 'charlie', 'GET', '/api/watchlist');
    expect(charlieRes.status).toBe(200);
    const charlieParsed = WatchlistResponseSchema.parse(charlieRes.body);
    expect(charlieParsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(charlieParsed.relink).toBeNull();

    // Plex not configured -> relink null even for a Plex user without a token.
    const hUnconfigured = await setup({ plexConfigured: false, seedAliceToken: false });
    const unconfRes = await call(hUnconfigured, 'bob', 'GET', '/api/watchlist');
    expect(unconfRes.status).toBe(200);
    const unconfParsed = WatchlistResponseSchema.parse(unconfRes.body);
    expect(unconfParsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(unconfParsed.relink).toBeNull();
  });

  it('reports relink: { label: "Plex" } on the same request after a 401 removes the stored token', async () => {
    const h = await setup({
      plexConfigured: true,
      seedAliceToken: true,
      onPlexFetch: () => new Response(null, { status: 401 }),
    });

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(parsed.relink).toEqual({ label: 'Plex' });
  });

  it('treats a failing needsRelinkFor check as false and logs a warning', async () => {
    const throwingAdapter: WatchlistAdapter = {
      id: 'broken-sync',
      label: 'Broken Sync',
      synced: true,
      isAvailableFor: async () => false,
      needsRelinkFor: async () => {
        throw new Error('Relink check boom');
      },
      list: async () => [],
      add: async () => {},
      remove: async () => {},
    };
    const h = await setup({
      captureLogs: true,
      watchlistSources: createWatchlistSourceRegistry([throwingAdapter]),
    });

    const res = await call(h, 'bob', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    expect(WatchlistResponseSchema.parse(res.body).relink).toBeNull();
    expect(h.logLines.some((line) => line.includes('Relink check boom'))).toBe(true);
  });

  it('returns 409 relink_required on DELETE when a synced adapter throws WatchlistAccessLostError and still deletes any local row', async () => {
    const revokingAdapter: WatchlistAdapter = {
      id: 'fake-sync',
      label: 'Fake Sync',
      synced: true,
      isAvailableFor: async (user) => user.username === 'alice',
      list: async () => [],
      add: async () => {
        throw new WatchlistItemUnsupportedError('fake-sync', 'Fake Sync');
      },
      remove: async () => {
        throw new WatchlistAccessLostError('fake-sync', 'Revoked token');
      },
    };
    const h = await setup({
      watchlistSources: createWatchlistSourceRegistry([revokingAdapter]),
    });

    // Seed a matching local row that stays local across prepare() so adapter.remove() runs directly.
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-03-01T10:00:00.000Z')",
      )
      .run(h.alice.user.id);

    const res = await call(h, 'alice', 'DELETE', '/api/watchlist/603?mediaType=movie');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: 'Sign in with Fake Sync again to change your watchlist',
      code: 'relink_required',
    });

    const remaining = h.db
      .prepare<[number], { tmdb_id: number }>('SELECT tmdb_id FROM watchlist_items WHERE user_id = ?')
      .all(h.alice.user.id);
    expect(remaining).toEqual([]);
  });
});

describe('migration 062_plex_resign_in', () => {
  it('deletes sessions only for Plex users who have no stored plex_user_tokens row', () => {
    const db = openDatabase(':memory:');
    db.exec('DELETE FROM schema_migrations WHERE version = 62;');

    // User A: Plex user without token
    const userA = upsertUser(db, {
      plexUserId: 'plex-user-a',
      username: 'userA',
      email: 'a@example.com',
      thumb: null,
      role: 'user',
    });
    // User B: Plex user with token
    const userB = upsertUser(db, {
      plexUserId: 'plex-user-b',
      username: 'userB',
      email: 'b@example.com',
      thumb: null,
      role: 'user',
    });
    const tokenStore = createPlexUserTokenStore({
      sessionSecret: SESSION_SECRET,
      logger: { warn: () => undefined },
    });
    tokenStore.stashPending('plex-user-b', 'plex-token-user-b');
    tokenStore.commitPending(db, userB);

    // User C: non-Plex user
    const userC = createNonPlexUser(db, 'userC');

    createSession(db, { userId: userA.id, ttlDays: 7 }, SESSION_SECRET);
    createSession(db, { userId: userB.id, ttlDays: 7 }, SESSION_SECRET);
    createSession(db, { userId: userC.id, ttlDays: 7 }, SESSION_SECRET);

    runMigrations(db);

    const sessionCount = (userId: number): number => {
      const row = db
        .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?')
        .get(userId);
      return row?.n ?? 0;
    };

    expect(sessionCount(userA.id)).toBe(0);
    expect(sessionCount(userB.id)).toBe(1);
    expect(sessionCount(userC.id)).toBe(1);
    db.close();
  });
});

describe('Plex adapter hardening: unsupported titles, negative cache, and network failure logging', () => {
  it('returns 422 on POST for an unindexed title, keeps local item on push-up, and caches the miss across GETs', async () => {
    const h = await setup({
      plexConfigured: true,
      seedAliceToken: true,
      onPlexFetch: (req) => {
        if (req.url.startsWith('https://metadata.provider.plex.tv/library/metadata/matches')) {
          return jsonResponse({ MediaContainer: { Metadata: [] } });
        }
        return jsonResponse({ MediaContainer: { totalSize: 0, size: 0, Metadata: [] } });
      },
    });

    // POST for a title Plex does not know -> 422 with adapter label.
    const postRes = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 888881,
      mediaType: 'movie',
      title: 'Unindexed Movie',
    });
    expect(postRes.status).toBe(422);
    expect(postRes.body).toEqual({ error: "This title can't be added to your Plex watchlist" });

    // A second POST for the same title hits the negative cache (no new lookup call).
    const postRes2 = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 888881,
      mediaType: 'movie',
    });
    expect(postRes2.status).toBe(422);
    const lookupCountAfterPost = h.requests.filter((r) =>
      r.url.includes('/library/metadata/matches'),
    ).length;
    expect(lookupCountAfterPost).toBe(1);

    // Seed a different local item that Plex also doesn't know, and trigger push-up via GET.
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 888882, 'Local Unindexed', '2026-03-01T10:00:00.000Z')",
      )
      .run(h.alice.user.id);

    const firstGet = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(firstGet.status).toBe(200);
    // Unsupported local leftover is visible in GET for the synced user.
    const firstParsed = WatchlistResponseSchema.parse(firstGet.body);
    expect(firstParsed.provider.id).toBe('plex');
    expect(firstParsed.items.map((i) => i.id)).toEqual([888882]);

    // Local item is kept in SQLite.
    const remaining = h.db
      .prepare<[number], { tmdb_id: number }>(
        'SELECT tmdb_id FROM watchlist_items WHERE user_id = ?',
      )
      .all(h.alice.user.id);
    expect(remaining.map((r) => r.tmdb_id)).toEqual([888882]);

    const lookupsAfterFirstGet = h.requests.filter((r) =>
      r.url.includes('tmdb://888882'),
    ).length;
    expect(lookupsAfterFirstGet).toBe(1);

    // Second GET makes no new lookup call for 888882.
    const secondGet = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(secondGet.status).toBe(200);
    const lookupsAfterSecondGet = h.requests.filter((r) =>
      r.url.includes('tmdb://888882'),
    ).length;
    expect(lookupsAfterSecondGet).toBe(1);

    // Deleting the unsupported local leftover removes it from SQLite and from GET.
    const delRes = await call(h, 'alice', 'DELETE', '/api/watchlist/888882?mediaType=movie');
    expect(delRes.status).toBe(200);
    expect(delRes.body).toEqual({ ok: true });
    const afterDelLocal = h.db
      .prepare<[number], { tmdb_id: number }>(
        'SELECT tmdb_id FROM watchlist_items WHERE user_id = ?',
      )
      .all(h.alice.user.id);
    expect(afterDelLocal).toEqual([]);
    const thirdGet = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(WatchlistResponseSchema.parse(thirdGet.body).items).toEqual([]);
  });

  it('returns 502 on network failure and logs a warn entry with err and no token', async () => {
    const h = await setup({
      plexConfigured: true,
      seedAliceToken: true,
      captureLogs: true,
      onPlexFetch: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:443');
      },
    });

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(502);

    const joinedLogs = h.logLines.join('\n');
    expect(joinedLogs).not.toContain(ALICE_PLEX_TOKEN);

    const hasNetworkWarn = h.logLines.some((line) => {
      try {
        const entry = JSON.parse(line) as Record<string, unknown>;
        return (
          entry['level'] === 40 &&
          entry['adapter'] === 'plex' &&
          typeof entry['err'] === 'string' &&
          entry['err'].includes('ECONNREFUSED')
        );
      } catch {
        return false;
      }
    });
    expect(hasNetworkWarn).toBe(true);
  });
});
