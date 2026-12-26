import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { MediaBackendInfoSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  createOmbiDescriptor,
} from '../integrations/index.js';
import { createSeerrClient, SEERR_PERMISSION, hasSeerrPermission } from '../providers/seerr.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const SEERR_URL = 'http://192.168.1.10:5055';
const SEERR_KEY = 'seerr-test-key-0123';
const OMBI_URL = 'http://192.168.1.30:3579';
const OMBI_KEY = 'ombi-test-key-0123';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface MockSeerrScenario {
  readonly radarrServers: ReadonlyArray<{ readonly id: number; readonly is4k: boolean }>;
  readonly sonarrServers: ReadonlyArray<{ readonly id: number; readonly is4k: boolean }>;
  readonly users: ReadonlyArray<{
    readonly id: number;
    readonly plexId: number;
    readonly plexUsername: string;
    readonly permissions: number;
  }>;
}

function createScenarioFetch(
  scenario: MockSeerrScenario,
  calls: Array<{ method: string; path: string; body?: unknown }>,
): typeof fetch {
  return async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, path: url.pathname, ...(body !== undefined ? { body } : {}) });

    if (url.pathname === '/api/v1/settings/radarr') {
      return json(scenario.radarrServers);
    }
    if (url.pathname === '/api/v1/settings/sonarr') {
      return json(scenario.sonarrServers);
    }
    if (url.pathname === '/api/v1/user') {
      return json({ results: scenario.users });
    }
    if (url.pathname === '/api/v1/request' && method === 'POST') {
      return json({ id: 501, status: 1, media: { status: 2 } }, 201);
    }
    return json({ error: 'not found' }, 404);
  };
}

describe('Seerr 4K permission & server eligibility', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  function setupUser(
    secret: string,
    opts: { readonly plexUserId?: string; readonly username?: string } = {},
  ) {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: opts.plexUserId ?? '9001',
      username: opts.username ?? 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, secret);
    return {
      db,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
        [CSRF_HEADER_NAME]: session.csrfToken,
      },
    };
  }

  it('evaluates Seerr permission bitmask semantics including ADMIN', () => {
    const movieMask = SEERR_PERMISSION.REQUEST_4K | SEERR_PERMISSION.REQUEST_4K_MOVIE;
    const tvMask = SEERR_PERMISSION.REQUEST_4K | SEERR_PERMISSION.REQUEST_4K_TV;

    expect(hasSeerrPermission(0, movieMask)).toBe(false);
    expect(hasSeerrPermission(32, movieMask)).toBe(false); // REQUEST only
    expect(hasSeerrPermission(SEERR_PERMISSION.REQUEST_4K, movieMask)).toBe(true);
    expect(hasSeerrPermission(SEERR_PERMISSION.REQUEST_4K, tvMask)).toBe(true);
    expect(hasSeerrPermission(SEERR_PERMISSION.REQUEST_4K_MOVIE, movieMask)).toBe(true);
    expect(hasSeerrPermission(SEERR_PERMISSION.REQUEST_4K_MOVIE, tvMask)).toBe(false);
    expect(hasSeerrPermission(SEERR_PERMISSION.REQUEST_4K_TV, movieMask)).toBe(false);
    expect(hasSeerrPermission(SEERR_PERMISSION.REQUEST_4K_TV, tvMask)).toBe(true);
    expect(hasSeerrPermission(SEERR_PERMISSION.ADMIN, movieMask)).toBe(true);
    expect(hasSeerrPermission(SEERR_PERMISSION.ADMIN, tvMask)).toBe(true);
  });

  it.each([
    {
      name: 'REQUEST_4K grants both movie and TV 4K',
      permissions: SEERR_PERMISSION.REQUEST_4K,
      expected: { request4kMovie: true, request4kTv: true },
    },
    {
      name: 'REQUEST_4K_MOVIE grants movie 4K only',
      permissions: SEERR_PERMISSION.REQUEST_4K_MOVIE,
      expected: { request4kMovie: true, request4kTv: false },
    },
    {
      name: 'REQUEST_4K_TV grants TV 4K only',
      permissions: SEERR_PERMISSION.REQUEST_4K_TV,
      expected: { request4kMovie: false, request4kTv: true },
    },
    {
      name: 'standard user with no 4K bits gets neither',
      permissions: 32,
      expected: { request4kMovie: false, request4kTv: false },
    },
    {
      name: 'ADMIN grants both movie and TV 4K when 4K servers exist',
      permissions: SEERR_PERMISSION.ADMIN,
      expected: { request4kMovie: true, request4kTv: true },
    },
  ])('$name', async ({ permissions, expected }) => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createScenarioFetch(
          {
            radarrServers: [{ id: 1, is4k: false }, { id: 2, is4k: true }],
            sonarrServers: [{ id: 1, is4k: true }],
            users: [{ id: 9, plexId: 9001, plexUsername: 'alice', permissions }],
          },
          calls,
        ),
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    const info = MediaBackendInfoSchema.parse(res.json());
    expect(info.capabilities.request4k).toBe(true);
    expect(info.viewer).toEqual(expected);

    // Second request should reuse SWR cache for radarr/sonarr server checks
    const res2 = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(res2.statusCode).toBe(200);
    expect(calls.filter((c) => c.path === '/api/v1/settings/radarr')).toHaveLength(1);
    expect(calls.filter((c) => c.path === '/api/v1/settings/sonarr')).toHaveLength(1);
  });

  it('returns false when Seerr has no 4K Radarr/Sonarr servers even for ADMIN', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createScenarioFetch(
          {
            radarrServers: [{ id: 1, is4k: false }],
            sonarrServers: [],
            users: [{ id: 9, plexId: 9001, plexUsername: 'alice', permissions: SEERR_PERMISSION.ADMIN }],
          },
          calls,
        ),
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(MediaBackendInfoSchema.parse(res.json()).viewer).toEqual({
      request4kMovie: false,
      request4kTv: false,
    });
  });

  it('returns false for an unlinked viewer even when 4K servers exist', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret, { plexUserId: '7777', username: 'unlinked' });
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createScenarioFetch(
          {
            radarrServers: [{ id: 2, is4k: true }],
            sonarrServers: [{ id: 2, is4k: true }],
            users: [{ id: 9, plexId: 9001, plexUsername: 'alice', permissions: SEERR_PERMISSION.ADMIN }],
          },
          calls,
        ),
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(MediaBackendInfoSchema.parse(res.json()).viewer).toEqual({
      request4kMovie: false,
      request4kTv: false,
    });
  });

  it('returns both false for Ombi backend', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      OMBI_URL,
      OMBI_API_KEY: OMBI_KEY,
      OMBI_PREFERRED: 'true',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    const boundOmbi = createOmbiDescriptor({
      fetchImpl: async () => json([]),
    });
    const integrations = createIntegrationRegistry(
      createDefaultIntegrationRegistry()
        .list()
        .map((d) => (d.slug === boundOmbi.slug ? boundOmbi : d)),
    );

    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      integrations,
      seerr: createSeerrClient({
        config,
        fetchImpl: createScenarioFetch(
          {
            radarrServers: [{ id: 2, is4k: true }],
            sonarrServers: [{ id: 2, is4k: true }],
            users: [{ id: 9, plexId: 9001, plexUsername: 'alice', permissions: SEERR_PERMISSION.ADMIN }],
          },
          [],
        ),
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    const info = MediaBackendInfoSchema.parse(res.json());
    expect(info.id).toBe('ombi');
    expect(info.viewer).toEqual({ request4kMovie: false, request4kTv: false });
  });

  it('blocks POST /api/requests/media with is4k: true with 403 when viewer lacks matching 4K permission and allows when granted', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createScenarioFetch(
          {
            radarrServers: [{ id: 2, is4k: true }],
            sonarrServers: [{ id: 2, is4k: true }],
            users: [
              {
                id: 9,
                plexId: 9001,
                plexUsername: 'alice',
                permissions: SEERR_PERMISSION.REQUEST_4K_MOVIE,
              },
            ],
          },
          calls,
        ),
      }),
    });

    // TV 4K must be rejected with 403 because user only has REQUEST_4K_MOVIE
    const tvDenied = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'tv', mediaId: 1396, seasons: [1], is4k: true },
    });
    expect(tvDenied.statusCode).toBe(403);
    expect(tvDenied.json()).toEqual({ error: 'You cannot request 4K' });
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/v1/request')).toBe(false);

    // Movie 4K is allowed because user has REQUEST_4K_MOVIE and 4K Radarr exists
    const movieAllowed = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603, is4k: true },
    });
    expect(movieAllowed.statusCode).toBe(201);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/v1/request')).toBe(true);
  });

  it('blocks POST /api/requests/media with is4k: true with 403 when user has no 4K permission', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createScenarioFetch(
          {
            radarrServers: [{ id: 2, is4k: true }],
            sonarrServers: [{ id: 2, is4k: true }],
            users: [{ id: 9, plexId: 9001, plexUsername: 'alice', permissions: 32 }],
          },
          calls,
        ),
      }),
    });

    const movieDenied = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603, is4k: true },
    });
    expect(movieDenied.statusCode).toBe(403);
    expect(movieDenied.json()).toEqual({ error: 'You cannot request 4K' });
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/v1/request')).toBe(false);

    // Non-4K request still succeeds
    const stdAllowed = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603, is4k: false },
    });
    expect(stdAllowed.statusCode).toBe(201);
  });
});
