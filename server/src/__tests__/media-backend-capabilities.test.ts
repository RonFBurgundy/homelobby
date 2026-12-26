import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { MediaBackendInfoSchema, SeerrRequestRecordSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  createOmbiDescriptor,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import { createSeerrClient } from '../providers/index.js';
import type { MediaRequestBackend } from '../services/mediaBackends/types.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const OMBI_URL = 'http://192.168.1.30:3579';
const OMBI_KEY = 'ombi-test-key-0123';
const SEERR_URL = 'http://192.168.1.10:5055';
const SEERR_KEY = 'seerr-test-key-0123';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function createOmbiFetch(calls: Array<{ method: string; path: string }>): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    calls.push({ method, path: url.pathname });
    if (url.pathname === '/api/v1/Identity/Users') {
      return json([
        { id: 'u-alice', userName: 'alice', emailAddress: null, userType: 2, providerUserId: '9001', claims: [] },
      ]);
    }
    if (url.pathname === '/api/v1/Request/movie' && method === 'POST') {
      return json({ result: true, isError: false, requestId: 42 });
    }
    return json({ error: 'not found' }, 404);
  };
}

function createSeerrFetch(calls: Array<{ method: string; path: string }>): typeof fetch {
  const rawRequest = {
    id: 101,
    status: 1,
    is4k: false,
    serverId: 3,
    profileId: 4,
    rootFolder: '/tv',
    createdAt: '2026-01-01T00:00:00.000Z',
    seasons: [{ seasonNumber: 1 }],
    media: {
      tmdbId: 1396,
      mediaType: 'tv',
      status: 2,
      name: 'Breaking Bad',
      posterPath: '/bb.jpg',
      firstAirDate: '2008-01-20',
    },
    requestedBy: { id: 9, plexId: 9001, plexUsername: 'alice' },
  };
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    calls.push({ method, path: url.pathname });
    if (url.pathname === '/api/v1/user') {
      return json({ results: [{ id: 9, plexId: 9001, plexUsername: 'alice' }] });
    }
    if (url.pathname === '/api/v1/request/101' && method === 'GET') {
      return json(rawRequest);
    }
    if (url.pathname === '/api/v1/request/101' && method === 'PUT') {
      return json({ ...rawRequest, seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }] });
    }
    return json({ error: 'not found' }, 404);
  };
}

describe('media backend capabilities', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  function setupAuth(secret: string) {
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '9001',
      username: 'alice',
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

  it('requires auth for GET /api/requests/media/backend and returns Seerr capabilities when Seerr is active', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupAuth(config.sessionSecret);
    const seerrCalls: Array<{ method: string; path: string }> = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({ config, fetchImpl: createSeerrFetch(seerrCalls) }),
    });

    const anon = await app.inject({ method: 'GET', url: '/api/requests/media/backend' });
    expect(anon.statusCode).toBe(401);

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(MediaBackendInfoSchema.parse(res.json())).toEqual({
      id: 'seerr',
      label: 'Seerr',
      capabilities: {
        editSeasons: true,
        request4k: true,
        cancelOwn: true,
        watchlist: true,
      },
      viewer: {
        request4kMovie: false,
        request4kTv: false,
      },
    });
  });

  it('forwards season edits when Seerr is active', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupAuth(config.sessionSecret);
    const seerrCalls: Array<{ method: string; path: string }> = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({ config, fetchImpl: createSeerrFetch(seerrCalls) }),
    });

    const res = await app.inject({
      method: 'PUT',
      url: '/api/requests/media/requests/101/seasons',
      headers: auth.headers,
      payload: { seasons: [1, 2] },
    });
    expect(res.statusCode).toBe(200);
    expect(SeerrRequestRecordSchema.parse(res.json()).seasons).toEqual([1, 2]);
    expect(seerrCalls.some((c) => c.method === 'PUT' && c.path === '/api/v1/request/101')).toBe(true);
  });

  it('returns Ombi capabilities, rejects season edits with 409 without calling Seerr, and rejects 4K requests with 400', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      OMBI_URL,
      OMBI_API_KEY: OMBI_KEY,
      OMBI_PREFERRED: 'true',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupAuth(config.sessionSecret);
    const ombiCalls: Array<{ method: string; path: string }> = [];
    const seerrCalls: Array<{ method: string; path: string }> = [];

    const boundOmbi = createOmbiDescriptor({ fetchImpl: createOmbiFetch(ombiCalls) });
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
      seerr: createSeerrClient({ config, fetchImpl: createSeerrFetch(seerrCalls) }),
    });

    const infoRes = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(infoRes.statusCode).toBe(200);
    expect(MediaBackendInfoSchema.parse(infoRes.json())).toEqual({
      id: 'ombi',
      label: 'Ombi',
      capabilities: {
        editSeasons: false,
        request4k: false,
        cancelOwn: true,
        watchlist: false,
      },
      viewer: {
        request4kMovie: false,
        request4kTv: false,
      },
    });

    const seasonsRes = await app.inject({
      method: 'PUT',
      url: '/api/requests/media/requests/101/seasons',
      headers: auth.headers,
      payload: { seasons: [1, 2] },
    });
    expect(seasonsRes.statusCode).toBe(409);
    expect(seasonsRes.json()).toEqual({ error: 'Editing seasons is not supported by Ombi' });

    const watchlistAddRes = await app.inject({
      method: 'POST',
      url: '/api/requests/media/watchlist',
      headers: auth.headers,
      payload: { tmdbId: 603, mediaType: 'movie' },
    });
    expect(watchlistAddRes.statusCode).toBe(409);
    expect(watchlistAddRes.json()).toEqual({ error: 'Watchlist is not supported by Ombi' });

    const watchlistDelRes = await app.inject({
      method: 'DELETE',
      url: '/api/requests/media/watchlist/603',
      headers: auth.headers,
    });
    expect(watchlistDelRes.statusCode).toBe(409);
    expect(watchlistDelRes.json()).toEqual({ error: 'Watchlist is not supported by Ombi' });
    expect(seerrCalls).toHaveLength(0);

    const req4kRes = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603, is4k: true },
    });
    expect(req4kRes.statusCode).toBe(400);
    expect((req4kRes.json() as { error: string }).error).toContain('Ombi');
    expect(ombiCalls.some((c) => c.method === 'POST')).toBe(false);

    const reqStandardRes = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603 },
    });
    expect(reqStandardRes.statusCode).toBe(201);
    expect(ombiCalls.some((c) => c.method === 'POST' && c.path === '/api/v1/Request/movie')).toBe(true);
  });

  it('exposes and enforces custom capabilities for a registered fake third backend end to end', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const auth = setupAuth(config.sessionSecret);

    const updateSeasons = vi.fn<NonNullable<MediaRequestBackend['updateRequestSeasons']>>(
      async (_user, requestId, seasons) => ({
        id: requestId,
        mediaType: 'tv',
        mediaId: 1396,
        title: 'Breaking Bad',
        posterUrl: null,
        releaseDate: '2008-01-20',
        status: 'pending',
        mediaStatus: 'pending',
        is4k: false,
        seasons: [...seasons],
        requestedBy: 'alice',
        requestedByViewer: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    );
    const createRequest = vi.fn<MediaRequestBackend['createRequest']>(async () => ({
      ok: true,
      requestId: 77,
      status: 'pending',
    }));

    const customBackend: MediaRequestBackend = {
      id: 'fakeflix',
      label: 'Fakeflix',
      priority: 1,
      capabilities: {
        editSeasons: true,
        request4k: false,
        cancelOwn: false,
        watchlist: true,
      },
      isConfigured: () => true,
      discover: async (params) => ({
        configured: true,
        feed: params.feed,
        query: '',
        page: 1,
        totalPages: 0,
        results: [],
      }),
      discoverHome: async () => ({ configured: true, rows: [] }),
      getMediaDetail: async () => null,
      createRequest,
      listRequests: async () => ({
        configured: true,
        scope: 'mine',
        totalResults: 0,
        requests: [],
        hasMore: false,
        seerrUrl: null,
      }),
      deleteRequest: async () => ({ ok: true }),
      updateRequestSeasons: updateSeasons,
    };

    const descriptor: IntegrationDescriptor = {
      slug: 'fakeflix',
      name: 'Fakeflix',
      description: 'Fake third media backend',
      categories: ['requests'],
      icon: 'film',
      envKeys: [],
      capabilities: [],
      register: { mediaBackends: (registry) => registry.register(customBackend) },
      create: () => ({}),
    };

    const integrations = createDefaultIntegrationRegistry();
    integrations.register(descriptor);

    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      integrations,
    });

    const infoRes = await app.inject({
      method: 'GET',
      url: '/api/requests/media/backend',
      headers: auth.headers,
    });
    expect(infoRes.statusCode).toBe(200);
    expect(MediaBackendInfoSchema.parse(infoRes.json())).toEqual({
      id: 'fakeflix',
      label: 'Fakeflix',
      capabilities: {
        editSeasons: true,
        request4k: false,
        cancelOwn: false,
        watchlist: true,
      },
      viewer: {
        request4kMovie: false,
        request4kTv: false,
      },
    });

    const seasonsRes = await app.inject({
      method: 'PUT',
      url: '/api/requests/media/requests/55/seasons',
      headers: auth.headers,
      payload: { seasons: [1, 3] },
    });
    expect(seasonsRes.statusCode).toBe(200);
    expect(updateSeasons).toHaveBeenCalledTimes(1);
    expect(SeerrRequestRecordSchema.parse(seasonsRes.json()).seasons).toEqual([1, 3]);

    const req4kRes = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: { mediaType: 'movie', mediaId: 603, is4k: true },
    });
    expect(req4kRes.statusCode).toBe(400);
    expect((req4kRes.json() as { error: string }).error).toContain('Fakeflix');
    expect(createRequest).not.toHaveBeenCalled();
  });
});
