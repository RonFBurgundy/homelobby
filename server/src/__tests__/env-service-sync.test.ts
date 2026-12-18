import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { EnvServiceSyncResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { deleteService, listAllAdminServices, updateService } from '../db/services.js';
import { CSRF_HEADER_NAME, createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { syncServicesFromEnv } from '../services/envServiceSync.js';

interface TestSession {
  readonly cookieHeader: string;
  readonly csrfToken: string;
}

describe('envServiceSync', () => {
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

  function createUserSession(
    database: Database.Database,
    sessionSecret: string,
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
      sessionSecret,
    });
    return {
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('seeds all configured services with expected metadata and health probe URLs', () => {
    db = openDatabase(':memory:');
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://192.168.1.10:32400/',
      SEERR_URL: 'https://seerr.example.com/',
      TRACKSEERR_URL: 'http://192.168.1.11:5055',
      CALIBRE_WEB_URL: 'http://192.168.1.12:8083/',
      SHELFMARK_URL: 'http://192.168.1.13:8084',
      TAUTULLI_URL: 'http://192.168.1.14:8181',
      UPTIME_KUMA_URL: 'http://192.168.1.15:3001/',
    });

    const result = syncServicesFromEnv(db, config);

    expect(result.skippedSlugs).toEqual([]);
    expect(result.created).toHaveLength(7);

    const bySlug = new Map(result.created.map((item) => [item.slug, item]));

    const plex = bySlug.get('plex');
    expect(plex).toMatchObject({
      slug: 'plex',
      name: 'Plex',
      categories: ['media'],
      icon: 'tv',
      launchUrl: 'http://192.168.1.10:32400',
      healthProbeUrl: 'http://192.168.1.10:32400/identity',
      visibility: 'all_users',
      sortOrder: 10,
      actionLabel: 'Watch',
    });

    const seerr = bySlug.get('seerr');
    expect(seerr).toMatchObject({
      slug: 'seerr',
      name: 'Seerr',
      categories: ['requests', 'media'],
      icon: 'film',
      launchUrl: 'https://seerr.example.com',
      healthProbeUrl: 'https://seerr.example.com/api/v1/status',
      visibility: 'all_users',
      sortOrder: 20,
      actionLabel: 'Request',
    });

    const trackseerr = bySlug.get('trackseerr');
    expect(trackseerr).toMatchObject({
      slug: 'trackseerr',
      categories: ['requests', 'music'],
      icon: 'music',
      healthProbeUrl: 'http://192.168.1.11:5055/api/health',
      visibility: 'all_users',
      sortOrder: 30,
    });

    const calibreWeb = bySlug.get('calibre-web');
    expect(calibreWeb).toMatchObject({
      slug: 'calibre-web',
      categories: ['books'],
      icon: 'book',
      launchUrl: 'http://192.168.1.12:8083',
      healthProbeUrl: 'http://192.168.1.12:8083',
      visibility: 'all_users',
      sortOrder: 40,
      actionLabel: 'Read',
    });

    const shelfmark = bySlug.get('shelfmark');
    expect(shelfmark).toMatchObject({
      slug: 'shelfmark',
      categories: ['books', 'audiobooks', 'requests'],
      icon: 'headphones',
      healthProbeUrl: 'http://192.168.1.13:8084/api/health',
      visibility: 'admin_only',
      sortOrder: 50,
    });

    const tautulli = bySlug.get('tautulli');
    expect(tautulli).toMatchObject({
      slug: 'tautulli',
      categories: ['utilities'],
      icon: 'server',
      healthProbeUrl: 'http://192.168.1.14:8181/status',
      visibility: 'admin_only',
      sortOrder: 80,
    });

    const uptimeKuma = bySlug.get('uptime-kuma');
    expect(uptimeKuma).toMatchObject({
      slug: 'uptime-kuma',
      categories: ['utilities'],
      icon: 'sparkles',
      launchUrl: 'http://192.168.1.15:3001',
      healthProbeUrl: 'http://192.168.1.15:3001',
      visibility: 'admin_only',
      sortOrder: 90,
    });
  });

  it('is idempotent and preserves manual edits to existing services', () => {
    db = openDatabase(':memory:');
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://192.168.1.10:32400',
      SEERR_URL: 'https://seerr.example.com',
    });

    const first = syncServicesFromEnv(db, config);
    expect(first.created).toHaveLength(2);

    const plex = first.created.find((item) => item.slug === 'plex');
    expect(plex).toBeDefined();
    if (!plex) {
      throw new Error('Expected plex service to be created');
    }

    updateService(db, plex.id, {
      name: 'Custom Plex Name',
      launchUrl: 'https://plex.custom.example.com',
    });

    const second = syncServicesFromEnv(db, config);
    expect(second.created).toHaveLength(0);
    expect(second.skippedSlugs).toEqual(['plex', 'seerr']);

    const all = listAllAdminServices(db);
    const updatedPlex = all.find((item) => item.slug === 'plex');
    expect(updatedPlex?.name).toBe('Custom Plex Name');
    expect(updatedPlex?.launchUrl).toBe('https://plex.custom.example.com');
  });

  it('skips SSRF-blocked or invalid URLs without throwing', () => {
    db = openDatabase(':memory:');
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://169.254.169.254/latest/meta-data',
      SEERR_URL: 'ftp://seerr.example.com',
      TAUTULLI_URL: 'http://192.168.1.14:8181',
    });

    const result = syncServicesFromEnv(db, config);

    expect(result.created).toHaveLength(1);
    expect(result.created[0]?.slug).toBe('tautulli');
    expect(result.skippedSlugs).toEqual([]);
  });

  it('POST /api/admin/services/sync-env enforces auth, admin role, and CSRF, and syncs missing services', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://192.168.1.10:32400',
      SEERR_URL: 'https://seerr.example.com',
    });
    db = openDatabase(':memory:');
    app = await buildApp({
      config,
      db,
      logger: false,
    });

    // Startup sync should have seeded plex and seerr
    const seeded = listAllAdminServices(db);
    expect(seeded.map((s) => s.slug)).toEqual(['plex', 'seerr']);

    // Delete seerr so the admin sync endpoint has something to create
    const seerrService = seeded.find((s) => s.slug === 'seerr');
    expect(seerrService).toBeDefined();
    if (seerrService) {
      deleteService(db, seerrService.id);
    }

    // 1. Unauthenticated -> 401
    const unauthRes = await app.inject({
      method: 'POST',
      url: '/api/admin/services/sync-env',
    });
    expect(unauthRes.statusCode).toBe(401);

    // 2. Non-admin -> 403
    const userSession = createUserSession(db, config.sessionSecret, {
      plexUserId: 'plex-user-1',
      username: 'member',
      role: 'user',
    });
    const userRes = await app.inject({
      method: 'POST',
      url: '/api/admin/services/sync-env',
      headers: {
        cookie: userSession.cookieHeader,
        [CSRF_HEADER_NAME]: userSession.csrfToken,
      },
    });
    expect(userRes.statusCode).toBe(403);

    // 3. Admin without CSRF -> 403
    const adminSession = createUserSession(db, config.sessionSecret, {
      plexUserId: 'plex-admin-1',
      username: 'alice',
      role: 'admin',
    });
    const noCsrfRes = await app.inject({
      method: 'POST',
      url: '/api/admin/services/sync-env',
      headers: {
        cookie: adminSession.cookieHeader,
      },
    });
    expect(noCsrfRes.statusCode).toBe(403);

    // 4. Admin with CSRF -> 200 and creates missing seerr while skipping plex
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/admin/services/sync-env',
      headers: {
        cookie: adminSession.cookieHeader,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(okRes.statusCode).toBe(200);
    const parsed = EnvServiceSyncResponseSchema.parse(okRes.json());
    expect(parsed.created).toHaveLength(1);
    expect(parsed.created[0]?.slug).toBe('seerr');
    expect(parsed.skippedSlugs).toEqual(['plex']);
  });
});
