import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminServiceItemSchema,
  AdminServicesListResponseSchema,
  ServicesListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createService } from '../db/services.js';
import { CSRF_HEADER_NAME, createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

interface TestSession {
  readonly cookieHeader: string;
  readonly csrfToken: string;
}

describe('/api/services and /api/admin/services routes', () => {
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

  async function setupApp(): Promise<{ app: FastifyInstance; db: Database.Database }> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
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

  it('GET /api/services returns 401 when unauthenticated', async () => {
    const { app: server } = await setupApp();

    const res = await server.inject({
      method: 'GET',
      url: '/api/services',
    });

    expect(res.statusCode).toBe(401);
  });

  it('GET /api/admin/services returns 403 for non-admin user', async () => {
    const { app: server, db: database } = await setupApp();
    const userSession = createUserSession(database, {
      plexUserId: 'plex-user-1',
      username: 'member',
      role: 'user',
    });

    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/services',
      headers: {
        cookie: userSession.cookieHeader,
      },
    });

    expect(res.statusCode).toBe(403);
  });

  it('POST/PATCH/DELETE /api/admin/services enforce CSRF token (403 without header)', async () => {
    const { app: server, db: database } = await setupApp();
    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });

    const created = createService(database, {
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

    const postRes = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
      },
      payload: {
        slug: 'overseerr',
        name: 'Overseerr',
        category: 'requests',
        launchUrl: 'https://requests.example.com',
      },
    });
    expect(postRes.statusCode).toBe(403);

    const patchRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/services/${created.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
      },
      payload: {
        name: 'Plex Updated',
      },
    });
    expect(patchRes.statusCode).toBe(403);

    const deleteRes = await server.inject({
      method: 'DELETE',
      url: `/api/admin/services/${created.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(deleteRes.statusCode).toBe(403);
  });

  it('POST /api/admin/services rejects SSRF-blocked launchUrl or healthProbeUrl with 400', async () => {
    const { app: server, db: database } = await setupApp();
    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });

    const blockedLaunchRes = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        slug: 'bad-launch',
        name: 'Bad Launch',
        category: 'utilities',
        launchUrl: 'http://169.254.169.254/latest/meta-data',
      },
    });
    expect(blockedLaunchRes.statusCode).toBe(400);

    const blockedProbeRes = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        slug: 'bad-probe',
        name: 'Bad Probe',
        category: 'utilities',
        launchUrl: 'https://status.example.com',
        healthProbeUrl: 'http://metadata.google.internal/computeMetadata/v1/',
      },
    });
    expect(blockedProbeRes.statusCode).toBe(400);

    const embeddedCredsRes = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        slug: 'bad-creds',
        name: 'Bad Creds',
        category: 'utilities',
        launchUrl: 'https://user:pass@status.example.com',
      },
    });
    expect(embeddedCredsRes.statusCode).toBe(400);
  });

  it('admin can create, list, update, and delete services; duplicate slug returns 409; missing id returns 404', async () => {
    const { app: server, db: database } = await setupApp();
    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });

    const createRes = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        slug: 'tautulli',
        name: 'Tautulli',
        description: 'Plex monitoring',
        category: 'utilities',
        launchUrl: 'https://tautulli.example.com',
        healthProbeUrl: 'http://192.168.1.11:8181/api/v2',
        icon: 'server',
        visibility: 'admin_only',
        sortOrder: 20,
        enabled: true,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json<{ service: unknown }>();
    const createdService = AdminServiceItemSchema.parse(createdBody.service);
    expect(createdService.slug).toBe('tautulli');
    expect(createdService.healthProbeUrl).toBe('http://192.168.1.11:8181/api/v2');

    // Duplicate slug -> 409
    const dupRes = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        slug: 'tautulli',
        name: 'Tautulli Duplicate',
        category: 'utilities',
        launchUrl: 'https://tautulli2.example.com',
      },
    });
    expect(dupRes.statusCode).toBe(409);

    // List all admin services
    const listRes = await server.inject({
      method: 'GET',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = AdminServicesListResponseSchema.parse(listRes.json());
    expect(listBody.services).toHaveLength(1);
    expect(listBody.services[0]?.id).toBe(createdService.id);

    // Update service
    const patchRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/services/${createdService.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: {
        name: 'Tautulli Stats',
        healthProbeUrl: null,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updatedBody = patchRes.json<{ service: unknown }>();
    const updatedService = AdminServiceItemSchema.parse(updatedBody.service);
    expect(updatedService.name).toBe('Tautulli Stats');
    expect(updatedService.healthProbeUrl).toBeNull();

    // Invalid id -> 400
    const badIdRes = await server.inject({
      method: 'PATCH',
      url: '/api/admin/services/not-a-number',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: { name: 'Ignored' },
    });
    expect(badIdRes.statusCode).toBe(400);

    // Missing id -> 404 on PATCH and DELETE
    const missingPatchRes = await server.inject({
      method: 'PATCH',
      url: '/api/admin/services/99999',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
      payload: { name: 'Missing' },
    });
    expect(missingPatchRes.statusCode).toBe(404);

    const missingDeleteRes = await server.inject({
      method: 'DELETE',
      url: '/api/admin/services/99999',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(missingDeleteRes.statusCode).toBe(404);

    // Delete service
    const deleteRes = await server.inject({
      method: 'DELETE',
      url: `/api/admin/services/${createdService.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json()).toEqual({ ok: true });

    // Confirm deleted
    const afterDeleteList = await server.inject({
      method: 'GET',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(afterDeleteList.statusCode).toBe(200);
    expect(AdminServicesListResponseSchema.parse(afterDeleteList.json()).services).toHaveLength(0);
  });

  it('GET /api/services filters admin_only, allowlist, and disabled services per user and never exposes healthProbeUrl', async () => {
    const { app: server, db: database } = await setupApp();
    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });
    const allowedUserSession = createUserSession(database, {
      plexUserId: 'plex-user-allowed',
      username: 'alice',
      role: 'user',
    });
    const otherUserSession = createUserSession(database, {
      plexUserId: 'plex-user-other',
      username: 'bob',
      role: 'user',
    });

    createService(database, {
      slug: 'plex',
      name: 'Plex',
      description: 'Public to all authed users',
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
      slug: 'tautulli',
      name: 'Tautulli',
      description: 'Admin only',
      category: 'utilities',
      launchUrl: 'https://tautulli.example.com',
      healthProbeUrl: 'http://192.168.1.11:8181/status',
      icon: 'server',
      visibility: 'admin_only',
      allowedPlexUserIds: [],
      sortOrder: 20,
      enabled: true,
    });

    createService(database, {
      slug: 'audiobookshelf',
      name: 'Audiobookshelf',
      description: 'Allowlist only',
      category: 'audiobooks',
      launchUrl: 'https://abs.example.com',
      healthProbeUrl: 'http://192.168.1.11:13378/healthcheck',
      icon: 'headphones',
      visibility: 'allowlist',
      allowedPlexUserIds: ['plex-user-allowed'],
      sortOrder: 30,
      enabled: true,
    });

    createService(database, {
      slug: 'disabled-svc',
      name: 'Disabled Service',
      description: 'Should not appear for anyone',
      category: 'other',
      launchUrl: 'https://disabled.example.com',
      healthProbeUrl: 'http://192.168.1.11:9999/health',
      icon: 'globe',
      visibility: 'all_users',
      allowedPlexUserIds: [],
      sortOrder: 40,
      enabled: false,
    });

    // Admin sees all enabled services (plex, tautulli, audiobookshelf), not disabled-svc
    const adminRes = await server.inject({
      method: 'GET',
      url: '/api/services',
      headers: { cookie: adminSession.cookieHeader },
    });
    expect(adminRes.statusCode).toBe(200);
    const adminRaw = adminRes.json<{ services: Array<Record<string, unknown>> }>();
    const adminParsed = ServicesListResponseSchema.parse(adminRaw);
    expect(adminParsed.services.map((s) => s.slug)).toEqual(['plex', 'tautulli', 'audiobookshelf']);
    for (const item of adminRaw.services) {
      expect('healthProbeUrl' in item).toBe(false);
      expect('allowedPlexUserIds' in item).toBe(false);
    }

    // Allowed user sees plex + audiobookshelf
    const aliceRes = await server.inject({
      method: 'GET',
      url: '/api/services',
      headers: { cookie: allowedUserSession.cookieHeader },
    });
    expect(aliceRes.statusCode).toBe(200);
    const aliceRaw = aliceRes.json<{ services: Array<Record<string, unknown>> }>();
    const aliceParsed = ServicesListResponseSchema.parse(aliceRaw);
    expect(aliceParsed.services.map((s) => s.slug)).toEqual(['plex', 'audiobookshelf']);
    for (const item of aliceRaw.services) {
      expect('healthProbeUrl' in item).toBe(false);
      expect('allowedPlexUserIds' in item).toBe(false);
    }

    // Other user sees only plex
    const bobRes = await server.inject({
      method: 'GET',
      url: '/api/services',
      headers: { cookie: otherUserSession.cookieHeader },
    });
    expect(bobRes.statusCode).toBe(200);
    const bobRaw = bobRes.json<{ services: Array<Record<string, unknown>> }>();
    const bobParsed = ServicesListResponseSchema.parse(bobRaw);
    expect(bobParsed.services.map((s) => s.slug)).toEqual(['plex']);
    for (const item of bobRaw.services) {
      expect('healthProbeUrl' in item).toBe(false);
      expect('allowedPlexUserIds' in item).toBe(false);
    }
  });

  it('supports multiple categories, custom actionLabel, extraLinks, and SSRF validation on extraLinks', async () => {
    const { app: server, db: database } = await setupApp();

    const adminSession = createUserSession(database, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });

    const createRes = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: {
        cookie: adminSession.cookieHeader,
        'x-csrf-token': adminSession.csrfToken,
      },
      payload: {
        slug: 'trackseerr',
        name: 'TrackSeerr',
        description: 'Music discovery and requests',
        categories: ['music', 'requests'],
        launchUrl: 'https://trackseerr.example.com',
        actionLabel: 'Open TrackSeerr',
        extraLinks: [
          { label: 'Get Plexamp', url: 'https://www.plex.tv/plexamp/' },
        ],
        icon: 'music',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<{
      service: {
        id: number;
        category: string;
        categories: string[];
        actionLabel: string;
        extraLinks: Array<{ label: string; url: string }>;
      };
    }>().service;

    expect(created.category).toBe('music');
    expect(created.categories).toEqual(['music', 'requests']);
    expect(created.actionLabel).toBe('Open TrackSeerr');
    expect(created.extraLinks).toEqual([
      { label: 'Get Plexamp', url: 'https://www.plex.tv/plexamp/' },
    ]);

    // Reject SSRF-unsafe extraLink URL
    const ssrfRes = await server.inject({
      method: 'PATCH',
      url: `/api/admin/services/${created.id}`,
      headers: {
        cookie: adminSession.cookieHeader,
        'x-csrf-token': adminSession.csrfToken,
      },
      payload: {
        extraLinks: [
          { label: 'Bad', url: 'http://169.254.169.254/latest/meta-data/' },
        ],
      },
    });
    expect(ssrfRes.statusCode).toBe(400);
  });
});
