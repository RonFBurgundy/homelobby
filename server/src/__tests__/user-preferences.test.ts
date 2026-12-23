import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { UserPreferencesSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { getUserPreferences, openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('User preferences routes', () => {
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

  async function setupApp(): Promise<{
    app: FastifyInstance;
    db: Database.Database;
    alice: { id: number; cookie: string; csrf: string };
    bob: { id: number; cookie: string; csrf: string };
    admin: { id: number; cookie: string; csrf: string };
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });

    db = openDatabase(':memory:');
    const aliceUser = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bobUser = upsertUser(db, {
      plexUserId: '55502',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });
    const adminUser = upsertUser(db, {
      plexUserId: '55599',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'admin',
    });

    const aliceSession = createSession(db, { userId: aliceUser.id, ttlDays: 7 }, config.sessionSecret);
    const bobSession = createSession(db, { userId: bobUser.id, ttlDays: 7 }, config.sessionSecret);
    const adminSession = createSession(db, { userId: adminUser.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config }),
      trackseerr: createTrackseerrClient({ config }),
      logger: false,
    });

    return {
      app,
      db,
      alice: {
        id: aliceUser.id,
        cookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`,
        csrf: aliceSession.csrfToken,
      },
      bob: {
        id: bobUser.id,
        cookie: `${SESSION_COOKIE_NAME}=${bobSession.rawToken}`,
        csrf: bobSession.csrfToken,
      },
      admin: {
        id: adminUser.id,
        cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
        csrf: adminSession.csrfToken,
      },
    };
  }


  const URL = '/api/account/preferences';

  it('returns defaults for a new user', async () => {
    const { app: s, alice } = await setupApp();
    const res = await s.inject({ method: 'GET', url: URL, headers: { cookie: alice.cookie } });
    expect(res.statusCode).toBe(200);
    expect(UserPreferencesSchema.parse(res.json())).toEqual({ density: 'comfortable', hiddenServices: [], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] });
  });

  it('requires auth and CSRF', async () => {
    const { app: s, alice } = await setupApp();
    expect((await s.inject({ method: 'GET', url: URL })).statusCode).toBe(401);
    expect((await s.inject({ method: 'PUT', url: URL, payload: { density: 'compact' } })).statusCode).toBe(401);
    const noCsrf = await s.inject({
      method: 'PUT',
      url: URL,
      headers: { cookie: alice.cookie },
      payload: { density: 'compact' },
    });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('merges partial updates, dedupes and trims, and isolates users', async () => {
    const { app: s, alice, bob } = await setupApp();
    const put = (u: typeof alice, payload: unknown) =>
      s.inject({
        method: 'PUT',
        url: URL,
        headers: { cookie: u.cookie, [CSRF_HEADER_NAME]: u.csrf },
        payload: payload as object,
      });

    const hidden = await put(alice, { hiddenServices: [' plex ', 'plex', 'seerr', 'kuma', 'seerr'] });
    expect(hidden.statusCode).toBe(200);
    expect(hidden.json()).toEqual({ density: 'comfortable', hiddenServices: ['plex', 'seerr', 'kuma'], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] });

    const density = await put(alice, { density: 'compact' });
    expect(density.json()).toEqual({ density: 'compact', hiddenServices: ['plex', 'seerr', 'kuma'], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] });

    const bobGet = await s.inject({ method: 'GET', url: URL, headers: { cookie: bob.cookie } });
    expect(bobGet.json()).toEqual({ density: 'comfortable', hiddenServices: [], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] });
    const aliceGet = await s.inject({ method: 'GET', url: URL, headers: { cookie: alice.cookie } });
    expect(aliceGet.json()).toEqual({ density: 'compact', hiddenServices: ['plex', 'seerr', 'kuma'], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] });
  });

  it('toggles a single notification source without clobbering others, and persists it', async () => {
    const { app: s, alice, db: database } = await setupApp();
    const put = (payload: unknown) =>
      s.inject({
        method: 'PUT',
        url: URL,
        headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
        payload: payload as object,
      });

    expect((await put({ notificationEmail: { books: true } })).json().notificationEmail).toEqual({
      books: true,
    });
    expect((await put({ notificationEmail: { music: false } })).json().notificationEmail).toEqual({
      books: true,
      music: false,
    });
    expect((await put({ notificationEmail: { books: false } })).json().notificationEmail).toEqual({
      books: false,
      music: false,
    });
    expect(getUserPreferences(database, alice.id).notificationEmail).toEqual({
      books: false,
      music: false,
    });
    expect((await put({ notificationEmail: { 'Bad Slug': true } })).statusCode).toBe(400);
    expect((await put({ notificationEmail: { books: 'yes' } })).statusCode).toBe(400);
  });

  it('reads stored preferences saved before notificationEmail existed', async () => {
    const { alice, db: database } = await setupApp();
    database
      .prepare(
        'INSERT INTO user_preferences (user_id, prefs_json, updated_at) VALUES (?, ?, ?)',
      )
      .run(
        alice.id,
        JSON.stringify({ density: 'compact', hiddenServices: ['plex'] }),
        new Date().toISOString(),
      );
    expect(getUserPreferences(database, alice.id)).toEqual({
      density: 'compact',
      hiddenServices: ['plex'],
      notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [],
    });
  });

  it('rejects invalid payloads with 400', async () => {
    const { app: s, alice } = await setupApp();
    const bad: unknown[] = [
      { theme: 'x' },
      {},
      { density: 'huge' },
      { hiddenServices: Array.from({ length: 101 }, (_, i) => `svc-${i}`) },
    ];
    for (const payload of bad) {
      const res = await s.inject({
        method: 'PUT',
        url: URL,
        headers: { cookie: alice.cookie, [CSRF_HEADER_NAME]: alice.csrf },
        payload: payload as object,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'Invalid preferences payload' });
    }
  });

  it('falls back to defaults and warns on corrupt stored data', async () => {
    const { app: s, db: database, alice } = await setupApp();
    const insert = database.prepare(
      'INSERT OR REPLACE INTO user_preferences (user_id, prefs_json, updated_at) VALUES (?, ?, ?)',
    );
    const onInvalid = vi.fn();

    insert.run(alice.id, '{not json', new Date().toISOString());
    expect(getUserPreferences(database, alice.id, onInvalid)).toEqual({
      density: 'comfortable',
      hiddenServices: [],
      notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [],
    });
    expect(onInvalid).toHaveBeenCalledTimes(1);

    insert.run(alice.id, JSON.stringify({ density: 'weird', hiddenServices: [] }), new Date().toISOString());
    getUserPreferences(database, alice.id, onInvalid);
    expect(onInvalid).toHaveBeenCalledTimes(2);

    const res = await s.inject({ method: 'GET', url: URL, headers: { cookie: alice.cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ density: 'comfortable', hiddenServices: [], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] });
  });
});
