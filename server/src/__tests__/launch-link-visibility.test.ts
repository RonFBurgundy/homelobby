import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminServicesListResponseSchema,
  EnvServiceSyncResponseSchema,
  ServicesListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations, runMigrationsUpTo, upsertUser } from '../db/index.js';
import { createService } from '../db/services.js';
import { createDefaultIntegrationRegistry } from '../integrations/index.js';
import type { IntegrationDescriptor } from '../integrations/index.js';
import { CSRF_HEADER_NAME, createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import Sqlite from 'better-sqlite3';

const LAN_HOST = '192.168.1.10';

interface TestSession {
  readonly cookieHeader: string;
  readonly csrfToken: string;
}

function fakeStreamer(): IntegrationDescriptor {
  return {
    slug: 'fakestream',
    name: 'FakeStream',
    description: 'A fake second integration on a LAN address',
    categories: ['media'],
    icon: 'film',
    blueprint: {
      healthProbePath: '/health',
      visibility: 'all_users',
      sortOrder: 15,
      actionLabel: 'Stream',
      getUrl: () => 'http://192.168.1.99:9000',
    },
    envKeys: ['FAKESTREAM_URL'],
    capabilities: ['media_requests'],
    create: () => ({}),
  };
}

describe('launch link visibility', () => {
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

  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });

  async function setup(extra: Partial<Parameters<typeof buildApp>[0]> = {}): Promise<{
    server: FastifyInstance;
    database: Database.Database;
    admin: TestSession;
    user: TestSession;
  }> {
    db = openDatabase(':memory:');
    app = await buildApp({ config, db, logger: false, ...extra });
    const session = (plexUserId: string, username: string, role: 'admin' | 'user'): TestSession => {
      const row = upsertUser(db as Database.Database, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role,
      });
      const created = createSession(db as Database.Database, {
        userId: row.id,
        ttlDays: 14,
        sessionSecret: config.sessionSecret,
      });
      return { cookieHeader: `${SESSION_COOKIE_NAME}=${created.rawToken}`, csrfToken: created.csrfToken };
    };
    return {
      server: app,
      database: db,
      admin: session('plex-admin', 'alice', 'admin'),
      user: session('plex-user', 'bob', 'user'),
    };
  }

  function seedLanCard(database: Database.Database) {
    return createService(database, {
      slug: 'lan-card',
      name: 'Lan Card',
      description: '',
      categories: ['media'],
      launchUrl: `http://${LAN_HOST}:5055`,
      extraLinks: [
        { label: 'LAN admin', url: `http://${LAN_HOST}:5056/admin` },
        { label: 'Docs', url: 'https://docs.example.com/lan-card' },
      ],
      appLinks: [{ platform: 'ios', label: 'App Store', url: 'https://apps.apple.com/app/id1' }],
      healthProbeUrl: `http://${LAN_HOST}:5055/health`,
      icon: 'globe',
      visibility: 'all_users',
      allowedSubjects: [],
      sortOrder: 10,
      enabled: true,
    });
  }

  it('migration 56 adds the column with default auto to existing rows', () => {
    const old = new Sqlite(':memory:');
    runMigrationsUpTo(old, 55);
    old
      .prepare(
        `INSERT INTO services (slug, name, description, category, categories, launch_url, action_label, extra_links, app_links, health_probe_url, icon, visibility, allowed_subjects, sort_order, enabled, created_at, updated_at)
         VALUES ('old', 'Old', '', 'media', '["media"]', 'http://192.168.1.5:80', 'Open', '[]', '[]', NULL, 'globe', 'all_users', '[]', 1, 1, 'now', 'now')`,
      )
      .run();
    runMigrations(old);
    const row = old.prepare('SELECT launch_link_visibility AS v FROM services WHERE slug = ?').get('old') as {
      v: string;
    };
    expect(row.v).toBe('auto');
    old.close();
  });

  it('hides LAN launch URL and LAN extra links from users but keeps public links and app links', async () => {
    const { server, database, user } = await setup();
    seedLanCard(database);

    const res = await server.inject({ method: 'GET', url: '/api/services', headers: { cookie: user.cookieHeader } });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(LAN_HOST);
    const [card] = ServicesListResponseSchema.parse(res.json()).services;
    expect(card?.launchUrl).toBeNull();
    expect(card?.launchLinkUsersCanSee).toBe(false);
    expect(card?.extraLinks.map((link) => link.label)).toEqual(['Docs']);
    expect(card?.appLinks).toHaveLength(1);
  });

  it('gives admins the full URL, all extra links and the visibility flag', async () => {
    const { server, database, admin } = await setup();
    seedLanCard(database);

    const res = await server.inject({ method: 'GET', url: '/api/services', headers: { cookie: admin.cookieHeader } });
    const [card] = ServicesListResponseSchema.parse(res.json()).services;
    expect(card?.launchUrl).toBe(`http://${LAN_HOST}:5055`);
    expect(card?.launchLinkUsersCanSee).toBe(false);
    expect(card?.extraLinks).toHaveLength(2);

    const adminRes = await server.inject({
      method: 'GET',
      url: '/api/admin/services',
      headers: { cookie: admin.cookieHeader },
    });
    const [adminCard] = AdminServicesListResponseSchema.parse(adminRes.json()).services;
    expect(adminCard?.launchLinkVisibility).toBe('auto');
    expect(adminCard?.launchUrl).toBe(`http://${LAN_HOST}:5055`);
  });

  it('PATCH launchLinkVisibility shown exposes the LAN URL; hidden hides a public one', async () => {
    const { server, database, admin, user } = await setup();
    const lan = seedLanCard(database);
    const pub = createService(database, {
      slug: 'public-card',
      name: 'Public Card',
      description: '',
      categories: ['media'],
      launchUrl: 'https://seerr.example.com',
      healthProbeUrl: null,
      icon: 'globe',
      visibility: 'all_users',
      allowedSubjects: [],
      sortOrder: 20,
      enabled: true,
    });

    const patch = (id: number, launchLinkVisibility: string) =>
      server.inject({
        method: 'PATCH',
        url: `/api/admin/services/${id}`,
        headers: { cookie: admin.cookieHeader, [CSRF_HEADER_NAME]: admin.csrfToken },
        payload: { launchLinkVisibility },
      });
    expect((await patch(lan.id, 'shown')).statusCode).toBe(200);
    expect((await patch(pub.id, 'hidden')).statusCode).toBe(200);
    expect((await patch(pub.id, 'bogus')).statusCode).toBe(400);

    const res = await server.inject({ method: 'GET', url: '/api/services', headers: { cookie: user.cookieHeader } });
    const bySlug = new Map(ServicesListResponseSchema.parse(res.json()).services.map((s) => [s.slug, s]));
    expect(bySlug.get('lan-card')?.launchUrl).toBe(`http://${LAN_HOST}:5055`);
    expect(bySlug.get('lan-card')?.launchLinkUsersCanSee).toBe(true);
    expect(bySlug.get('public-card')?.launchUrl).toBeNull();
  });

  it('falls back to auto when the stored visibility is corrupt', async () => {
    const { server, database, user } = await setup();
    const lan = seedLanCard(database);
    database.prepare('UPDATE services SET launch_link_visibility = ? WHERE id = ?').run('garbage', lan.id);
    const res = await server.inject({ method: 'GET', url: '/api/services', headers: { cookie: user.cookieHeader } });
    expect(ServicesListResponseSchema.parse(res.json()).services[0]?.launchUrl).toBeNull();
  });

  it('a second registered integration seeded from env defaults to hidden for users, flagged for admins', async () => {
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fakeStreamer());
    const { server, admin, user } = await setup({ integrations });

    const sync = await server.inject({
      method: 'POST',
      url: '/api/admin/services/sync-env',
      headers: { cookie: admin.cookieHeader, [CSRF_HEADER_NAME]: admin.csrfToken },
    });
    expect(sync.statusCode).toBe(200);
    // The app seeds env services at boot, so the explicit sync reports the card as already present.
    const syncBody = EnvServiceSyncResponseSchema.parse(sync.json());
    const seeded =
      syncBody.created.find((s) => s.slug === 'fakestream') ??
      AdminServicesListResponseSchema.parse(
        (
          await server.inject({ method: 'GET', url: '/api/admin/services', headers: { cookie: admin.cookieHeader } })
        ).json(),
      ).services.find((s) => s.slug === 'fakestream');
    expect(seeded?.launchLinkVisibility).toBe('auto');
    expect(seeded?.launchUrl).toBe('http://192.168.1.99:9000');

    const userRes = await server.inject({ method: 'GET', url: '/api/services', headers: { cookie: user.cookieHeader } });
    expect(userRes.body).not.toContain('192.168.1.99');
    const userCard = ServicesListResponseSchema.parse(userRes.json()).services.find((s) => s.slug === 'fakestream');
    expect(userCard?.launchUrl).toBeNull();

    const adminRes = await server.inject({ method: 'GET', url: '/api/services', headers: { cookie: admin.cookieHeader } });
    const adminCard = ServicesListResponseSchema.parse(adminRes.json()).services.find((s) => s.slug === 'fakestream');
    expect(adminCard?.launchUrl).toBe('http://192.168.1.99:9000');
    expect(adminCard?.launchLinkUsersCanSee).toBe(false);
  });
});
