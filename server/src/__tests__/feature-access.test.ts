import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  AccountSummaryResponseSchema,
  type AuthUser,
  BulkFeatureAccessResponseSchema,
  FeatureAccessListResponseSchema,
  FeaturesResponseSchema,
  LocalNotificationSourcesResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type CreatedSession,
} from '../security/sessions.js';
import { filterVisible } from '../services/features/visibility.js';
import { createFeatureService } from '../services/features/index.js';
import { createUserDirectory, type DirectoryUser } from '../services/userDirectory/index.js';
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

interface Identity {
  readonly user: AuthUser;
  readonly cookie: string;
  readonly csrf: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly alice: Identity;
  readonly bob: Identity;
  readonly admin: Identity;
}

let apps: FastifyInstance[] = [];
let callCount = 0;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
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

function identityOf(user: AuthUser, session: CreatedSession): Identity {
  return {
    user,
    cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    csrf: session.csrfToken,
  };
}

async function setup(
  env: Record<string, string> = ALL_ENV,
  extra: {
    readonly db?: Database.Database;
    readonly descriptors?: readonly IntegrationDescriptor[];
    readonly directoryUsers?: readonly DirectoryUser[];
  } = {},
): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
  const db = extra.db ?? openDatabase(':memory:');
  const alice = upsertUser(db, {
    plexUserId: 'plex-alice',
    username: 'alice',
    email: 'alice@example.com',
    thumb: 'https://plex.tv/users/alice/avatar',
    role: 'user',
  });
  const bob = upsertUser(db, {
    plexUserId: 'plex-bob',
    username: 'bob',
    email: 'bob@example.com',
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
  const plexIdOf = (user: AuthUser): string => {
    if (user.plexUserId === null) throw new Error('fixture user has no Plex id');
    return user.plexUserId;
  };
  const directoryUsers: readonly DirectoryUser[] = extra.directoryUsers ?? [
    {
      externalId: plexIdOf(alice),
      username: alice.username,
      email: alice.email,
      thumb: alice.thumb,
      source: 'plex',
    },
    {
      externalId: plexIdOf(bob),
      username: bob.username,
      email: bob.email,
      thumb: bob.thumb,
      source: 'plex',
    },
    {
      externalId: plexIdOf(root),
      username: root.username,
      email: root.email,
      thumb: root.thumb,
      source: 'plex',
    },
  ];
  const userDirectory = createUserDirectory([
    {
      source: 'plex',
      async listUsers() {
        return [...directoryUsers];
      },
    },
  ]);
  const integrations = createDefaultIntegrationRegistry();
  for (const descriptor of extra.descriptors ?? []) integrations.register(descriptor);
  const app = await buildApp({
    config,
    db,
    integrations,
    userDirectory,
    logger: false,
    startBackgroundWorkers: false,
  });
  apps.push(app);
  return {
    app,
    db,
    alice: identityOf(alice, createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret)),
    bob: identityOf(bob, createSession(db, { userId: bob.id, ttlDays: 7 }, config.sessionSecret)),
    admin: identityOf(root, createSession(db, { userId: root.id, ttlDays: 7 }, config.sessionSecret)),
  };
}

async function call(
  h: Harness,
  who: 'alice' | 'bob' | 'admin',
  method: string,
  url: string,
  payload?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const id = h[who];
  const res = await h.app.inject({
    method: method as 'GET',
    url,
    remoteAddress: `10.2.${Math.floor(callCount / 250)}.${(callCount += 1) % 250}`,
    headers: { cookie: id.cookie, [CSRF_HEADER_NAME]: id.csrf },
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

async function setDenied(
  h: Harness,
  subject: string | null,
  deniedFeatureIds: readonly string[],
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (subject === null) throw new Error('fixture user has no subject');
  return call(h, 'admin', 'PUT', `/api/admin/feature-access/${encodeURIComponent(subject)}`, {
    deniedFeatureIds,
  });
}

async function setGlobalEnabled(h: Harness, id: string, enabled: boolean): Promise<number> {
  const res = await call(h, 'admin', 'PUT', `/api/admin/features/${id}`, { enabled });
  return res.status;
}

const isOff = (r: { status: number; body: Record<string, unknown> }): boolean =>
  r.status === 403 && r.body.code === 'feature_disabled';

function firstMusicGetRoute(app: FastifyInstance): string {
  const match = listRoutes(app).find((line) => line.startsWith('GET /api/requests/music'));
  if (!match) throw new Error('No GET /api/requests/music route found in live inventory');
  const [, url = ''] = match.split(' ');
  return url.replace(/:[A-Za-z]+/g, '1');
}

describe('migration 027_user_feature_denials_identity', () => {
  it('creates user_feature_denials keyed by subject with its index on a fresh database', () => {
    const db = openDatabase(':memory:');
    const cols = db
      .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('user_feature_denials')")
      .all();
    expect(cols.map((c) => c.name)).toEqual([
      'subject',
      'feature_id',
      'created_at',
      'updated_at',
    ]);
    const idx = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_user_feature_denials_subject'",
      )
      .get();
    expect(idx?.name).toBe('idx_user_feature_denials_subject');

    // Allows inserting a denial for a Plex user who has no row in users yet (no FK).
    db.prepare(
      "INSERT INTO user_feature_denials (subject, feature_id, created_at, updated_at) VALUES ('plex:unseen', 'music', 'now', 'now')",
    ).run();
    const inserted = db
      .prepare<[string], { feature_id: string }>(
        'SELECT feature_id FROM user_feature_denials WHERE subject = ?',
      )
      .all('plex:unseen');
    expect(inserted).toEqual([{ feature_id: 'music' }]);
    db.close();
  });

  it('migrates existing user_id deny rows from version 26 to subject without data loss', () => {
    const db = openDatabase(':memory:');
    // Simulate a database at version 26 (before migration 027).
    db.exec(`
      DROP TABLE user_feature_denials;
      DELETE FROM schema_migrations WHERE version IN (27, 33);
      CREATE TABLE user_feature_denials (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        feature_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, feature_id)
      );
      CREATE INDEX idx_user_feature_denials_user_id ON user_feature_denials(user_id);
    `);

    const alice = upsertUser(db, {
      plexUserId: 'plex-alice-legacy',
      username: 'alice',
      email: null,
      thumb: null,
      role: 'user',
    });
    const bob = upsertUser(db, {
      plexUserId: 'plex-bob-legacy',
      username: 'bob',
      email: null,
      thumb: null,
      role: 'user',
    });
    db.prepare(
      'INSERT INTO user_feature_denials (user_id, feature_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
    ).run(alice.id, 'music', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z');
    db.prepare(
      'INSERT INTO user_feature_denials (user_id, feature_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
    ).run(alice.id, 'books', '2026-01-03T00:00:00.000Z', '2026-01-04T00:00:00.000Z');
    db.prepare(
      'INSERT INTO user_feature_denials (user_id, feature_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
    ).run(bob.id, 'movies_tv', '2026-01-05T00:00:00.000Z', '2026-01-06T00:00:00.000Z');

    runMigrations(db);
    const row = db
      .prepare<[], { name: string }>('SELECT name FROM schema_migrations WHERE version = 27')
      .get();
    expect(row?.name).toBe('027_user_feature_denials_identity');

    const migrated = db
      .prepare<
        [],
        { subject: string; feature_id: string; created_at: string; updated_at: string }
      >(
        'SELECT subject, feature_id, created_at, updated_at FROM user_feature_denials ORDER BY subject, feature_id',
      )
      .all();
    expect(migrated).toEqual([
      {
        subject: 'plex:plex-alice-legacy',
        feature_id: 'books',
        created_at: '2026-01-03T00:00:00.000Z',
        updated_at: '2026-01-04T00:00:00.000Z',
      },
      {
        subject: 'plex:plex-alice-legacy',
        feature_id: 'music',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-02T00:00:00.000Z',
      },
      {
        subject: 'plex:plex-bob-legacy',
        feature_id: 'movies_tv',
        created_at: '2026-01-05T00:00:00.000Z',
        updated_at: '2026-01-06T00:00:00.000Z',
      },
    ]);

    const newIdx = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_user_feature_denials_subject'",
      )
      .get();
    expect(newIdx?.name).toBe('idx_user_feature_denials_subject');
    const oldIdx = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_user_feature_denials_user_id'",
      )
      .get();
    expect(oldIdx).toBeUndefined();
    db.close();
  });
});

describe('admin feature-access routes', () => {
  it('GET /api/admin/feature-access enforces auth, admin role, and returns all users with empty denials initially', async () => {
    const h = await setup();
    const anon = await h.app.inject({ method: 'GET', url: '/api/admin/feature-access' });
    expect(anon.statusCode).toBe(401);

    expect((await call(h, 'alice', 'GET', '/api/admin/feature-access')).status).toBe(403);

    const ok = await call(h, 'admin', 'GET', '/api/admin/feature-access');
    expect(ok.status).toBe(200);
    const parsed = FeatureAccessListResponseSchema.parse(ok.body);
    expect(parsed.users).toEqual([
      {
        subject: h.alice.user.subject,
        provider: 'plex',
        username: 'alice',
        email: 'alice@example.com',
        thumb: 'https://plex.tv/users/alice/avatar',
        role: 'user',
        signedIn: true,
        deniedFeatureIds: [],
      },
      {
        subject: h.bob.user.subject,
        provider: 'plex',
        username: 'bob',
        email: 'bob@example.com',
        thumb: null,
        role: 'user',
        signedIn: true,
        deniedFeatureIds: [],
      },
      {
        subject: h.admin.user.subject,
        provider: 'plex',
        username: 'root',
        email: 'root@example.com',
        thumb: null,
        role: 'admin',
        signedIn: true,
        deniedFeatureIds: [],
      },
    ]);
  });

  it('PUT /api/admin/feature-access/:subject enforces auth, admin role, CSRF, validation, and persists changes', async () => {
    const h = await setup();

    const anon = await h.app.inject({
      method: 'PUT',
      url: `/api/admin/feature-access/${h.alice.user.subject}`,
      payload: { deniedFeatureIds: ['music'] },
    });
    expect(anon.statusCode).toBe(401);

    expect(
      (await call(h, 'alice', 'PUT', `/api/admin/feature-access/${h.alice.user.subject}`, {
        deniedFeatureIds: ['music'],
      })).status,
    ).toBe(403);

    const noCsrf = await h.app.inject({
      method: 'PUT',
      url: `/api/admin/feature-access/${h.alice.user.subject}`,
      headers: { cookie: h.admin.cookie },
      payload: { deniedFeatureIds: ['music'] },
    });
    expect(noCsrf.statusCode).toBe(403);

    const badCsrf = await h.app.inject({
      method: 'PUT',
      url: `/api/admin/feature-access/${h.alice.user.subject}`,
      headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: 'wrong-token' },
      payload: { deniedFeatureIds: ['music'] },
    });
    expect(badCsrf.statusCode).toBe(403);

    for (const badId of ['%20%20', '%09']) {
      const res = await call(h, 'admin', 'PUT', `/api/admin/feature-access/${badId}`, {
        deniedFeatureIds: ['music'],
      });
      expect(res.status, `subject=${badId}`).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid user subject' });
    }

    for (const badPayload of [
      { deniedFeatureIds: ['music'], extra: true },
      { deniedFeatureIds: [123] },
      { deniedFeatureIds: ['INVALID CAPS'] },
      { deniedFeatureIds: 'music' },
      {},
    ]) {
      const res = await call(
        h,
        'admin',
        'PUT',
        `/api/admin/feature-access/${h.alice.user.subject}`,
        badPayload,
      );
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid feature access' });
    }

    const updated = await setDenied(h, h.alice.user.subject, ['music', 'books', 'music']);
    expect(updated.status).toBe(200);
    const parsedPut = FeatureAccessListResponseSchema.parse(updated.body);
    expect(
      parsedPut.users.find((u) => u.subject === h.alice.user.subject)?.deniedFeatureIds,
    ).toEqual(['books', 'music']);

    const secondGet = await call(h, 'admin', 'GET', '/api/admin/feature-access');
    expect(secondGet.status).toBe(200);
    expect(FeatureAccessListResponseSchema.parse(secondGet.body)).toEqual(parsedPut);

    const cleared = await setDenied(h, h.alice.user.subject, []);
    expect(cleared.status).toBe(200);
    expect(
      FeatureAccessListResponseSchema.parse(cleared.body).users.find(
        (u) => u.subject === h.alice.user.subject,
      )?.deniedFeatureIds,
    ).toEqual([]);
  });

  it('allows denying features for a not-yet-signed-in Plex user and enforces it once they sign in', async () => {
    const h = await setup(ALL_ENV, {
      directoryUsers: [
        {
          externalId: 'plex-alice',
          username: 'alice',
          email: 'alice@example.com',
          thumb: null,
          source: 'plex',
        },
        {
          externalId: 'plex-carol:42',
          username: 'carol',
          email: 'carol@example.com',
          thumb: 'https://plex.tv/users/carol/avatar',
          source: 'plex',
        },
        {
          externalId: 'plex-root',
          username: 'root',
          email: 'root@example.com',
          thumb: null,
          source: 'plex',
        },
      ],
    });
    const musicRoute = firstMusicGetRoute(h.app);

    const initial = FeatureAccessListResponseSchema.parse(
      (await call(h, 'admin', 'GET', '/api/admin/feature-access')).body,
    );
    expect(initial.users.find((u) => u.subject === 'plex:plex-carol:42')).toEqual({
      subject: 'plex:plex-carol:42',
      provider: 'plex',
      username: 'carol',
      email: 'carol@example.com',
      thumb: 'https://plex.tv/users/carol/avatar',
      role: null,
      signedIn: false,
      deniedFeatureIds: [],
    });

    const putRes = await setDenied(h, 'plex:plex-carol:42', ['music']);
    expect(putRes.status).toBe(200);
    expect(
      FeatureAccessListResponseSchema.parse(putRes.body).users.find(
        (u) => u.subject === 'plex:plex-carol:42',
      ),
    ).toEqual({
      subject: 'plex:plex-carol:42',
      provider: 'plex',
      username: 'carol',
      email: 'carol@example.com',
      thumb: 'https://plex.tv/users/carol/avatar',
      role: null,
      signedIn: false,
      deniedFeatureIds: ['music'],
    });

    // Carol now signs in for the first time; her pre-assigned denial takes effect immediately.
    const carolUser = upsertUser(h.db, {
      plexUserId: 'plex-carol:42',
      username: 'carol',
      email: 'carol@example.com',
      thumb: 'https://plex.tv/users/carol/avatar',
      role: 'user',
    });
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...ALL_ENV });
    const carolSession = createSession(
      h.db,
      { userId: carolUser.id, ttlDays: 7 },
      config.sessionSecret,
    );

    const carolFeaturesRes = await h.app.inject({
      method: 'GET',
      url: '/api/features',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${carolSession.rawToken}` },
    });
    expect(carolFeaturesRes.statusCode).toBe(200);
    const carolFeatures = FeaturesResponseSchema.parse(carolFeaturesRes.json());
    expect(carolFeatures.features.find((f) => f.id === 'music')?.available).toBe(false);

    const carolMusicRes = await h.app.inject({
      method: 'GET',
      url: musicRoute,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${carolSession.rawToken}` },
    });
    expect(carolMusicRes.statusCode).toBe(403);
    expect(carolMusicRes.json()).toEqual({
      error: 'This feature is turned off',
      code: 'feature_disabled',
    });

    const afterSignIn = FeatureAccessListResponseSchema.parse(
      (await call(h, 'admin', 'GET', '/api/admin/feature-access')).body,
    );
    expect(afterSignIn.users.find((u) => u.subject === 'plex:plex-carol:42')).toEqual({
      subject: 'plex:plex-carol:42',
      provider: 'plex',
      username: 'carol',
      email: 'carol@example.com',
      thumb: 'https://plex.tv/users/carol/avatar',
      role: 'user',
      signedIn: true,
      deniedFeatureIds: ['music'],
    });
  });

  it('still lists signed-in database users when the directory returns no users', async () => {
    const h = await setup(ALL_ENV, { directoryUsers: [] });
    const ok = await call(h, 'admin', 'GET', '/api/admin/feature-access');
    expect(ok.status).toBe(200);
    const parsed = FeatureAccessListResponseSchema.parse(ok.body);
    expect(
      parsed.users.map((u) => ({
        subject: u.subject,
        email: u.email,
        thumb: u.thumb,
        signedIn: u.signedIn,
      })),
    ).toEqual([
      {
        subject: 'plex:plex-alice',
        email: 'alice@example.com',
        thumb: 'https://plex.tv/users/alice/avatar',
        signedIn: true,
      },
      { subject: 'plex:plex-bob', email: 'bob@example.com', thumb: null, signedIn: true },
      { subject: 'plex:plex-root', email: 'root@example.com', thumb: null, signedIn: true },
    ]);
  });
});

describe('per-user feature deny enforcement', () => {
  it('blocks a denied user on music routes and GET /api/features while leaving un-denied users and admins unaffected', async () => {
    const h = await setup();
    const musicRoute = firstMusicGetRoute(h.app);

    expect((await setDenied(h, h.alice.user.subject, ['music'])).status).toBe(200);

    const aliceRoute = await call(h, 'alice', 'GET', musicRoute);
    expect(isOff(aliceRoute)).toBe(true);
    expect(aliceRoute.body).toEqual({
      error: 'This feature is turned off',
      code: 'feature_disabled',
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const bobRoute = await call(h, 'bob', 'GET', musicRoute);
    expect(isOff(bobRoute)).toBe(false);

    const adminRoute = await call(h, 'admin', 'GET', musicRoute);
    expect(isOff(adminRoute)).toBe(false);

    const aliceFeatures = FeaturesResponseSchema.parse(
      (await call(h, 'alice', 'GET', '/api/features')).body,
    );
    const bobFeatures = FeaturesResponseSchema.parse(
      (await call(h, 'bob', 'GET', '/api/features')).body,
    );
    const adminFeatures = FeaturesResponseSchema.parse(
      (await call(h, 'admin', 'GET', '/api/features')).body,
    );

    expect(aliceFeatures.features.find((f) => f.id === 'music')?.available).toBe(false);
    expect(bobFeatures.features.find((f) => f.id === 'music')?.available).toBe(true);
    expect(adminFeatures.features.find((f) => f.id === 'music')?.available).toBe(true);
  });

  it('exempts admins from the per-user deny-list while keeping the global switch effective', async () => {
    const h = await setup();
    const musicRoute = firstMusicGetRoute(h.app);

    const putRes = await setDenied(h, h.admin.user.subject, ['music']);
    expect(putRes.status).toBe(200);
    expect(
      FeatureAccessListResponseSchema.parse(putRes.body).users.find(
        (u) => u.subject === h.admin.user.subject,
      )?.deniedFeatureIds,
    ).toEqual(['music']);

    expect(isOff(await call(h, 'admin', 'GET', musicRoute))).toBe(false);
    const adminFeatures = FeaturesResponseSchema.parse(
      (await call(h, 'admin', 'GET', '/api/features')).body,
    );
    expect(adminFeatures.features.find((f) => f.id === 'music')?.available).toBe(true);
  });

  it('applies global-off to both non-admins and admins regardless of per-user deny-list', async () => {
    const h = await setup();
    const musicRoute = firstMusicGetRoute(h.app);

    await setDenied(h, h.alice.user.subject, ['music']);
    expect(await setGlobalEnabled(h, 'music', false)).toBe(200);

    for (const who of ['alice', 'bob', 'admin'] as const) {
      expect(isOff(await call(h, who, 'GET', musicRoute)), who).toBe(true);
      const features = FeaturesResponseSchema.parse(
        (await call(h, who, 'GET', '/api/features')).body,
      );
      expect(features.features.find((f) => f.id === 'music')?.available, who).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Re-enabling globally restores bob and admin, while alice remains denied.
    expect(await setGlobalEnabled(h, 'music', true)).toBe(200);
    expect(isOff(await call(h, 'alice', 'GET', musicRoute))).toBe(true);
    expect(isOff(await call(h, 'bob', 'GET', musicRoute))).toBe(false);
    expect(isOff(await call(h, 'admin', 'GET', musicRoute))).toBe(false);
  });

  it('stores unknown valid feature ids harmlessly without affecting real features', async () => {
    const h = await setup();
    const musicRoute = firstMusicGetRoute(h.app);

    const putRes = await setDenied(h, h.alice.user.subject, ['fakeflix']);
    expect(putRes.status).toBe(200);
    expect(
      FeatureAccessListResponseSchema.parse(putRes.body).users.find(
        (u) => u.subject === h.alice.user.subject,
      )?.deniedFeatureIds,
    ).toEqual(['fakeflix']);

    expect(isOff(await call(h, 'alice', 'GET', musicRoute))).toBe(false);
    const aliceFeatures = FeaturesResponseSchema.parse(
      (await call(h, 'alice', 'GET', '/api/features')).body,
    );
    expect(aliceFeatures.features.find((f) => f.id === 'music')?.available).toBe(true);
  });

  it('reloads per-user denials from the database after an app restart', async () => {
    const first = await setup();
    const musicRoute = firstMusicGetRoute(first.app);
    expect((await setDenied(first, first.alice.user.subject, ['music'])).status).toBe(200);
    await first.app.close();
    apps = apps.filter((a) => a !== first.app);

    const second = await setup(ALL_ENV, { db: first.db });
    const access = FeatureAccessListResponseSchema.parse(
      (await call(second, 'admin', 'GET', '/api/admin/feature-access')).body,
    );
    expect(
      access.users.find((u) => u.subject === second.alice.user.subject)?.deniedFeatureIds,
    ).toEqual(['music']);
    expect(isOff(await call(second, 'alice', 'GET', musicRoute))).toBe(true);
    expect(isOff(await call(second, 'bob', 'GET', musicRoute))).toBe(false);
  });
});

describe('per-user visibility in filterVisible, notification sources, and quotas', () => {
  function fakeMusicAdapterDescriptor(): IntegrationDescriptor {
    return {
      slug: 'fake-music-extra',
      name: 'Fake Music Extra',
      description: 'Test descriptor with adapters scoped to the music feature',
      categories: ['music'],
      icon: 'music',
      envKeys: [],
      capabilities: [],
      features: [{ id: 'music', label: 'Music', isConfigured: () => true }],
      register: {
        requestSources: (registry) =>
          registry.register({
            id: 'fake_music_extra',
            label: 'Fake Music Extra',
            domain: 'music',
            featureIds: ['music'],
            mediaTypes: ['album'],
            nativeInbox: false,
            isConfigured: () => true,
            async listRecent() {
              return [
                {
                  id: 'fme-1',
                  domain: 'music',
                  mediaType: 'album',
                  externalId: 'fme-1',
                  title: 'Test Album',
                  subtitle: null,
                  imageUrl: null,
                  status: 'pending' as const,
                  requestedBy: 'alice',
                  createdAt: '2026-01-01T00:00:00.000Z',
                  group: null,
                  book: null,
                },
              ];
            },
          }),
        notificationSources: (registry) =>
          registry.register({
            source: 'fake_music_notif',
            label: 'Fake Music Alerts',
            emailByDefault: true,
            featureIds: ['music'],
          }),
        quotas: (registry) =>
          registry.register({
            integration: 'fake_music_quota',
            integrationLabel: 'Fake Music Quota',
            kind: 'album',
            kindLabel: 'Albums',
            featureIds: ['music'],
            countUsed: () => 0,
          }),
      },
      create: () => ({ provider: {} }),
    };
  }

  it('hides music-scoped adapters from a denied user via filterVisible while showing them to an un-denied user', () => {
    const db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: null,
      thumb: null,
      role: 'user',
    });
    const bob = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: null,
      thumb: null,
      role: 'user',
    });
    const config = loadConfig({ NODE_ENV: 'test', ...ALL_ENV });
    const integrations = createDefaultIntegrationRegistry();
    const features = createFeatureService({
      descriptors: integrations.list(),
      clients: integrations.instantiate({ config, overrides: {} }).clients,
      config,
      db,
    });
    features.setUserDeniedFeatures(alice.subject ?? '', ['music']);

    const adapters = [
      { id: 'music-adapter', featureIds: ['music'] },
      { id: 'always-adapter' },
    ];
    expect(filterVisible(features, adapters, alice).map((a) => a.id)).toEqual(['always-adapter']);
    expect(filterVisible(features, adapters, bob).map((a) => a.id)).toEqual([
      'music-adapter',
      'always-adapter',
    ]);
    db.close();
  });

  it('excludes music notification sources and music quotas for a denied user while keeping them for un-denied users', async () => {
    const h = await setup({}, { descriptors: [fakeMusicAdapterDescriptor()] });
    expect((await setDenied(h, h.alice.user.subject, ['music'])).status).toBe(200);

    const aliceSources = LocalNotificationSourcesResponseSchema.parse(
      (await call(h, 'alice', 'GET', '/api/account/notifications/sources')).body,
    );
    const bobSources = LocalNotificationSourcesResponseSchema.parse(
      (await call(h, 'bob', 'GET', '/api/account/notifications/sources')).body,
    );
    expect(aliceSources.sources.some((s) => s.source === 'fake_music_notif')).toBe(false);
    expect(bobSources.sources.some((s) => s.source === 'fake_music_notif')).toBe(true);

    const aliceSummary = await call(h, 'alice', 'GET', '/api/account/summary');
    const bobSummary = await call(h, 'bob', 'GET', '/api/account/summary');
    expect(aliceSummary.status).toBe(200);
    expect(bobSummary.status).toBe(200);
    const aliceQuotas = AccountSummaryResponseSchema.parse(aliceSummary.body).quotas.map(
      (q) => q.integration,
    );
    const bobQuotas = AccountSummaryResponseSchema.parse(bobSummary.body).quotas.map(
      (q) => q.integration,
    );
    expect(aliceQuotas).not.toContain('fake_music_quota');
    expect(bobQuotas).toContain('fake_music_quota');
  });
});

describe('admin bulk feature-access route', () => {
  it('bulk denies and allows a feature across multiple users while preserving other denials', async () => {
    const h = await setup(ALL_ENV, {
      directoryUsers: [
        { externalId: 'plex-alice', username: 'alice', email: 'alice@example.com', thumb: null, source: 'plex' },
        { externalId: 'plex-bob', username: 'bob', email: 'bob@example.com', thumb: null, source: 'plex' },
        { externalId: 'plex-carol', username: 'carol', email: 'carol@example.com', thumb: null, source: 'plex' },
        { externalId: 'plex-root', username: 'root', email: 'root@example.com', thumb: null, source: 'plex' },
      ],
    });
    const aliceSubject = h.alice.user.subject ?? '';
    const bobSubject = h.bob.user.subject ?? '';
    const carolSubject = 'plex:plex-carol';

    // Pre-existing denial for alice should be kept when bulk-denying music.
    expect((await setDenied(h, aliceSubject, ['books'])).status).toBe(200);

    const denyRes = await call(h, 'admin', 'PUT', '/api/admin/feature-access/bulk', {
      subjects: [aliceSubject, bobSubject, carolSubject],
      featureId: 'music',
      denied: true,
    });
    expect(denyRes.status).toBe(200);
    const parsedDeny = BulkFeatureAccessResponseSchema.parse(denyRes.body);
    expect(parsedDeny.skipped).toEqual([]);
    expect(parsedDeny.users.find((u) => u.subject === aliceSubject)?.deniedFeatureIds).toEqual([
      'books',
      'music',
    ]);
    expect(parsedDeny.users.find((u) => u.subject === bobSubject)?.deniedFeatureIds).toEqual([
      'music',
    ]);
    expect(parsedDeny.users.find((u) => u.subject === carolSubject)?.deniedFeatureIds).toEqual([
      'music',
    ]);

    const allowRes = await call(h, 'admin', 'PUT', '/api/admin/feature-access/bulk', {
      subjects: [aliceSubject, bobSubject, carolSubject],
      featureId: 'music',
      denied: false,
    });
    expect(allowRes.status).toBe(200);
    const parsedAllow = BulkFeatureAccessResponseSchema.parse(allowRes.body);
    expect(parsedAllow.skipped).toEqual([]);
    expect(parsedAllow.users.find((u) => u.subject === aliceSubject)?.deniedFeatureIds).toEqual([
      'books',
    ]);
    expect(parsedAllow.users.find((u) => u.subject === bobSubject)?.deniedFeatureIds).toEqual([]);
    expect(parsedAllow.users.find((u) => u.subject === carolSubject)?.deniedFeatureIds).toEqual([]);
  });

  it('skips admin users and reports them in skipped without denying their access', async () => {
    const h = await setup();
    const aliceSubject = h.alice.user.subject ?? '';
    const adminSubject = h.admin.user.subject ?? '';

    const res = await call(h, 'admin', 'PUT', '/api/admin/feature-access/bulk', {
      subjects: [aliceSubject, adminSubject],
      featureId: 'music',
      denied: true,
    });
    expect(res.status).toBe(200);
    const parsed = BulkFeatureAccessResponseSchema.parse(res.body);
    expect(parsed.skipped).toEqual([adminSubject]);
    expect(parsed.users.find((u) => u.subject === aliceSubject)?.deniedFeatureIds).toEqual([
      'music',
    ]);
    expect(parsed.users.find((u) => u.subject === adminSubject)?.deniedFeatureIds).toEqual([]);
  });

  it('validates subjects, featureId, auth, admin role, and CSRF, and does not route /bulk as :subject', async () => {
    const h = await setup();
    const aliceSubject = h.alice.user.subject ?? '';

    const anon = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/feature-access/bulk',
      payload: { subjects: [aliceSubject], featureId: 'music', denied: true },
    });
    expect(anon.statusCode).toBe(401);

    const nonAdmin = await call(h, 'alice', 'PUT', '/api/admin/feature-access/bulk', {
      subjects: [aliceSubject],
      featureId: 'music',
      denied: true,
    });
    expect(nonAdmin.status).toBe(403);

    const noCsrf = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/feature-access/bulk',
      headers: { cookie: h.admin.cookie },
      payload: { subjects: [aliceSubject], featureId: 'music', denied: true },
    });
    expect(noCsrf.statusCode).toBe(403);

    const badSubject = await call(h, 'admin', 'PUT', '/api/admin/feature-access/bulk', {
      subjects: [aliceSubject, 'not-a-valid-subject'],
      featureId: 'music',
      denied: true,
    });
    expect(badSubject.status).toBe(400);
    expect(String(badSubject.body.error)).toContain('not-a-valid-subject');

    const unknownFeature = await call(h, 'admin', 'PUT', '/api/admin/feature-access/bulk', {
      subjects: [aliceSubject],
      featureId: 'nonexistent_feature',
      denied: true,
    });
    expect(unknownFeature.status).toBe(400);

    // Ensure nothing was applied by the rejected requests.
    const listAfter = FeatureAccessListResponseSchema.parse(
      (await call(h, 'admin', 'GET', '/api/admin/feature-access')).body,
    );
    expect(listAfter.users.find((u) => u.subject === aliceSubject)?.deniedFeatureIds).toEqual([]);
  });
});
