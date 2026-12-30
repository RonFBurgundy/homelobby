import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MediaRequestOptionsSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, SEERR_PERMISSION } from '../providers/seerr.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const SEERR_URL = 'https://seerr.example.com';
const SEERR_KEY = 'test-seerr-key';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setupUsers(secret: string, role: 'admin' | 'user' = 'admin') {
  const db = openDatabase(':memory:');
  const actor = upsertUser(db, {
    plexUserId: '9001',
    username: 'actor',
    email: 'actor@example.com',
    thumb: null,
    role,
  });
  const linkedOther = upsertUser(db, {
    plexUserId: '9002',
    username: 'alice_hl',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const session = createSession(db, { userId: actor.id, ttlDays: 7 }, secret);
  return {
    db,
    actor,
    linkedOther,
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      [CSRF_HEADER_NAME]: session.csrfToken,
    },
  };
}

interface RecordedCall {
  readonly method: string;
  readonly path: string;
  readonly body: Record<string, unknown> | null;
}

function createSeerrFetch(viewerPermissions: number, calls: RecordedCall[]): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const rawBody = typeof init?.body === 'string' ? init.body : null;
    const parsedBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
    calls.push({ method, path: url.pathname, body: parsedBody });

    if (url.pathname === '/api/v1/user') {
      return json({
        results: [
          {
            id: 9,
            plexId: 9001,
            plexUsername: 'actor',
            displayName: 'Actor Admin',
            email: 'actor-secret@example.com',
            permissions: viewerPermissions,
          },
          {
            id: 42,
            plexId: 9002,
            plexUsername: 'alice_plex',
            displayName: 'Alice',
            email: 'alice-secret@example.com',
            permissions: 32,
          },
          {
            id: 43,
            plexId: 9999,
            email: 'unlinked-secret@example.com',
            permissions: 32,
          },
        ],
      });
    }
    if (url.pathname === '/api/v1/settings/radarr' || url.pathname === '/api/v1/settings/sonarr') {
      return json([]);
    }
    if (url.pathname === '/api/v1/service/radarr' || url.pathname === '/api/v1/service/sonarr') {
      return json([
        {
          id: 0,
          name: 'Radarr',
          is4k: false,
          isDefault: true,
          activeDirectory: '/movies',
          activeProfileId: 1,
          activeTags: [],
        },
      ]);
    }
    if (url.pathname === '/api/v1/service/radarr/0' || url.pathname === '/api/v1/service/sonarr/0') {
      return json({
        server: { id: 0, name: 'Radarr', is4k: false, isDefault: true, activeDirectory: '/movies', activeProfileId: 1 },
        profiles: [{ id: 1, name: 'HD-1080p' }],
        rootFolders: [{ id: 1, path: '/movies', freeSpace: 1000 }],
        languageProfiles: [],
        tags: [],
      });
    }
    if (url.pathname === '/api/v1/movie/603') {
      return json({ id: 603, keywords: [] });
    }
    if (url.pathname === '/api/v1/request' && method === 'POST') {
      return json({ id: 777, status: 1 }, 201);
    }
    return json({ error: `Unhandled ${url.pathname}` }, 404);
  };
}

describe('Seerr request-as-user and ignoreQuota', () => {
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  it.each([
    {
      label: 'ADMIN',
      permissions: SEERR_PERMISSION.ADMIN,
      canRequestAsOtherUser: true,
      canBypassQuota: true,
    },
    {
      label: 'MANAGE_USERS',
      permissions: SEERR_PERMISSION.MANAGE_USERS,
      canRequestAsOtherUser: true,
      canBypassQuota: true,
    },
    {
      label: 'MANAGE_REQUESTS',
      permissions: SEERR_PERMISSION.MANAGE_REQUESTS,
      canRequestAsOtherUser: true,
      canBypassQuota: false,
    },
    {
      label: 'BASIC (REQUEST_ADVANCED only)',
      permissions: SEERR_PERMISSION.REQUEST_ADVANCED,
      canRequestAsOtherUser: false,
      canBypassQuota: false,
    },
  ])(
    'GET /api/requests/media/request-options enforces permission matrix for $label',
    async ({ permissions, canRequestAsOtherUser, canBypassQuota }) => {
      const config = loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SEERR_URL,
        SEERR_API_KEY: SEERR_KEY,
      });
      const auth = setupUsers(config.sessionSecret, 'user');
      const calls: RecordedCall[] = [];
      app = await buildApp({
        config,
        db: auth.db,
        logger: false,
        startBackgroundWorkers: false,
        seerr: createSeerrClient({ config, fetchImpl: createSeerrFetch(permissions, calls) }),
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/requests/media/request-options?mediaType=movie&tmdbId=603',
        headers: auth.headers,
      });
      expect(res.statusCode).toBe(200);
      const parsed = MediaRequestOptionsSchema.parse(res.json());
      expect(parsed.canRequestAsOtherUser).toBe(canRequestAsOtherUser);
      expect(parsed.canBypassQuota).toBe(canBypassQuota);

      if (canRequestAsOtherUser) {
        expect(parsed.users).toEqual([
          {
            id: 9,
            displayName: 'Actor Admin',
            homeLobbyUserId: auth.actor.id,
            homeLobbyUsername: 'actor',
          },
          {
            id: 42,
            displayName: 'Alice',
            homeLobbyUserId: auth.linkedOther.id,
            homeLobbyUsername: 'alice_hl',
          },
          {
            id: 43,
            displayName: 'User #43',
            homeLobbyUserId: null,
            homeLobbyUsername: null,
          },
        ]);
        const serialized = JSON.stringify(parsed);
        expect(serialized).not.toContain('secret@example.com');
        expect(serialized).not.toContain('email');
      } else {
        expect(parsed.users).toEqual([]);
      }
    },
  );

  it('forwards userId and ignoreQuota for ADMIN and logs the admin actor', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUsers(config.sessionSecret, 'admin');
    const calls: RecordedCall[] = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createSeerrFetch(SEERR_PERMISSION.ADMIN, calls),
      }),
    });

    const infoSpy = vi.spyOn(app.log, 'info');

    const res = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
        onBehalfOfSeerrUserId: 42,
        ignoreQuota: true,
      },
    });
    expect(res.statusCode).toBe(201);

    const postCall = calls.find((c) => c.method === 'POST' && c.path === '/api/v1/request');
    expect(postCall?.body).toMatchObject({
      mediaType: 'movie',
      mediaId: 603,
      userId: 42,
      ignoreQuota: true,
    });

    const logged = infoSpy.mock.calls.some(([obj]) => {
      if (!obj || typeof obj !== 'object') return false;
      const rec = obj as Record<string, unknown>;
      return (
        rec['actorUserId'] === auth.actor.id &&
        rec['actorUsername'] === 'actor' &&
        rec['onBehalfOfSeerrUserId'] === 42 &&
        rec['ignoreQuota'] === true
      );
    });
    expect(logged).toBe(true);
  });

  it('allows MANAGE_REQUESTS to forward userId but rejects ignoreQuota with 403', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUsers(config.sessionSecret, 'user');
    const calls: RecordedCall[] = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createSeerrFetch(SEERR_PERMISSION.MANAGE_REQUESTS, calls),
      }),
    });

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
        onBehalfOfSeerrUserId: 42,
      },
    });
    expect(okRes.statusCode).toBe(201);
    const postCall = calls.find((c) => c.method === 'POST' && c.path === '/api/v1/request');
    expect(postCall?.body?.['userId']).toBe(42);
    expect(postCall?.body?.['ignoreQuota']).toBeUndefined();

    calls.length = 0;
    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
        onBehalfOfSeerrUserId: 42,
        ignoreQuota: true,
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/v1/request')).toBe(false);
  });

  it('rejects both onBehalfOfSeerrUserId and ignoreQuota with 403 for basic users', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUsers(config.sessionSecret, 'user');
    const calls: RecordedCall[] = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createSeerrFetch(32 | SEERR_PERMISSION.REQUEST_ADVANCED, calls),
      }),
    });

    const resUser = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
        onBehalfOfSeerrUserId: 42,
      },
    });
    expect(resUser.statusCode).toBe(403);

    const resQuota = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
        ignoreQuota: true,
      },
    });
    expect(resQuota.statusCode).toBe(403);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/v1/request')).toBe(false);

    const okSelf = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
      },
    });
    expect(okSelf.statusCode).toBe(201);
    const postCall = calls.find((c) => c.method === 'POST' && c.path === '/api/v1/request');
    expect(postCall?.body?.['userId']).toBe(9);
    expect(postCall?.body?.['ignoreQuota']).toBeUndefined();
  });

  it('returns 409 already_requested when Seerr reports a duplicate request', async () => {
    const config = loadConfig({ SESSION_SECRET: 'test-secret-1234', SEERR_URL, SEERR_API_KEY: SEERR_KEY });
    const auth = setupUsers(config.sessionSecret, 'admin');
    const calls: RecordedCall[] = [];
    const baseFetch = createSeerrFetch(32, calls);

    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: async (input, init) => {
          const url = new URL(typeof input === 'string' ? input : input.toString());
          if (url.pathname === '/api/v1/request' && (init?.method ?? 'GET').toUpperCase() === 'POST') {
            return json({ message: 'Request for this media already exists.' }, 409);
          }
          return baseFetch(input, init);
        },
      }),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'This title has already been requested.',
      code: 'already_requested',
    });
  });

  it('forwards a Seerr 403 quota refusal as 403 with its message', async () => {
    const config = loadConfig({ SESSION_SECRET: 'test-secret-1234', SEERR_URL, SEERR_API_KEY: SEERR_KEY });
    const auth = setupUsers(config.sessionSecret, 'admin');
    const calls: RecordedCall[] = [];
    const baseFetch = createSeerrFetch(32, calls);

    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: async (input, init) => {
          const url = new URL(typeof input === 'string' ? input : input.toString());
          if (url.pathname === '/api/v1/request' && (init?.method ?? 'GET').toUpperCase() === 'POST') {
            return json({ message: 'Movie Quota exceeded.' }, 403);
          }
          return baseFetch(input, init);
        },
      }),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603 },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: 'Movie Quota exceeded.',
      code: 'forbidden',
    });
  });

  it('still returns 502 for a Seerr 500', async () => {
    const config = loadConfig({ SESSION_SECRET: 'test-secret-1234', SEERR_URL, SEERR_API_KEY: SEERR_KEY });
    const auth = setupUsers(config.sessionSecret, 'admin');
    const calls: RecordedCall[] = [];
    const baseFetch = createSeerrFetch(32, calls);

    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: async (input, init) => {
          const url = new URL(typeof input === 'string' ? input : input.toString());
          if (url.pathname === '/api/v1/request' && (init?.method ?? 'GET').toUpperCase() === 'POST') {
            return json({ message: 'Internal Server Error' }, 500);
          }
          return baseFetch(input, init);
        },
      }),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603 },
    });

    expect(res.statusCode).toBe(502);
  });
});
