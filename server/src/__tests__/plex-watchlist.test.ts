import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import { WatchlistResponseSchema, type AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type CreatedSession,
} from '../security/sessions.js';
import { createPlexUserTokenStore } from '../services/plexUserTokens/index.js';
import { createPlexWatchlistAdapter } from '../providers/plexWatchlist.js';
import { WatchlistAccessLostError } from '../services/watchlist/index.js';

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
  readonly headers: Record<string, string>;
  readonly redirect: RequestRedirect | undefined;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly alice: Identity;
  readonly bob: Identity;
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

function normalizeHeaders(headers: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  const h = new Headers(headers);
  h.forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });
  return result;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function setup(options: {
  readonly plexConfigured?: boolean;
  readonly seedAliceToken?: boolean;
  readonly captureLogs?: boolean;
  readonly onPlexFetch?: (req: RecordedRequest) => Response | Promise<Response>;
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
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const req: RecordedRequest = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: normalizeHeaders(init?.headers),
      redirect: init?.redirect,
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
    requests,
    logLines,
  };
}

async function call(
  h: Harness,
  who: 'alice' | 'bob',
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

describe('plex watchlist adapter', () => {
  it('lists movie and show items from plex.tv, skips items without a TMDB guid, and sends token only in header', async () => {
    const h = await setup({
      onPlexFetch: () =>
        jsonResponse({
          MediaContainer: {
            totalSize: 3,
            size: 3,
            Metadata: [
              {
                ratingKey: 'rk-matrix',
                type: 'movie',
                title: 'The Matrix',
                addedAt: 1700000000,
                Guid: [{ id: 'imdb://tt0133093' }, { id: 'tmdb://603' }],
              },
              {
                ratingKey: 'rk-breaking-bad',
                type: 'show',
                title: 'Breaking Bad',
                addedAt: 1700000100,
                Guid: [{ id: 'tvdb://81189' }, { id: 'tmdb://1396' }],
              },
              {
                ratingKey: 'rk-no-tmdb',
                type: 'movie',
                title: 'No TMDB Movie',
                addedAt: 1700000200,
                Guid: [{ id: 'imdb://tt0000001' }],
              },
            ],
          },
        }),
    });

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);

    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'plex', label: 'Plex', synced: true });
    expect(parsed.totalResults).toBe(2);
    expect(parsed.items.map((item) => ({ id: item.id, mediaType: item.mediaType, title: item.title }))).toEqual([
      { id: 603, mediaType: 'movie', title: 'The Matrix' },
      { id: 1396, mediaType: 'tv', title: 'Breaking Bad' },
    ]);

    expect(h.requests).toHaveLength(1);
    const req = h.requests[0];
    expect(req?.method).toBe('GET');
    expect(req?.url).toBe(
      'https://discover.provider.plex.tv/library/sections/watchlist/all?includeGuids=1&X-Plex-Container-Start=0&X-Plex-Container-Size=100',
    );
    expect(req?.url).not.toContain(ALICE_PLEX_TOKEN);
    expect(req?.url.toLowerCase()).not.toContain('x-plex-token');
    expect(req?.headers['x-plex-token']).toBe(ALICE_PLEX_TOKEN);
    expect(req?.headers['accept']).toBe('application/json');
    expect(req?.headers['x-plex-product']).toBe('Home Lobby');
    expect(req?.headers['x-plex-client-identifier']).toBe(PLEX_CLIENT_ID);
    expect(req?.redirect).toBe('manual');
  });

  it('stops after 1 page when the first page already holds >= 60 items (100 items -> 1 list call)', async () => {
    const makePageItems = (startIndex: number, count: number) =>
      Array.from({ length: count }, (_, idx) => {
        const n = startIndex + idx + 1;
        return {
          ratingKey: `rk-${n}`,
          type: 'movie',
          title: `Movie ${n}`,
          addedAt: 1700000000 + n,
          Guid: [{ id: `tmdb://${n}` }],
        };
      });

    const h = await setup({
      onPlexFetch: (req) => {
        const parsedUrl = new URL(req.url);
        const start = Number(parsedUrl.searchParams.get('X-Plex-Container-Start'));
        if (start === 0) {
          return jsonResponse({
            MediaContainer: { totalSize: 150, size: 100, Metadata: makePageItems(0, 100) },
          });
        }
        return jsonResponse({
          MediaContainer: { totalSize: 150, size: 50, Metadata: makePageItems(100, 50) },
        });
      },
    });

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'plex', label: 'Plex', synced: true });
    expect(parsed.totalResults).toBe(100);

    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]?.url).toContain('X-Plex-Container-Start=0&X-Plex-Container-Size=100');
  });

  it('continues paging using totalSize when the first page holds fewer than 60 valid items', async () => {
    const makeMixedPageItems = (startIndex: number, tmdbCount: number, nonTmdbCount: number) => [
      ...Array.from({ length: tmdbCount }, (_, idx) => {
        const n = startIndex + idx + 1;
        return {
          ratingKey: `rk-${n}`,
          type: 'movie',
          title: `Movie ${n}`,
          addedAt: 1700000000 + n,
          Guid: [{ id: `tmdb://${n}` }],
        };
      }),
      ...Array.from({ length: nonTmdbCount }, (_, idx) => ({
        ratingKey: `rk-imdb-${startIndex + idx + 1}`,
        type: 'movie',
        title: `No TMDB ${startIndex + idx + 1}`,
        addedAt: 1700000000,
        Guid: [{ id: `imdb://tt${1000000 + startIndex + idx}` }],
      })),
    ];

    const h = await setup({
      onPlexFetch: (req) => {
        const parsedUrl = new URL(req.url);
        const start = Number(parsedUrl.searchParams.get('X-Plex-Container-Start'));
        if (start === 0) {
          return jsonResponse({
            MediaContainer: { totalSize: 150, size: 100, Metadata: makeMixedPageItems(0, 40, 60) },
          });
        }
        return jsonResponse({
          MediaContainer: { totalSize: 150, size: 50, Metadata: makeMixedPageItems(100, 50, 0) },
        });
      },
    });

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);
    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'plex', label: 'Plex', synced: true });
    expect(parsed.totalResults).toBe(90);

    expect(h.requests).toHaveLength(2);
    expect(h.requests[0]?.url).toContain('X-Plex-Container-Start=0&X-Plex-Container-Size=100');
    expect(h.requests[1]?.url).toContain('X-Plex-Container-Start=100&X-Plex-Container-Size=100');
  });

  it('POST looks up ratingKey via metadata matches, PUTs addToWatchlist, and caches the ratingKey for subsequent adds', async () => {
    const h = await setup({
      onPlexFetch: (req) => {
        if (req.url.startsWith('https://metadata.provider.plex.tv/library/metadata/matches')) {
          return jsonResponse({
            MediaContainer: {
              Metadata: [{ ratingKey: 'rk-matrix-603' }],
            },
          });
        }
        if (req.url.startsWith('https://discover.provider.plex.tv/actions/addToWatchlist')) {
          return new Response(null, { status: 200 });
        }
        return new Response(null, { status: 404 });
      },
    });

    const first = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 603,
      mediaType: 'movie',
      title: 'The Matrix',
    });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true });

    expect(h.requests).toHaveLength(2);
    expect(h.requests[0]?.method).toBe('GET');
    expect(h.requests[0]?.url).toBe(
      'https://metadata.provider.plex.tv/library/metadata/matches?type=1&guid=tmdb://603',
    );
    expect(h.requests[1]?.method).toBe('PUT');
    expect(h.requests[1]?.url).toBe(
      'https://discover.provider.plex.tv/actions/addToWatchlist?ratingKey=rk-matrix-603',
    );

    // Second POST for the same title should reuse cached ratingKey and skip the metadata lookup.
    const second = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 603,
      mediaType: 'movie',
    });
    expect(second.status).toBe(200);
    expect(h.requests).toHaveLength(3);
    expect(h.requests[2]?.method).toBe('PUT');
    expect(h.requests[2]?.url).toBe(
      'https://discover.provider.plex.tv/actions/addToWatchlist?ratingKey=rk-matrix-603',
    );
  });

  it('DELETE uses ratingKey cached during list without a lookup, and treats no-match lookup as 200 with no PUT', async () => {
    const h = await setup({
      onPlexFetch: (req) => {
        if (req.url.startsWith('https://discover.provider.plex.tv/library/sections/watchlist/all')) {
          return jsonResponse({
            MediaContainer: {
              totalSize: 1,
              size: 1,
              Metadata: [
                {
                  ratingKey: 'rk-inception',
                  type: 'movie',
                  title: 'Inception',
                  Guid: [{ id: 'tmdb://27205' }],
                },
              ],
            },
          });
        }
        if (req.url.startsWith('https://discover.provider.plex.tv/actions/removeFromWatchlist')) {
          return new Response(null, { status: 200 });
        }
        if (req.url.startsWith('https://metadata.provider.plex.tv/library/metadata/matches')) {
          return jsonResponse({ MediaContainer: { Metadata: [] } });
        }
        return new Response(null, { status: 404 });
      },
    });

    // Populate cache via list.
    const listed = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(listed.status).toBe(200);
    expect(h.requests).toHaveLength(1);

    // DELETE cached item -> direct PUT removeFromWatchlist, no lookup.
    const delCached = await call(h, 'alice', 'DELETE', '/api/watchlist/27205?mediaType=movie');
    expect(delCached.status).toBe(200);
    expect(delCached.body).toEqual({ ok: true });
    expect(h.requests).toHaveLength(2);
    expect(h.requests[1]?.method).toBe('PUT');
    expect(h.requests[1]?.url).toBe(
      'https://discover.provider.plex.tv/actions/removeFromWatchlist?ratingKey=rk-inception',
    );

    // DELETE uncached item whose lookup returns no match -> 200, no PUT.
    const delMissing = await call(h, 'alice', 'DELETE', '/api/watchlist/999999?mediaType=tv');
    expect(delMissing.status).toBe(200);
    expect(delMissing.body).toEqual({ ok: true });
    expect(h.requests).toHaveLength(3);
    expect(h.requests[2]?.method).toBe('GET');
    expect(h.requests[2]?.url).toBe(
      'https://metadata.provider.plex.tv/library/metadata/matches?type=2&guid=tmdb://999999',
    );
  });

  it('on 401 from plex.tv, deletes the stored token, logs a warning without the token, and falls back to local', async () => {
    const h = await setup({
      captureLogs: true,
      onPlexFetch: () => new Response(null, { status: 401 }),
    });

    // Seed a local item so fallback response clearly shows local provider data.
    h.db
      .prepare(
        "INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at) VALUES (?, 'movie', 603, 'The Matrix', '2026-03-01T10:00:00.000Z')",
      )
      .run(h.alice.user.id);

    const res = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(res.status).toBe(200);

    const parsed = WatchlistResponseSchema.parse(res.body);
    expect(parsed.provider).toEqual({ id: 'local', label: 'HomeLobby', synced: false });
    expect(parsed.items.map((i) => i.id)).toEqual([603]);

    const remainingTokens = h.db
      .prepare<[number], { n: number }>(
        'SELECT COUNT(*) AS n FROM plex_user_tokens WHERE user_id = ?',
      )
      .get(h.alice.user.id);
    expect(remainingTokens?.n).toBe(0);

    const joinedLogs = h.logLines.join('\n');
    expect(joinedLogs).not.toContain(ALICE_PLEX_TOKEN);
    const has401Warn = h.logLines.some((line) => {
      try {
        const entry = JSON.parse(line) as Record<string, unknown>;
        return entry['level'] === 40 && entry['adapter'] === 'plex' && entry['status'] === 401;
      } catch {
        return false;
      }
    });
    expect(has401Warn).toBe(true);
  });

  it('uses local provider with zero plex.tv calls when the user has no token or Plex is not configured', async () => {
    // Bob has no stored token while Plex is configured.
    const hConfigured = await setup({ plexConfigured: true, seedAliceToken: true });
    const bobRes = await call(hConfigured, 'bob', 'GET', '/api/watchlist');
    expect(bobRes.status).toBe(200);
    expect(WatchlistResponseSchema.parse(bobRes.body).provider).toEqual({
      id: 'local',
      label: 'HomeLobby',
      synced: false,
    });
    expect(hConfigured.requests).toHaveLength(0);

    // Alice has a stored token, but Plex is not configured.
    const hUnconfigured = await setup({ plexConfigured: false, seedAliceToken: true });
    const aliceRes = await call(hUnconfigured, 'alice', 'GET', '/api/watchlist');
    expect(aliceRes.status).toBe(200);
    expect(WatchlistResponseSchema.parse(aliceRes.body).provider).toEqual({
      id: 'local',
      label: 'HomeLobby',
      synced: false,
    });
    expect(hUnconfigured.requests).toHaveLength(0);
  });

  it('returns 422 on POST when the Plex metadata lookup finds no matching title', async () => {
    const h = await setup({
      onPlexFetch: (req) => {
        if (req.url.startsWith('https://metadata.provider.plex.tv/library/metadata/matches')) {
          return jsonResponse({ MediaContainer: { Metadata: [] } });
        }
        return new Response(null, { status: 200 });
      },
    });

    const res = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 888888,
      mediaType: 'movie',
      title: 'Unknown Movie',
    });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "This title can't be added to your Plex watchlist" });
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]?.url).toBe(
      'https://metadata.provider.plex.tv/library/metadata/matches?type=1&guid=tmdb://888888',
    );
  });

  it('404 on add drops the cached ratingKey, runs one fresh lookup, and retries PUT', async () => {
    let lookupCount = 0;
    const h = await setup({
      onPlexFetch: (req) => {
        if (req.url.startsWith('https://discover.provider.plex.tv/library/sections/watchlist/all')) {
          return jsonResponse({
            MediaContainer: {
              totalSize: 1,
              size: 1,
              Metadata: [
                {
                  ratingKey: 'rk-stale-603',
                  type: 'movie',
                  title: 'The Matrix',
                  Guid: [{ id: 'tmdb://603' }],
                },
              ],
            },
          });
        }
        if (req.url.startsWith('https://discover.provider.plex.tv/actions/addToWatchlist')) {
          const parsedUrl = new URL(req.url);
          if (parsedUrl.searchParams.get('ratingKey') === 'rk-stale-603') {
            return new Response(null, { status: 404 });
          }
          return new Response(null, { status: 200 });
        }
        if (req.url.startsWith('https://metadata.provider.plex.tv/library/metadata/matches')) {
          lookupCount += 1;
          return jsonResponse({
            MediaContainer: {
              Metadata: [{ ratingKey: 'rk-fresh-603' }],
            },
          });
        }
        return new Response(null, { status: 404 });
      },
    });

    // Seed cache with stale ratingKey via list.
    const listed = await call(h, 'alice', 'GET', '/api/watchlist');
    expect(listed.status).toBe(200);
    expect(h.requests).toHaveLength(1);

    // POST uses stale cached key -> 404 -> drops cache -> 1 fresh lookup -> retries PUT with fresh key.
    const added = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 603,
      mediaType: 'movie',
      title: 'The Matrix',
    });
    expect(added.status).toBe(200);
    expect(added.body).toEqual({ ok: true });
    expect(lookupCount).toBe(1);
    expect(h.requests).toHaveLength(4);
    expect(h.requests[1]?.method).toBe('PUT');
    expect(h.requests[1]?.url).toBe(
      'https://discover.provider.plex.tv/actions/addToWatchlist?ratingKey=rk-stale-603',
    );
    expect(h.requests[2]?.method).toBe('GET');
    expect(h.requests[2]?.url).toBe(
      'https://metadata.provider.plex.tv/library/metadata/matches?type=1&guid=tmdb://603',
    );
    expect(h.requests[3]?.method).toBe('PUT');
    expect(h.requests[3]?.url).toBe(
      'https://discover.provider.plex.tv/actions/addToWatchlist?ratingKey=rk-fresh-603',
    );

    // Subsequent POST uses the refreshed cached key without another lookup.
    const second = await call(h, 'alice', 'POST', '/api/watchlist', {
      tmdbId: 603,
      mediaType: 'movie',
    });
    expect(second.status).toBe(200);
    expect(lookupCount).toBe(1);
    expect(h.requests).toHaveLength(5);
    expect(h.requests[4]?.url).toBe(
      'https://discover.provider.plex.tv/actions/addToWatchlist?ratingKey=rk-fresh-603',
    );
  });

  it('readOnly adapter throws on add/remove before any PUT and leaves the token row intact on 401', async () => {
    const db = openDatabase(':memory:');
    try {
      const user = upsertUser(db, {
        plexUserId: 'plex-ro-1',
        username: 'ro-user',
        email: null,
        thumb: null,
        role: 'user',
      });
      const tokenStore = createPlexUserTokenStore({
        sessionSecret: SESSION_SECRET,
        logger: { warn: () => undefined },
      });
      tokenStore.stashPending('plex-ro-1', ALICE_PLEX_TOKEN);
      tokenStore.commitPending(db, user);

      const requests: RecordedRequest[] = [];
      const adapter = createPlexWatchlistAdapter({
        db,
        tokens: tokenStore,
        isConfigured: () => true,
        clientIdentifier: PLEX_CLIENT_ID,
        logger: { warn: () => undefined },
        readOnly: true,
        fetchImpl: async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          requests.push({
            url,
            method: (init?.method ?? 'GET').toUpperCase(),
            headers: normalizeHeaders(init?.headers),
            redirect: init?.redirect,
          });
          return new Response(null, { status: 401 });
        },
      });

      await expect(adapter.add(user, { tmdbId: 603, mediaType: 'movie', title: 'The Matrix' })).rejects.toThrow(
        /read-only/i,
      );
      await expect(adapter.remove(user, { tmdbId: 603, mediaType: 'movie' })).rejects.toThrow(/read-only/i);
      expect(requests).toHaveLength(0);

      await expect(adapter.list(user)).rejects.toBeInstanceOf(WatchlistAccessLostError);
      expect(requests).toHaveLength(1);
      expect(tokenStore.get(db, user)).toBe(ALICE_PLEX_TOKEN);
    } finally {
      db.close();
    }
  });
});
