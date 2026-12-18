import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { StatusOverviewResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createService } from '../db/services.js';
import { CSRF_HEADER_NAME, createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createStatusEngine } from '../services/statusEngine.js';

interface TestSession {
  readonly cookieHeader: string;
  readonly csrfToken: string;
}

describe('/api/status and /api/admin/status/refresh routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  async function setupApp(fetchImpl?: typeof fetch): Promise<{
    app: FastifyInstance;
    db: Database.Database;
  }> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    db = openDatabase(':memory:');
    const statusEngine = createStatusEngine({
      db,
      config,
      fetchImpl,
    });
    app = await buildApp({
      config,
      db,
      statusEngine,
      logger: false,
    });
    return { app, db };
  }

  function createUserSession(
    database: Database.Database,
    opts: { plexUserId: string; username: string; role: 'admin' | 'user' },
  ): TestSession {
    const user = upsertUser(database, {
      plexUserId: opts.plexUserId,
      username: opts.username,
      email: `${opts.username}@example.com`,
      thumb: null,
      role: opts.role,
    });
    const session = createSession(database, {
      userId: user.id,
      ttlDays: 14,
      sessionSecret: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }).sessionSecret,
    });
    return {
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('GET /api/status returns 401 when unauthenticated', async () => {
    const { app: server } = await setupApp();

    const res = await server.inject({
      method: 'GET',
      url: '/api/status',
    });

    expect(res.statusCode).toBe(401);
  });

  it('GET /api/status returns user-filtered status overview for regular user vs admin', async () => {
    const { app: server, db: database } = await setupApp();

    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });
    const memberSession = createUserSession(database, {
      plexUserId: 'plex-user-1',
      username: 'member',
      role: 'user',
    });

    createService(database, {
      slug: 'plex',
      name: 'Plex',
      description: 'Media server',
      category: 'media',
      launchUrl: 'https://plex.example.com',
      healthProbeUrl: 'http://192.168.1.11:32400/identity',
      icon: 'tv',
      visibility: 'all_users',
      allowedPlexUserIds: [],
      sortOrder: 10,
      enabled: true,
    });

    createService(database, {
      slug: 'admin-panel',
      name: 'Admin Panel',
      description: 'Internal admin tool',
      category: 'utilities',
      launchUrl: 'https://admin.example.com',
      healthProbeUrl: 'http://192.168.1.51:9000/health',
      icon: 'globe',
      visibility: 'admin_only',
      allowedPlexUserIds: [],
      sortOrder: 20,
      enabled: true,
    });

    const userRes = await server.inject({
      method: 'GET',
      url: '/api/status',
      headers: {
        cookie: memberSession.cookieHeader,
      },
    });
    expect(userRes.statusCode).toBe(200);
    const userPayload = StatusOverviewResponseSchema.parse(userRes.json());
    expect(userPayload.services.map((s) => s.slug)).toEqual(['plex']);
    expect(userPayload.summary.totalCount).toBe(1);
    expect(userPayload.summary.unknownCount).toBe(1);

    const adminRes = await server.inject({
      method: 'GET',
      url: '/api/status',
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(adminRes.statusCode).toBe(200);
    const adminPayload = StatusOverviewResponseSchema.parse(adminRes.json());
    expect(adminPayload.services.map((s) => s.slug)).toEqual(['plex', 'admin-panel']);
    expect(adminPayload.summary.totalCount).toBe(2);
  });

  it('POST /api/admin/status/refresh rejects non-admin (403) and missing CSRF (403)', async () => {
    const { app: server, db: database } = await setupApp();

    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });
    const memberSession = createUserSession(database, {
      plexUserId: 'plex-user-1',
      username: 'member',
      role: 'user',
    });

    const memberRes = await server.inject({
      method: 'POST',
      url: '/api/admin/status/refresh',
      headers: {
        cookie: memberSession.cookieHeader,
        [CSRF_HEADER_NAME]: memberSession.csrfToken,
      },
    });
    expect(memberRes.statusCode).toBe(403);

    const missingCsrfRes = await server.inject({
      method: 'POST',
      url: '/api/admin/status/refresh',
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(missingCsrfRes.statusCode).toBe(403);
  });

  it('POST /api/admin/status/refresh runs fresh probes for admin with valid CSRF and returns updated status', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('ok', { status: 200 }),
    );
    const { app: server, db: database } = await setupApp(fetchMock);

    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });

    createService(database, {
      slug: 'plex',
      name: 'Plex',
      description: 'Media server',
      category: 'media',
      launchUrl: 'https://plex.example.com',
      healthProbeUrl: 'http://192.168.1.11:32400/identity',
      icon: 'tv',
      visibility: 'all_users',
      allowedPlexUserIds: [],
      sortOrder: 10,
      enabled: true,
    });

    const refreshRes = await server.inject({
      method: 'POST',
      url: '/api/admin/status/refresh',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });

    expect(refreshRes.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = StatusOverviewResponseSchema.parse(refreshRes.json());
    expect(payload.summary.overall).toBe('online');
    expect(payload.summary.onlineCount).toBe(1);
    expect(payload.services).toHaveLength(1);
    expect(payload.services[0]?.state).toBe('online');
    expect(payload.services[0]?.statusCode).toBe(200);
    expect(payload.services[0]?.checkedAt).not.toBeNull();
  });
});
