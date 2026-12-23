import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import { FeatureAccessListResponseSchema, FeaturesResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import {
  openDatabase,
  parseSubject,
  resolveIdentityUser,
  runMigrationsUpTo,
  subjectFor,
  upsertUser,
} from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createUserDirectory, type DirectoryUser } from '../services/userDirectory/index.js';
import { listRoutes } from './helpers/routeInventory.js';

const ENV: Record<string, string> = {
  SEERR_URL: 'http://seerr.test',
  SEERR_API_KEY: 'k',
  TRACKSEERR_URL: 'http://trackseerr.test',
  TRACKSEERR_API_KEY: 'k',
  TRACKSEERR_INTERNAL_SECRET: 's',
};

let apps: FastifyInstance[] = [];

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('network access is not allowed in tests');
    }),
  );
});

afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
  vi.unstubAllGlobals();
});

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly admin: Session;
  readonly oidc: Session;
  readonly oidcSubject: string;
  readonly plexUser: Session;
}

async function setup(directoryUsers: readonly DirectoryUser[] = []): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...ENV });
  const db = openDatabase(':memory:');
  const admin = upsertUser(db, {
    plexUserId: 'plex-root',
    username: 'root',
    email: null,
    thumb: null,
    role: 'admin',
  });
  const plexUser = upsertUser(db, {
    plexUserId: 'plex-pat',
    username: 'pat',
    email: null,
    thumb: null,
    role: 'user',
  });
  const resolved = resolveIdentityUser(
    db,
    {
      provider: 'fake-idp',
      externalId: 'abc',
      username: 'oidc-user',
      email: 'oidc@example.com',
      emailVerified: true,
      thumb: null,
      role: 'user',
    },
    { matchByVerifiedEmail: false, autoRegister: true },
  );
  if (resolved.status !== 'ok') throw new Error('fixture user was not created');
  const mk = (userId: number): Session => {
    const s = createSession(db, { userId, sessionSecret: config.sessionSecret, ttlDays: 7 });
    return { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
  };
  const userDirectory = createUserDirectory([
    {
      source: 'fake-dir',
      async listUsers() {
        return [...directoryUsers];
      },
    },
  ]);
  const app = await buildApp({ config, db, userDirectory, logger: false, startBackgroundWorkers: false });
  apps.push(app);
  return {
    app,
    db,
    admin: mk(admin.id),
    oidc: mk(resolved.userId),
    oidcSubject: 'fake-idp:abc',
    plexUser: mk(plexUser.id),
  };
}

async function call(
  h: Harness,
  who: Session | null,
  method: 'GET' | 'PUT',
  url: string,
  body?: unknown,
  csrf = true,
) {
  const headers: Record<string, string> = {};
  if (who) headers.cookie = who.cookie;
  if (who && csrf && method !== 'GET') headers[CSRF_HEADER_NAME] = who.csrf;
  const res =
    body === undefined
      ? await h.app.inject({ method, url, headers })
      : await h.app.inject({ method, url, headers, payload: body as Record<string, unknown> });
  return { status: res.statusCode, body: res.body ? (JSON.parse(res.body) as Record<string, unknown>) : {} };
}

function musicRoute(app: FastifyInstance): string {
  const match = listRoutes(app).find((line) => line.startsWith('GET /api/requests/music'));
  if (!match) throw new Error('No GET /api/requests/music route found');
  const [, url = ''] = match.split(' ');
  return url.replace(/:[A-Za-z]+/g, '1');
}

describe('subject helpers', () => {
  it('builds and parses provider-qualified subjects', () => {
    expect(subjectFor('plex', '123')).toBe('plex:123');
    expect(parseSubject('fake-idp:a:b')).toEqual({ provider: 'fake-idp', externalId: 'a:b' });
    expect(parseSubject('nocolon')).toBeNull();
    expect(parseSubject(':x')).toBeNull();
    expect(parseSubject('Bad:x')).toBeNull();
    expect(parseSubject('plex:')).toBeNull();
    expect(parseSubject(`plex:${'x'.repeat(201)}`)).toBeNull();
    expect(() => subjectFor('Bad Provider', '1')).toThrow();
    expect(() => subjectFor('plex', '')).toThrow();
  });
});

describe('migration 033_feature_denials_subject', () => {
  it('backfills plex:<id> for every legacy row and keeps timestamps', () => {
    const db = openDatabase(':memory:');
    db.exec(`
      DROP TABLE user_feature_denials;
      DELETE FROM schema_migrations WHERE version = 33;
      CREATE TABLE user_feature_denials (
        plex_user_id TEXT NOT NULL,
        feature_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (plex_user_id, feature_id)
      );
      INSERT INTO user_feature_denials VALUES ('111', 'music', 'c1', 'u1'), ('111', 'books', 'c2', 'u2'), ('222', 'music', 'c3', 'u3');
    `);
    runMigrationsUpTo(db, Number.POSITIVE_INFINITY);
    const rows = db
      .prepare<[], { subject: string; feature_id: string; created_at: string; updated_at: string }>(
        'SELECT subject, feature_id, created_at, updated_at FROM user_feature_denials ORDER BY subject, feature_id',
      )
      .all();
    expect(rows).toEqual([
      { subject: 'plex:111', feature_id: 'books', created_at: 'c2', updated_at: 'u2' },
      { subject: 'plex:111', feature_id: 'music', created_at: 'c1', updated_at: 'u1' },
      { subject: 'plex:222', feature_id: 'music', created_at: 'c3', updated_at: 'u3' },
    ]);
    const idx = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_user_feature_denials_subject'",
      )
      .get();
    expect(idx?.name).toBe('idx_user_feature_denials_subject');
    db.close();
  });
});

describe('feature denials keyed by subject', () => {
  it('denies a non-Plex user after an admin sets their subject, leaves a Plex user and the admin unaffected', async () => {
    const h = await setup();
    const route = musicRoute(h.app);

    const before = await call(h, h.oidc, 'GET', route);
    expect(before.body.code).not.toBe('feature_disabled');

    const put = await call(h, h.admin, 'PUT', `/api/admin/feature-access/${encodeURIComponent(h.oidcSubject)}`, {
      deniedFeatureIds: ['music'],
    });
    expect(put.status).toBe(200);
    const listed = FeatureAccessListResponseSchema.parse(put.body).users.find((u) => u.subject === h.oidcSubject);
    expect(listed).toMatchObject({ provider: 'fake-idp', signedIn: true, deniedFeatureIds: ['music'] });

    const denied = await call(h, h.oidc, 'GET', route);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('feature_disabled');

    const features = FeaturesResponseSchema.parse((await call(h, h.oidc, 'GET', '/api/features')).body);
    expect(features.features.find((f) => f.id === 'music')?.available).toBe(false);

    expect((await call(h, h.plexUser, 'GET', route)).body.code).not.toBe('feature_disabled');
    expect((await call(h, h.admin, 'GET', route)).body.code).not.toBe('feature_disabled');
  });

  it('pre-grants a denial for a directory user before their first sign-in and applies it on sign-in', async () => {
    const h = await setup([
      { source: 'fake-dir', externalId: 'zed-9', username: 'zed', email: null, thumb: null },
    ]);
    const listed = FeatureAccessListResponseSchema.parse(
      (await call(h, h.admin, 'GET', '/api/admin/feature-access')).body,
    ).users.find((u) => u.subject === 'fake-dir:zed-9');
    expect(listed).toMatchObject({ provider: 'fake-dir', signedIn: false, role: null });

    const put = await call(h, h.admin, 'PUT', `/api/admin/feature-access/${encodeURIComponent('fake-dir:zed-9')}`, {
      deniedFeatureIds: ['music'],
    });
    expect(put.status).toBe(200);

    const resolved = resolveIdentityUser(
      h.db,
      {
        provider: 'fake-dir',
        externalId: 'zed-9',
        username: 'zed',
        email: null,
        emailVerified: false,
        thumb: null,
        role: 'user',
      },
      { matchByVerifiedEmail: false, autoRegister: true },
    );
    if (resolved.status !== 'ok') throw new Error('zed was not created');
    const s = createSession(h.db, { userId: resolved.userId, sessionSecret: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...ENV }).sessionSecret, ttlDays: 7 });
    const zed: Session = { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
    const res = await call(h, zed, 'GET', musicRoute(h.app));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('feature_disabled');
  });

  it('rejects malformed subjects with 400, and requires auth, admin and CSRF', async () => {
    const h = await setup();
    const url = `/api/admin/feature-access/${encodeURIComponent(h.oidcSubject)}`;
    const payload = { deniedFeatureIds: ['music'] };

    for (const bad of ['nocolon', '%20%20', ':x', 'Bad%3Ax', 'plex%3A']) {
      const res = await call(h, h.admin, 'PUT', `/api/admin/feature-access/${bad}`, payload);
      expect(res.status, bad).toBe(400);
    }
    expect((await call(h, null, 'PUT', url, payload)).status).toBe(401);
    expect((await call(h, h.oidc, 'PUT', url, payload)).status).toBe(403);
    expect((await call(h, h.admin, 'PUT', url, payload, false)).status).toBe(403);
  });
});
