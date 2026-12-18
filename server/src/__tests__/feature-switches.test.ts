import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  AdminFeaturesResponseSchema,
  FeaturesResponseSchema,
  type AdminFeatureItem,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import { createFeatureMatcher } from '../security/featureGuard.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type CreatedSession,
} from '../security/sessions.js';
import {
  createFeatureService,
  DISABLED_FEATURES_KEY,
} from '../services/features/index.js';
import { listRoutes } from './helpers/routeInventory.js';

const ALL_ENV: Record<string, string> = {
  SEERR_URL: 'http://seerr.test',
  SEERR_API_KEY: 'k',
  TRACKSEERR_URL: 'http://trackseerr.test',
  TRACKSEERR_API_KEY: 'k',
  TRACKSEERR_INTERNAL_SECRET: 's',
  CALIBRE_WEB_URL: 'http://calibre.test',
  CALIBRE_WEB_USERNAME: 'u',
  CALIBRE_WEB_PASSWORD: 'p',
  AUDIOBOOKSHELF_URL: 'http://abs.test',
  AUDIOBOOKSHELF_API_KEY: 'k',
  SHELFMARK_URL: 'http://shelfmark.test',
  TAUTULLI_URL: 'http://tautulli.test',
  TAUTULLI_API_KEY: 'k',
};

const MUSIC_PREFIXES = ['/api/requests/music', '/api/account/music', '/api/account/trackseerr'];

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly user: { readonly cookie: string; readonly csrf: string };
  readonly admin: { readonly cookie: string; readonly csrf: string };
}

let apps: FastifyInstance[] = [];
let callCount = 0;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // No test may reach a real host; any upstream call fails loudly and is counted.
  fetchSpy = vi.fn(async () => {
    throw new Error('network access is not allowed in tests');
  });
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
  vi.unstubAllGlobals();
});

function identity(session: CreatedSession): { cookie: string; csrf: string } {
  return { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
}

async function setup(
  env: Record<string, string> = ALL_ENV,
  extra: { readonly db?: Database.Database; readonly descriptors?: readonly IntegrationDescriptor[] } = {},
): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
  const db = extra.db ?? openDatabase(':memory:');
  const alice = upsertUser(db, {
    plexUserId: 'plex-alice',
    username: 'alice',
    email: 'alice@example.com',
    thumb: null,
    role: 'user',
  });
  const root = upsertUser(db, {
    plexUserId: 'plex-root',
    username: 'root',
    email: 'root@example.com',
    thumb: null,
    role: 'admin',
  });
  const integrations = createDefaultIntegrationRegistry();
  for (const descriptor of extra.descriptors ?? []) integrations.register(descriptor);
  const app = await buildApp({
    config,
    db,
    integrations,
    logger: false,
    startBackgroundWorkers: false,
  });
  apps.push(app);
  return {
    app,
    db,
    user: identity(createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret)),
    admin: identity(createSession(db, { userId: root.id, ttlDays: 7 }, config.sessionSecret)),
  };
}

async function setEnabled(h: Harness, id: string, enabled: boolean): Promise<number> {
  const res = await h.app.inject({
    method: 'PUT',
    url: `/api/admin/features/${id}`,
    headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
    payload: { enabled },
  });
  return res.statusCode;
}

async function call(
  h: Harness,
  who: 'user' | 'admin',
  method: string,
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const identityOf = h[who];
  const res = await h.app.inject({
    method: method as 'GET',
    url,
    // A fresh client address per call keeps long sweeps under the global rate limit.
    remoteAddress: `10.1.${Math.floor(callCount / 250)}.${(callCount += 1) % 250}`,
    headers: { cookie: identityOf.cookie, [CSRF_HEADER_NAME]: identityOf.csrf },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = res.json();
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: res.statusCode, body };
}

const isOff = (r: { status: number; body: Record<string, unknown> }): boolean =>
  r.status === 403 && r.body.code === 'feature_disabled';

async function adminItems(h: Harness): Promise<AdminFeatureItem[]> {
  const res = await h.app.inject({
    method: 'GET',
    url: '/api/admin/features',
    headers: { cookie: h.admin.cookie },
  });
  return AdminFeaturesResponseSchema.parse(res.json()).features;
}

function routesUnder(app: FastifyInstance, prefixes: readonly string[]): Array<[string, string]> {
  return listRoutes(app)
    .map((line): [string, string] => {
      const [method = '', url = ''] = line.split(' ');
      return [method, url];
    })
    .filter(([, url]) =>
      prefixes.some((prefix) => url === prefix || url.startsWith(`${prefix}/`)),
    )
    .map(([method, url]): [string, string] => [method, url.replace(/:[A-Za-z]+/g, '1')]);
}

describe('migration 023_app_settings', () => {
  it('creates app_settings on a fresh database', () => {
    const db = openDatabase(':memory:');
    const cols = db.prepare<[], { name: string }>("SELECT name FROM pragma_table_info('app_settings')").all();
    expect(cols.map((c) => c.name)).toEqual(['key', 'value_json', 'updated_at']);
    db.close();
  });

  it('creates app_settings on a database at version 22', () => {
    const db = openDatabase(':memory:');
    db.exec('DROP TABLE app_settings; DELETE FROM schema_migrations WHERE version = 23;');
    expect(
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'app_settings'").get(),
    ).toBeUndefined();
    runMigrations(db);
    db.prepare("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('k', '1', 'now')").run();
    const row = db
      .prepare<[], { name: string }>('SELECT name FROM schema_migrations WHERE version = 23')
      .get();
    expect(row?.name).toBe('023_app_settings');
    db.close();
  });
});

describe('admin feature routes', () => {
  it('require a session, an admin and a CSRF token', async () => {
    const h = await setup();
    const anonGet = await h.app.inject({ method: 'GET', url: '/api/admin/features' });
    const anonPut = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/features/music',
      payload: { enabled: false },
    });
    expect([anonGet.statusCode, anonPut.statusCode]).toEqual([401, 401]);

    expect((await call(h, 'user', 'GET', '/api/admin/features')).status).toBe(403);
    expect((await call(h, 'user', 'PUT', '/api/admin/features/music', { enabled: false })).status).toBe(403);

    const noCsrf = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/features/music',
      headers: { cookie: h.admin.cookie },
      payload: { enabled: false },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect((await adminItems(h)).find((f) => f.id === 'music')?.enabled).toBe(true);
  });

  it('returns 404 for an unknown id and 400 for a malformed or padded body', async () => {
    const h = await setup();
    expect(await setEnabled(h, 'nonsense', false)).toBe(404);
    for (const payload of [{ enabled: false, extra: 1 }, { enabled: 'no' }, {}]) {
      const res = await call(h, 'admin', 'PUT', '/api/admin/features/music', payload);
      expect(res.status).toBe(400);
    }
    expect((await adminItems(h)).find((f) => f.id === 'music')?.enabled).toBe(true);
  });

  it('lists labels, descriptions, configured and enabled, and returns the full list on update', async () => {
    const h = await setup();
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/features/music',
      headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
      payload: { enabled: false },
    });
    expect(res.statusCode).toBe(200);
    const items = AdminFeaturesResponseSchema.parse(res.json()).features;
    expect(items.find((f) => f.id === 'music')).toMatchObject({
      label: 'Music',
      configured: true,
      enabled: false,
    });
    expect(items.map((f) => f.id)).toEqual(expect.arrayContaining(['status', 'upgrades', 'issues', 'books']));
    expect(items.every((f) => f.label.length > 0)).toBe(true);
  });
});

describe('a switched-off feature', () => {
  it('refuses every route under its prefixes for users and admins, calls no upstream, and restores on re-enable', async () => {
    const h = await setup();
    const routes = routesUnder(h.app, MUSIC_PREFIXES);
    expect(routes.length).toBeGreaterThan(30);

    expect(await setEnabled(h, 'music', false)).toBe(200);
    const features = FeaturesResponseSchema.parse(
      (await call(h, 'user', 'GET', '/api/features')).body,
    );
    expect(features.features.find((f) => f.id === 'music')?.available).toBe(false);

    for (const who of ['user', 'admin'] as const) {
      for (const [method, url] of routes) {
        const res = await call(h, who, method, url, method === 'GET' || method === 'DELETE' ? undefined : {});
        expect(isOff(res), `${who} ${method} ${url} -> ${res.status}`).toBe(true);
        expect(res.body.error).toBe('This feature is turned off');
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(await setEnabled(h, 'music', true)).toBe(200);
    const back = await call(h, 'user', 'GET', '/api/requests/music/search?q=a');
    expect(isOff(back)).toBe(false);
    expect(
      FeaturesResponseSchema.parse((await call(h, 'user', 'GET', '/api/features')).body).features.find(
        (f) => f.id === 'music',
      )?.available,
    ).toBe(true);
  });

  it('still answers 401 to a signed-out caller and never exposes the switch', async () => {
    const h = await setup();
    await setEnabled(h, 'music', false);
    for (const [method, url] of [
      ['GET', '/api/requests/music/search?q=a'],
      ['POST', '/api/requests/music'],
      ['GET', '/api/account/trackseerr/location'],
    ] as const) {
      const res = await h.app.inject({ method, url });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('keeps stored records and leaves admin routes reachable', async () => {
    const h = await setup();
    await setEnabled(h, 'issues', false);
    expect(isOff(await call(h, 'user', 'GET', '/api/issues'))).toBe(true);
    expect((await call(h, 'admin', 'GET', '/api/admin/features')).status).toBe(200);
    expect(
      h.db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM users').get()?.n,
    ).toBeGreaterThan(0);
  });
});

describe('books and audiobooks share /api/requests/books', () => {
  const book = (kind: string): { kind: string; title: string } => ({ kind, title: 'Dune' });

  it('books off, audiobooks on', async () => {
    const h = await setup();
    await setEnabled(h, 'books', false);
    expect(isOff(await call(h, 'user', 'GET', '/api/requests/books'))).toBe(false);
    expect(isOff(await call(h, 'user', 'GET', '/api/audiobooks'))).toBe(false);
    expect(isOff(await call(h, 'user', 'GET', '/api/books/collections'))).toBe(true);
    expect(isOff(await call(h, 'user', 'POST', '/api/requests/books', book('ebook')))).toBe(true);
    expect(isOff(await call(h, 'user', 'POST', '/api/requests/books', book('audiobook')))).toBe(false);
  });

  it('audiobooks off, books on', async () => {
    const h = await setup();
    await setEnabled(h, 'audiobooks', false);
    expect(isOff(await call(h, 'user', 'GET', '/api/requests/books'))).toBe(false);
    expect(isOff(await call(h, 'user', 'GET', '/api/books/collections'))).toBe(false);
    expect(isOff(await call(h, 'user', 'GET', '/api/audiobooks'))).toBe(true);
    expect(isOff(await call(h, 'user', 'POST', '/api/requests/books', book('audiobook')))).toBe(true);
    expect(isOff(await call(h, 'user', 'POST', '/api/requests/books', book('ebook')))).toBe(false);
  });

  it('both off refuses the shared prefix', async () => {
    const h = await setup();
    await setEnabled(h, 'books', false);
    await setEnabled(h, 'audiobooks', false);
    expect(isOff(await call(h, 'user', 'GET', '/api/requests/books'))).toBe(true);
  });

  it('e-reader delivery is ruled by its own switch, not books (longest prefix)', async () => {
    const h = await setup({ ...ALL_ENV, SMTP_HOST: 'smtp.test', SMTP_FROM: 'a@b.test' });
    await setEnabled(h, 'ereader_delivery', false);
    expect(isOff(await call(h, 'user', 'GET', '/api/books/ereaders'))).toBe(true);
    expect(isOff(await call(h, 'user', 'POST', '/api/books/1/send', {}))).toBe(true);
    expect(isOff(await call(h, 'user', 'GET', '/api/books/collections'))).toBe(false);
    await setEnabled(h, 'ereader_delivery', true);
    await setEnabled(h, 'books', false);
    expect(isOff(await call(h, 'user', 'GET', '/api/books/ereaders'))).toBe(false);
    expect(isOff(await call(h, 'user', 'GET', '/api/books/collections'))).toBe(true);
  });
});

describe('createFeatureMatcher', () => {
  const match = createFeatureMatcher([
    { featureId: 'books', prefixes: ['/api/books', '/api/requests/books'] },
    { featureId: 'audiobooks', prefixes: ['/api/requests/books'] },
    { featureId: 'ereader', prefixes: ['/api/books/ereaders'] },
    { featureId: 'trap', prefixes: ['/api/admin/thing'] },
  ]);

  it('matches whole path segments only', () => {
    expect(match('/api/books')).toEqual(['books']);
    expect(match('/api/books/1/cover')).toEqual(['books']);
    expect(match('/api/bookshelf')).toEqual([]);
    expect(match('/api/booksy/1')).toEqual([]);
  });

  it('returns every feature claiming the same prefix', () => {
    expect([...match('/api/requests/books/search')].sort()).toEqual(['audiobooks', 'books']);
  });

  it('lets the longest prefix decide', () => {
    expect(match('/api/books/ereaders')).toEqual(['ereader']);
    expect(match('/api/books/ereaders/3')).toEqual(['ereader']);
    expect(match('/api/books/ereader')).toEqual(['books']);
  });

  it('never matches /api/admin', () => {
    expect(match('/api/admin/thing')).toEqual([]);
  });
});

describe('unconfigured features', () => {
  it('stay unconfigured and unavailable even when switched on', async () => {
    const h = await setup({});
    const before = (await adminItems(h)).find((f) => f.id === 'music');
    expect(before).toMatchObject({ configured: false, enabled: true });

    expect(await setEnabled(h, 'music', false)).toBe(200);
    expect(await setEnabled(h, 'music', true)).toBe(200);
    expect((await adminItems(h)).find((f) => f.id === 'music')).toMatchObject({
      configured: false,
      enabled: true,
    });
    const features = FeaturesResponseSchema.parse((await call(h, 'user', 'GET', '/api/features')).body);
    expect(features.features.find((f) => f.id === 'music')?.available).toBe(false);
    expect(isOff(await call(h, 'user', 'GET', '/api/requests/music/search?q=a'))).toBe(false);
  });
});

describe('persistence', () => {
  it('survives an app restart on the same database', async () => {
    const first = await setup();
    await setEnabled(first, 'music', false);
    await setEnabled(first, 'books', false);
    const stored = first.db
      .prepare<[string], { value_json: string }>('SELECT value_json FROM app_settings WHERE key = ?')
      .get(DISABLED_FEATURES_KEY);
    expect(JSON.parse(stored?.value_json ?? '[]')).toEqual(['books', 'music']);
    await first.app.close();
    apps = apps.filter((a) => a !== first.app);

    const second = await setup(ALL_ENV, { db: first.db });
    const items = await adminItems(second);
    expect(items.filter((f) => !f.enabled).map((f) => f.id).sort()).toEqual(['books', 'music']);
    expect(isOff(await call(second, 'user', 'GET', '/api/requests/music/search?q=a'))).toBe(true);
  });

  it('logs a corrupt stored value and treats every feature as on', async () => {
    const h = await setup();
    h.db
      .prepare("INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, 'not json', 'now')")
      .run(DISABLED_FEATURES_KEY);
    const warn = vi.fn();
    const config = loadConfig({ NODE_ENV: 'test', ...ALL_ENV });
    const integrations = createDefaultIntegrationRegistry();
    const service = createFeatureService({
      descriptors: integrations.list(),
      clients: integrations.instantiate({ config, overrides: {} }).clients,
      config,
      db: h.db,
      logger: { warn },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls[0])).toContain(DISABLED_FEATURES_KEY);
    expect(service.adminList().every((f) => f.enabled)).toBe(true);

    const restarted = await setup(ALL_ENV, { db: h.db });
    expect((await adminItems(restarted)).every((f) => f.enabled)).toBe(true);
  });

  it('keeps a switch for an id no integration declares right now', () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, 'now')").run(
      DISABLED_FEATURES_KEY,
      JSON.stringify(['fakeflix']),
    );
    const config = loadConfig({ NODE_ENV: 'test' });
    const integrations = createDefaultIntegrationRegistry();
    const service = createFeatureService({
      descriptors: integrations.list(),
      clients: integrations.instantiate({ config, overrides: {} }).clients,
      config,
      db,
    });
    expect(service.list().some((f) => f.id === 'fakeflix')).toBe(false);
    service.setEnabled('music', false);
    const row = db
      .prepare<[string], { value_json: string }>('SELECT value_json FROM app_settings WHERE key = ?')
      .get(DISABLED_FEATURES_KEY);
    expect(JSON.parse(row?.value_json ?? '[]')).toEqual(['fakeflix', 'music']);
  });
});

describe('a fake integration', () => {
  it('is switchable through its own feature, prefix and route with no core edit', async () => {
    const fakeflix: IntegrationDescriptor<{ readonly greeting: string }> = {
      slug: 'fakeflix',
      name: 'Fakeflix',
      description: 'A fake second integration',
      categories: ['media'],
      icon: 'film',
      envKeys: [],
      capabilities: [],
      features: [
        {
          id: 'fakeflix',
          label: 'Fakeflix',
          description: 'Pretend streaming.',
          routePrefixes: ['/api/requests/fakeflix'],
          isConfigured: () => true,
        },
      ],
      registerRoutes: (instance, { guards }) => {
        instance.get('/api/requests/fakeflix/ping', { preHandler: [guards.requireAuth] }, async () => ({
          pong: true,
        }));
      },
      create: () => ({ provider: { greeting: 'pong' } }),
    };
    const h = await setup({}, { descriptors: [fakeflix] });
    expect((await adminItems(h)).find((f) => f.id === 'fakeflix')).toMatchObject({
      label: 'Fakeflix',
      description: 'Pretend streaming.',
      configured: true,
      enabled: true,
    });
    expect((await call(h, 'user', 'GET', '/api/requests/fakeflix/ping')).body).toEqual({ pong: true });

    await setEnabled(h, 'fakeflix', false);
    expect(isOff(await call(h, 'user', 'GET', '/api/requests/fakeflix/ping'))).toBe(true);
    expect(isOff(await call(h, 'admin', 'GET', '/api/requests/fakeflix/ping'))).toBe(true);
    const anon = await h.app.inject({ method: 'GET', url: '/api/requests/fakeflix/ping' });
    expect(anon.statusCode).toBe(401);

    await setEnabled(h, 'fakeflix', true);
    expect((await call(h, 'user', 'GET', '/api/requests/fakeflix/ping')).status).toBe(200);
  });
});
