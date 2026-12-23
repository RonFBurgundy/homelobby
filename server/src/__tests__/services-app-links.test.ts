import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations, runMigrationsUpTo, upsertUser } from '../db/index.js';
import { createService, getAdminServiceById, listVisibleServicesForUser } from '../db/services.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('service app links', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    db?.close();
    db = undefined;
  });

  async function setup(): Promise<{ app: FastifyInstance; db: Database.Database }> {
    db = openDatabase(':memory:');
    app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }),
      db,
      logger: false,
    });
    return { app, db };
  }

  function session(database: Database.Database, role: 'admin' | 'user', id: string) {
    const user = upsertUser(database, {
      plexUserId: id,
      username: id,
      email: `${id}@example.com`,
      thumb: null,
      role,
    });
    const s = createSession(database, {
      userId: user.id,
      ttlDays: 14,
      sessionSecret: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }).sessionSecret,
    });
    return { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
  }

  const base = {
    slug: 'plex',
    name: 'Plex',
    categories: ['media'],
    launchUrl: 'https://plex.example.com',
    icon: 'tv',
  };

  it('migration 35 adds app_links to an existing database with default []', () => {
    const old = new Database(':memory:');
    runMigrationsUpTo(old, 34);
    old.prepare(
      `INSERT INTO services (slug, name, description, category, categories, launch_url, icon, visibility, allowed_plex_user_ids, sort_order, enabled, created_at, updated_at)
       VALUES ('x','X','', 'media','["media"]','https://x.example.com','globe','all_users','[]',1,1,'t','t')`,
    ).run();
    runMigrations(old);
    const row = old.prepare<[], { app_links: string }>('SELECT app_links FROM services').get();
    expect(row?.app_links).toBe('[]');
    expect(getAdminServiceById(old, 1)?.appLinks).toEqual([]);
    old.close();
  });

  it('persists app links and exposes them to regular users', async () => {
    const { app: server, db: database } = await setup();
    const admin = session(database, 'admin', 'admin-1');
    const res = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
      payload: {
        ...base,
        appLinks: [
          { platform: 'ios', label: 'Plex app', url: 'plex://' },
          { platform: 'android', label: 'Play Store', url: 'https://play.google.com/store/apps/details?id=com.plexapp.android' },
          { platform: 'desktop', label: 'Web app', url: 'https://plex.example.com/web' },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    const user = upsertUser(database, {
      plexUserId: 'u1',
      username: 'u1',
      email: 'u1@example.com',
      thumb: null,
      role: 'user',
    });
    const visible = listVisibleServicesForUser(database, user);
    expect(visible[0]?.appLinks).toHaveLength(3);
  });

  it.each([
    ['http scheme', 'http://apps.apple.com/x'],
    ['javascript', 'javascript:alert(1)'],
    ['credentials', 'plex://u:p@host'],
    ['LAN host', 'https://192.168.1.10/app'],
    ['.local host', 'https://plex.local/app'],
    ['unlisted public host', 'https://evil.example.org/app'],
    ['metadata host', 'https://169.254.169.254/'],
  ])('rejects app link: %s', async (_name, url) => {
    const { app: server, db: database } = await setup();
    const admin = session(database, 'admin', 'admin-2');
    const res = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
      payload: { ...base, appLinks: [{ platform: 'any', label: 'Bad', url }] },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects more than 4 app links', async () => {
    const { app: server, db: database } = await setup();
    const admin = session(database, 'admin', 'admin-3');
    const res = await server.inject({
      method: 'POST',
      url: '/api/admin/services',
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
      payload: {
        ...base,
        appLinks: Array.from({ length: 5 }, (_, i) => ({ platform: 'any', label: `L${i}`, url: 'plex://' })),
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('PATCH validates against the stored launch host and enforces admin + CSRF', async () => {
    const { app: server, db: database } = await setup();
    const admin = session(database, 'admin', 'admin-4');
    const regular = session(database, 'user', 'user-4');
    const created = createService(database, {
      slug: 'plex',
      name: 'Plex',
      description: '',
      categories: ['media'],
      launchUrl: 'https://plex.example.com',
      healthProbeUrl: null,
      icon: 'tv',
      visibility: 'all_users',
      allowedPlexUserIds: [],
      sortOrder: 1,
      enabled: true,
    });
    const url = `/api/admin/services/${created.id}`;
    const payload = { appLinks: [{ platform: 'any', label: 'Web', url: 'https://plex.example.com/app' }] };

    expect((await server.inject({ method: 'PATCH', url, headers: { cookie: regular.cookie, 'x-csrf-token': regular.csrf }, payload })).statusCode).toBe(403);
    expect((await server.inject({ method: 'PATCH', url, headers: { cookie: admin.cookie }, payload })).statusCode).toBe(403);
    const ok = await server.inject({ method: 'PATCH', url, headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf }, payload });
    expect(ok.statusCode).toBe(200);
    expect(getAdminServiceById(database, created.id)?.appLinks).toHaveLength(1);

    const bad = await server.inject({
      method: 'PATCH',
      url,
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
      payload: { appLinks: [{ platform: 'any', label: 'Web', url: 'https://other.example.org/app' }] },
    });
    expect(bad.statusCode).toBe(400);
  });
});
