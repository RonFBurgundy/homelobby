import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { MediaRequestOptionsSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  createOmbiDescriptor,
} from '../integrations/index.js';
import {
  createSeerrClient,
  SEERR_ANIME_KEYWORD_ID,
  SEERR_PERMISSION,
} from '../providers/seerr.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const SEERR_URL = 'http://192.168.1.10:5055';
const SEERR_KEY = 'seerr-test-key-0123';
const OMBI_URL = 'http://192.168.1.30:3579';
const OMBI_KEY = 'ombi-test-key-0123';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface MockServiceServer {
  readonly id: number;
  readonly name: string;
  readonly is4k: boolean;
  readonly isDefault: boolean;
  readonly activeDirectory: string;
  readonly activeProfileId: number;
  readonly activeAnimeProfileId?: number;
  readonly activeAnimeDirectory?: string;
  readonly activeLanguageProfileId?: number;
  readonly activeAnimeLanguageProfileId?: number;
  readonly activeTags?: number[];
  readonly activeAnimeTags?: number[];
}

interface MockServiceDetail {
  readonly server: MockServiceServer;
  readonly profiles: ReadonlyArray<{ readonly id: number; readonly name: string }>;
  readonly rootFolders: ReadonlyArray<{
    readonly id: number;
    readonly path: string;
    readonly freeSpace: number;
    readonly totalSpace: number;
  }>;
  readonly languageProfiles?: ReadonlyArray<{ readonly id: number; readonly name: string }> | null;
  readonly tags: ReadonlyArray<{ readonly id: number; readonly label: string }>;
}

const SONARR_MAIN: MockServiceServer = {
  id: 0,
  name: 'Sonarr',
  is4k: false,
  isDefault: true,
  activeDirectory: '/tv',
  activeProfileId: 1,
  activeAnimeProfileId: 2,
  activeAnimeDirectory: '/anime',
  activeLanguageProfileId: 1,
  activeAnimeLanguageProfileId: 2,
  activeTags: [1],
  activeAnimeTags: [2, 3],
};

const SONARR_ANIME: MockServiceServer = {
  id: 1,
  name: 'Sonarr Anime',
  is4k: false,
  isDefault: false,
  activeDirectory: '/anime-dedicated',
  activeProfileId: 10,
  activeAnimeProfileId: 10,
  activeAnimeDirectory: '/anime-dedicated',
  activeTags: [5],
  activeAnimeTags: [5],
};

const SONARR_4K: MockServiceServer = {
  id: 2,
  name: 'Sonarr 4K',
  is4k: true,
  isDefault: true,
  activeDirectory: '/tv-4k',
  activeProfileId: 20,
  activeTags: [9],
};

const RADARR_MAIN: MockServiceServer = {
  id: 0,
  name: 'Radarr',
  is4k: false,
  isDefault: true,
  activeDirectory: '/movies',
  activeProfileId: 1,
  activeTags: [1],
};

const RADARR_4K: MockServiceServer = {
  id: 1,
  name: 'Radarr 4K',
  is4k: true,
  isDefault: true,
  activeDirectory: '/movies-4k',
  activeProfileId: 4,
  activeTags: [4],
};

const SONARR_DETAILS: Readonly<Record<number, MockServiceDetail>> = {
  0: {
    server: SONARR_MAIN,
    profiles: [
      { id: 1, name: 'HD-1080p' },
      { id: 2, name: 'Anime' },
    ],
    rootFolders: [
      { id: 1, path: '/tv', freeSpace: 500_000_000_000, totalSpace: 1_000_000_000_000 },
      { id: 2, path: '/anime', freeSpace: 250_000_000_000, totalSpace: 1_000_000_000_000 },
    ],
    languageProfiles: [
      { id: 1, name: 'English' },
      { id: 2, name: 'Japanese' },
    ],
    tags: [
      { id: 1, label: 'standard' },
      { id: 2, label: 'anime' },
      { id: 3, label: 'subbed' },
    ],
  },
  1: {
    server: SONARR_ANIME,
    profiles: [{ id: 10, name: 'Anime 1080p' }],
    rootFolders: [
      { id: 10, path: '/anime-dedicated', freeSpace: 800_000_000_000, totalSpace: 2_000_000_000_000 },
    ],
    languageProfiles: null, // Sonarr v4 returns null
    tags: [{ id: 5, label: 'anime-server' }],
  },
  2: {
    server: SONARR_4K,
    profiles: [
      { id: 20, name: 'Ultra-HD' },
      { id: 21, name: 'Remux-2160p' },
    ],
    rootFolders: [
      { id: 20, path: '/tv-4k', freeSpace: 1_200_000_000_000, totalSpace: 4_000_000_000_000 },
    ],
    languageProfiles: null,
    tags: [{ id: 9, label: '4k' }],
  },
};

const RADARR_DETAILS: Readonly<Record<number, MockServiceDetail>> = {
  0: {
    server: RADARR_MAIN,
    profiles: [
      { id: 1, name: 'HD-1080p' },
      { id: 2, name: 'HD-720p' },
    ],
    rootFolders: [
      { id: 1, path: '/movies', freeSpace: 900_000_000_000, totalSpace: 2_000_000_000_000 },
      { id: 2, path: '/movies-anime', freeSpace: 300_000_000_000, totalSpace: 1_000_000_000_000 },
    ],
    tags: [
      { id: 1, label: 'movies' },
      { id: 2, label: 'kids' },
    ],
  },
  1: {
    server: RADARR_4K,
    profiles: [
      { id: 4, name: 'Ultra-HD' },
      { id: 5, name: '4K Remux' },
    ],
    rootFolders: [
      { id: 4, path: '/movies-4k', freeSpace: 2_000_000_000_000, totalSpace: 4_000_000_000_000 },
    ],
    tags: [{ id: 4, label: '4k-movies' }],
  },
};

interface MockCall {
  readonly method: string;
  readonly path: string;
  readonly body?: Record<string, unknown>;
}

function createAdvancedSeerrFetch(
  opts: {
    readonly permissions: number;
    readonly animeTmdbIds?: ReadonlySet<number>;
  },
  calls: MockCall[],
): typeof fetch {
  const animeIds = opts.animeTmdbIds ?? new Set<number>([37854]);
  return async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const method = init?.method ?? 'GET';
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path: url.pathname, ...(body !== undefined ? { body } : {}) });

    if (url.pathname === '/api/v1/user') {
      return json({
        results: [{ id: 9, plexId: 9001, plexUsername: 'alice', permissions: opts.permissions }],
      });
    }
    if (url.pathname === '/api/v1/settings/radarr') {
      return json([RADARR_MAIN, RADARR_4K].map((s) => ({ id: s.id, is4k: s.is4k })));
    }
    if (url.pathname === '/api/v1/settings/sonarr') {
      return json([SONARR_MAIN, SONARR_ANIME, SONARR_4K].map((s) => ({ id: s.id, is4k: s.is4k })));
    }
    if (url.pathname === '/api/v1/service/sonarr') {
      return json([SONARR_MAIN, SONARR_ANIME, SONARR_4K]);
    }
    if (url.pathname === '/api/v1/service/radarr') {
      return json([RADARR_MAIN, RADARR_4K]);
    }
    const sonarrMatch = /^\/api\/v1\/service\/sonarr\/(\d+)$/.exec(url.pathname);
    if (sonarrMatch) {
      const detail = SONARR_DETAILS[Number(sonarrMatch[1])];
      return detail ? json(detail) : json({ message: 'Not found' }, 404);
    }
    const radarrMatch = /^\/api\/v1\/service\/radarr\/(\d+)$/.exec(url.pathname);
    if (radarrMatch) {
      const detail = RADARR_DETAILS[Number(radarrMatch[1])];
      return detail ? json(detail) : json({ message: 'Not found' }, 404);
    }
    const mediaMatch = /^\/api\/v1\/(movie|tv)\/(\d+)$/.exec(url.pathname);
    if (mediaMatch) {
      const tmdbId = Number(mediaMatch[2]);
      const keywords = animeIds.has(tmdbId)
        ? [{ id: SEERR_ANIME_KEYWORD_ID, name: 'anime' }]
        : [{ id: 1234, name: 'drama' }];
      return json({ id: tmdbId, name: `Title #${tmdbId}`, keywords });
    }
    if (url.pathname === '/api/v1/request' && method === 'POST') {
      return json({ id: 777, status: 1, media: { status: 2 } }, 201);
    }
    return json({ error: 'not found' }, 404);
  };
}

describe('Seerr advanced request options & request creation', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  function setupUser(secret: string) {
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

  it('requires auth and validates query parameters on GET /api/requests/media/request-options', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch({ permissions: SEERR_PERMISSION.ADMIN }, []),
      }),
    });

    const unauth = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=tv&tmdbId=1396',
    });
    expect(unauth.statusCode).toBe(401);

    const badParams = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=invalid&tmdbId=0',
      headers: auth.headers,
    });
    expect(badParams.statusCode).toBe(400);
  });

  it('returns no servers/profiles/folders for basic viewers while preserving can4k', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    const calls: MockCall[] = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch(
          { permissions: 32 | SEERR_PERMISSION.REQUEST_4K_TV },
          calls,
        ),
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=tv&tmdbId=1396',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    const options = MediaRequestOptionsSchema.parse(res.json());
    expect(options).toEqual({
      servers: [],
      selected: {
        serverId: null,
        profileId: null,
        rootFolder: null,
        languageProfileId: null,
        tags: [],
      },
      profiles: [],
      rootFolders: [],
      languageProfiles: [],
      tags: [],
      isAnime: false,
      canAdvanced: false,
      can4k: true,
      canRequestAsOtherUser: false,
      canBypassQuota: false,
      users: [],
    });
    // Never queries individual server details for non-advanced viewers
    expect(calls.some((c) => /^\/api\/v1\/service\/sonarr\/\d+$/.test(c.path))).toBe(false);
  });

  it('returns named non-4K servers and defaults for REQUEST_ADVANCED without 4K permission, and includes 4K servers for ADMIN', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });

    // 1. Advanced viewer without 4K permission
    const authAdv = setupUser(config.sessionSecret);
    const advCalls: MockCall[] = [];
    app = await buildApp({
      config,
      db: authAdv.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch(
          { permissions: 32 | SEERR_PERMISSION.REQUEST_ADVANCED },
          advCalls,
        ),
      }),
    });

    const advRes = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=tv&tmdbId=1396',
      headers: authAdv.headers,
    });
    expect(advRes.statusCode).toBe(200);
    const advOpts = MediaRequestOptionsSchema.parse(advRes.json());
    expect(advOpts.canAdvanced).toBe(true);
    expect(advOpts.can4k).toBe(false);
    expect(advOpts.isAnime).toBe(false);
    // 4K server is filtered out when viewer lacks 4K permission
    expect(advOpts.servers).toEqual([
      { id: 0, name: 'Sonarr', is4k: false, isDefault: true },
      { id: 1, name: 'Sonarr Anime', is4k: false, isDefault: false },
    ]);
    expect(advOpts.selected).toEqual({
      serverId: 0,
      profileId: 1,
      rootFolder: '/tv',
      languageProfileId: 1,
      tags: [1],
    });
    expect(advOpts.profiles).toHaveLength(2);
    expect(advOpts.rootFolders).toHaveLength(2);
    expect(advOpts.languageProfiles).toHaveLength(2);
    expect(advOpts.tags).toHaveLength(3);

    // Switching to Sonarr Anime via serverId=1 returns that server's options
    const animeServerRes = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=tv&tmdbId=1396&serverId=1',
      headers: authAdv.headers,
    });
    expect(animeServerRes.statusCode).toBe(200);
    const animeServerOpts = MediaRequestOptionsSchema.parse(animeServerRes.json());
    expect(animeServerOpts.selected).toEqual({
      serverId: 1,
      profileId: 10,
      rootFolder: '/anime-dedicated',
      languageProfileId: null,
      tags: [5],
    });
    expect(animeServerOpts.languageProfiles).toEqual([]);

    // Requesting 4K server directly without 4K permission is forbidden
    const forbidden4k = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=tv&tmdbId=1396&serverId=2',
      headers: authAdv.headers,
    });
    expect(forbidden4k.statusCode).toBe(403);

    // SWR cache reuses /api/v1/service/sonarr list
    expect(advCalls.filter((c) => c.path === '/api/v1/service/sonarr')).toHaveLength(1);

    await app.close();
    db?.close();

    // 2. Admin viewer gets both standard and 4K servers
    const authAdmin = setupUser(config.sessionSecret);
    app = await buildApp({
      config,
      db: authAdmin.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch({ permissions: SEERR_PERMISSION.ADMIN }, []),
      }),
    });

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=movie&tmdbId=603',
      headers: authAdmin.headers,
    });
    expect(adminRes.statusCode).toBe(200);
    const adminOpts = MediaRequestOptionsSchema.parse(adminRes.json());
    expect(adminOpts.canAdvanced).toBe(true);
    expect(adminOpts.can4k).toBe(true);
    expect(adminOpts.servers).toEqual([
      { id: 0, name: 'Radarr', is4k: false, isDefault: true },
      { id: 1, name: 'Radarr 4K', is4k: true, isDefault: true },
    ]);
    expect(adminOpts.selected).toEqual({
      serverId: 0,
      profileId: 1,
      rootFolder: '/movies',
      languageProfileId: null,
      tags: [1],
    });
  });

  it('preselects anime profile, root folder, language profile, and tags for anime TV titles', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch(
          {
            permissions: SEERR_PERMISSION.MANAGE_REQUESTS,
            animeTmdbIds: new Set([37854]),
          },
          [],
        ),
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=tv&tmdbId=37854',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    const opts = MediaRequestOptionsSchema.parse(res.json());
    expect(opts.canAdvanced).toBe(true);
    expect(opts.isAnime).toBe(true);
    expect(opts.selected).toEqual({
      serverId: 0,
      profileId: 2,
      rootFolder: '/anime',
      languageProfileId: 2,
      tags: [2, 3],
    });
  });

  it('strips advanced fields on POST /api/requests/media for basic users and forwards validated fields for advanced users', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });

    // 1. Basic viewer — advanced fields are stripped, request succeeds
    const authBasic = setupUser(config.sessionSecret);
    const basicCalls: MockCall[] = [];
    app = await buildApp({
      config,
      db: authBasic.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch({ permissions: 32 }, basicCalls),
      }),
    });

    const basicPost = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: authBasic.headers,
      payload: {
        mediaType: 'tv',
        mediaId: 37854,
        seasons: [1],
        serverId: 1,
        profileId: 10,
        rootFolder: '/anime-dedicated',
        languageProfileId: 2,
        tags: [5],
      },
    });
    expect(basicPost.statusCode).toBe(201);
    const basicCreateCall = basicCalls.find((c) => c.method === 'POST' && c.path === '/api/v1/request');
    expect(basicCreateCall?.body).toEqual({
      mediaType: 'tv',
      mediaId: 37854,
      seasons: [1],
      userId: 9,
    });

    await app.close();
    db?.close();

    // 2. Advanced viewer — valid fields are forwarded; invalid serverId / options are rejected
    const authAdv = setupUser(config.sessionSecret);
    const advCalls: MockCall[] = [];
    app = await buildApp({
      config,
      db: authAdv.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch(
          { permissions: SEERR_PERMISSION.REQUEST_ADVANCED | SEERR_PERMISSION.REQUEST_4K },
          advCalls,
        ),
      }),
    });

    const validPost = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: authAdv.headers,
      payload: {
        mediaType: 'tv',
        mediaId: 37854,
        seasons: [1, 2],
        is4k: false,
        serverId: 0,
        profileId: 2,
        rootFolder: '/anime',
        languageProfileId: 2,
        tags: [2, 3],
      },
    });
    expect(validPost.statusCode).toBe(201);
    const advCreateCall = advCalls.find((c) => c.method === 'POST' && c.path === '/api/v1/request');
    expect(advCreateCall?.body).toEqual({
      mediaType: 'tv',
      mediaId: 37854,
      seasons: [1, 2],
      serverId: 0,
      profileId: 2,
      rootFolder: '/anime',
      languageProfileId: 2,
      tags: [2, 3],
      userId: 9,
    });

    // Invalid serverId is rejected with 400
    const badServerPost = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: authAdv.headers,
      payload: {
        mediaType: 'tv',
        mediaId: 37854,
        seasons: [1],
        serverId: 999,
      },
    });
    expect(badServerPost.statusCode).toBe(400);

    // Invalid profileId is rejected with 400
    const badProfilePost = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: authAdv.headers,
      payload: {
        mediaType: 'tv',
        mediaId: 37854,
        seasons: [1],
        serverId: 0,
        profileId: 999,
      },
    });
    expect(badProfilePost.statusCode).toBe(400);

    // Invalid rootFolder is rejected with 400
    const badFolderPost = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: authAdv.headers,
      payload: {
        mediaType: 'tv',
        mediaId: 37854,
        seasons: [1],
        serverId: 0,
        rootFolder: '/etc/passwd',
      },
    });
    expect(badFolderPost.statusCode).toBe(400);

    // Selecting a 4K server with matching is4k: true succeeds and forwards is4k: true
    const fourKServerPost = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: authAdv.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
        is4k: true,
        serverId: 1,
        profileId: 4,
        rootFolder: '/movies-4k',
        tags: [4],
      },
    });
    expect(fourKServerPost.statusCode).toBe(201);
    const postCalls = advCalls.filter((c) => c.method === 'POST' && c.path === '/api/v1/request');
    expect(postCalls).toHaveLength(2);
    expect(postCalls[1]?.body).toEqual({
      mediaType: 'movie',
      mediaId: 603,
      is4k: true,
      serverId: 1,
      profileId: 4,
      rootFolder: '/movies-4k',
      tags: [4],
      userId: 9,
    });
  });

  it('rejects 4K serverId with 403 when advanced viewer lacks 4K permission', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL,
      SEERR_API_KEY: SEERR_KEY,
    });
    const auth = setupUser(config.sessionSecret);
    const calls: MockCall[] = [];
    app = await buildApp({
      config,
      db: auth.db,
      logger: false,
      startBackgroundWorkers: false,
      seerr: createSeerrClient({
        config,
        fetchImpl: createAdvancedSeerrFetch(
          { permissions: SEERR_PERMISSION.REQUEST_ADVANCED },
          calls,
        ),
      }),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/requests/media',
      headers: auth.headers,
      payload: {
        mediaType: 'movie',
        mediaId: 603,
        serverId: 1, // Radarr 4K
      },
    });
    expect(res.statusCode).toBe(403);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/v1/request')).toBe(false);
  });

  it('returns empty options when Ombi is the active media backend', async () => {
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
        fetchImpl: createAdvancedSeerrFetch({ permissions: SEERR_PERMISSION.ADMIN }, []),
      }),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/requests/media/request-options?mediaType=movie&tmdbId=603',
      headers: auth.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(MediaRequestOptionsSchema.parse(res.json())).toEqual({
      servers: [],
      selected: {
        serverId: null,
        profileId: null,
        rootFolder: null,
        languageProfileId: null,
        tags: [],
      },
      profiles: [],
      rootFolders: [],
      languageProfiles: [],
      tags: [],
      isAnime: false,
      canAdvanced: false,
      can4k: false,
      canRequestAsOtherUser: false,
      canBypassQuota: false,
      users: [],
    });
  });
});
