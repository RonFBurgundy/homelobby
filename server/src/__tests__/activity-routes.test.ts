import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  ActivityFeedResponseSchema,
  AdminActivityUsersResponseSchema,
  UserStatsFooterResponseSchema,
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
  type AuthUser,
  type UserStatsResponse,
  type WatchHistoryResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { ActivitySource } from '../services/activity/index.js';
import {
  createPersonalStatsSourceRegistry,
  createUserStatProviderRegistry,
} from '../services/stats/index.js';

let app: FastifyInstance | undefined;
let db: Database.Database | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  db?.close();
  db = undefined;
});

function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SESSION_SECRET: 'activity-routes-test-secret-0123456789abcdef',
  });
}

function seedBookDownload(
  database: Database.Database,
  opts: {
    readonly userId: number;
    readonly bookId: number;
    readonly title: string;
    readonly authors?: readonly string[];
    readonly format?: string;
    readonly downloadedAt: string;
  },
): void {
  database
    .prepare<[number, number, string, string, string, string]>(
      `INSERT INTO book_downloads (user_id, book_id, title, authors, format, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      opts.userId,
      opts.bookId,
      opts.title,
      JSON.stringify(opts.authors ?? ['Author Name']),
      opts.format ?? 'epub',
      opts.downloadedAt,
    );
}

describe('activity and admin stats routes', () => {
  it("GET /api/activity/me returns only the caller's activity and ignores userId", async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bob = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    seedBookDownload(db, {
      userId: alice.id,
      bookId: 101,
      title: 'Alice Book',
      downloadedAt: '2026-12-20T10:00:00.000Z',
    });
    seedBookDownload(db, {
      userId: bob.id,
      bookId: 202,
      title: 'Bob Secret Book',
      downloadedAt: '2026-12-21T10:00:00.000Z',
    });

    const aliceSession = createSession(db, { userId: alice.id, ttlDays: 7 }, cfg.sessionSecret);
    const aliceCookie = `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`;

    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    const unauth = await app.inject({ method: 'GET', url: '/api/activity/me' });
    expect(unauth.statusCode).toBe(401);

    const res = await app.inject({
      method: 'GET',
      url: `/api/activity/me?userId=${bob.id}`,
      headers: { cookie: aliceCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');

    const body = ActivityFeedResponseSchema.parse(res.json());
    expect(body.scope).toBe('user');
    expect(body.items.map((item) => item.title)).toEqual(['Alice Book']);
    expect(body.items.every((item) => item.user.id === alice.id)).toBe(true);

    const invalid = await app.inject({
      method: 'GET',
      url: '/api/activity/me?limit=9999',
      headers: { cookie: aliceCookie },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it('GET /api/activity/me works with no watch-stats service configured', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    seedBookDownload(db, {
      userId: alice.id,
      bookId: 101,
      title: 'Dune',
      downloadedAt: '2026-12-20T10:00:00.000Z',
    });

    const session = createSession(db, { userId: alice.id, ttlDays: 7 }, cfg.sessionSecret);
    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/activity/me',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = ActivityFeedResponseSchema.parse(res.json());
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.title).toBe('Dune');
  });

  it('GET /api/admin/activity is 403 for a regular user', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-user',
      username: 'regular',
      email: 'regular@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, cfg.sessionSecret);
    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/activity',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('GET /api/admin/activity defaults to server scope and attributes items to each user', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'admin',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });
    const bob = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    seedBookDownload(db, {
      userId: admin.id,
      bookId: 1,
      title: 'Admin Book',
      downloadedAt: '2026-12-20T09:00:00.000Z',
    });
    seedBookDownload(db, {
      userId: bob.id,
      bookId: 2,
      title: 'Bob Book',
      downloadedAt: '2026-12-21T09:00:00.000Z',
    });

    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);
    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/activity',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');

    const body = ActivityFeedResponseSchema.parse(res.json());
    expect(body.scope).toBe('server');
    expect(body.items.map((item) => ({ title: item.title, userId: item.user.id }))).toEqual([
      { title: 'Bob Book', userId: bob.id },
      { title: 'Admin Book', userId: admin.id },
    ]);
  });

  it("GET /api/admin/activity?userId=N returns that user's feed; unknown id is 404", async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'admin',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });
    const bob = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });

    seedBookDownload(db, {
      userId: admin.id,
      bookId: 1,
      title: 'Admin Book',
      downloadedAt: '2026-12-20T09:00:00.000Z',
    });
    seedBookDownload(db, {
      userId: bob.id,
      bookId: 2,
      title: 'Bob Book',
      downloadedAt: '2026-12-21T09:00:00.000Z',
    });

    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);
    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: `/api/admin/activity?userId=${bob.id}`,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = ActivityFeedResponseSchema.parse(res.json());
    expect(body.scope).toBe('user');
    expect(body.items.map((item) => item.title)).toEqual(['Bob Book']);

    const missing = await app.inject({
      method: 'GET',
      url: '/api/admin/activity?userId=99999',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('GET /api/admin/activity/users lists users with lastLoginAt', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'zack',
      email: 'zack@example.com',
      thumb: null,
      role: 'admin',
    });
    upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: 'https://example.com/alice.png',
      role: 'user',
    });

    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);
    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/activity/users',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = AdminActivityUsersResponseSchema.parse(res.json());
    expect(body.users.map((u) => u.username)).toEqual(['alice', 'zack']);
    expect(body.users[0]?.lastLoginAt).not.toBeNull();
    expect(body.users[0]?.thumb).toBe('https://example.com/alice.png');
    expect(body.users[1]?.role).toBe('admin');
  });

  it('admin per-user stats, history and summary routes serve the target user; 403 for non-admins; 404 for unknown ids', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'admin',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });

    const getStatsForUser = vi.fn(
      async (user: AuthUser): Promise<UserStatsResponse> => ({
        configured: true,
        username: user.username,
        watchTime: [{ queryDays: 30, totalPlays: user.id, totalTimeSeconds: user.id * 600 }],
        topPlayers: [],
        recentHistory: [],
        fetchedAt: '2026-12-20T12:00:00.000Z',
      }),
    );

    const getHistoryForUser = vi.fn(
      async (user: AuthUser): Promise<WatchHistoryResponse> => ({
        configured: true,
        hasMore: false,
        items: [
          {
            id: `play-${user.id}`,
            title: `Watched by ${user.username}`,
            mediaType: 'movie',
            date: '2026-12-20T12:00:00.000Z',
            durationSeconds: 7200,
            percentComplete: 100,
          },
        ],
      }),
    );

    const personalStatsSources = createPersonalStatsSourceRegistry([
      {
        id: 'fake-watch',
        serviceSlug: 'fakewatch',
        isConfigured: () => true,
        handles: () => true,
        provider: {
          getStatsForUser,
          getHistoryForUser,
          clearCache: vi.fn(),
        },
      },
    ]);

    const userStatProviders = createUserStatProviderRegistry([
      {
        id: 'fake-footer',
        serviceSlug: 'fakewatch',
        isConfigured: () => true,
        getStats: async (user) => [
          {
            id: 'plays',
            serviceSlug: 'fakewatch',
            label: 'Plays',
            value: String(user.id),
          },
        ],
      },
    ]);

    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);
    const aliceSession = createSession(db, { userId: alice.id, ttlDays: 7 }, cfg.sessionSecret);
    const adminCookie = `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`;
    const aliceCookie = `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`;

    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      personalStatsSources,
      userStatProviders,
      startBackgroundWorkers: false,
    });

    // 403 for non-admins
    for (const url of [
      `/api/admin/stats/users/${alice.id}`,
      `/api/admin/stats/users/${alice.id}/history`,
      `/api/admin/stats/users/${alice.id}/summary`,
    ]) {
      const forbidden = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: aliceCookie },
      });
      expect(forbidden.statusCode).toBe(403);
    }

    // 404 for unknown user id, 400 for invalid user id
    for (const suffix of ['', '/history', '/summary']) {
      const missing = await app.inject({
        method: 'GET',
        url: `/api/admin/stats/users/99999${suffix}`,
        headers: { cookie: adminCookie },
      });
      expect(missing.statusCode).toBe(404);

      const invalid = await app.inject({
        method: 'GET',
        url: `/api/admin/stats/users/not-a-number${suffix}`,
        headers: { cookie: adminCookie },
      });
      expect(invalid.statusCode).toBe(400);
    }

    // 200 for admin targeting alice
    const statsRes = await app.inject({
      method: 'GET',
      url: `/api/admin/stats/users/${alice.id}?refresh=1`,
      headers: { cookie: adminCookie },
    });
    expect(statsRes.statusCode).toBe(200);
    const statsBody = UserStatsResponseSchema.parse(statsRes.json());
    expect(statsBody.configured && statsBody.watchTime[0]?.totalPlays).toBe(alice.id);
    expect(getStatsForUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: alice.id }),
      { bypassCache: true },
    );

    const historyRes = await app.inject({
      method: 'GET',
      url: `/api/admin/stats/users/${alice.id}/history?start=0&length=25`,
      headers: { cookie: adminCookie },
    });
    expect(historyRes.statusCode).toBe(200);
    const historyBody = WatchHistoryResponseSchema.parse(historyRes.json());
    expect(historyBody.configured && historyBody.items[0]?.title).toBe('Watched by alice');
    expect(getHistoryForUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: alice.id }),
      { start: 0, length: 25 },
    );

    const summaryRes = await app.inject({
      method: 'GET',
      url: `/api/admin/stats/users/${alice.id}/summary`,
      headers: { cookie: adminCookie },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.headers['cache-control']).toBe('private, no-store');
    const summaryBody = UserStatsFooterResponseSchema.parse(summaryRes.json());
    expect(summaryBody.stats).toEqual([
      {
        id: 'fake-footer:plays',
        serviceSlug: 'fakewatch',
        label: 'Plays',
        value: String(alice.id),
      },
    ]);
  });

  it('a fake second integration passed as extraActivitySources shows up in /api/admin/activity filtered by its service slug', async () => {
    const cfg = testConfig();
    db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'plex-admin',
      username: 'admin',
      email: 'admin@example.com',
      thumb: null,
      role: 'admin',
    });

    seedBookDownload(db, {
      userId: admin.id,
      bookId: 1,
      title: 'Local Book',
      downloadedAt: '2026-12-20T09:00:00.000Z',
    });

    const fakeSource: ActivitySource = {
      id: 'fakeflix',
      serviceSlug: 'fakeflix',
      kinds: ['watched'],
      isConfigured: () => true,
      list: async (user) => [
        {
          id: `fakeflix-${user.id}`,
          kind: 'watched',
          serviceSlug: 'fakeflix',
          user: { id: user.id, username: user.username, thumb: user.thumb },
          title: 'Fakeflix Movie',
          subtitle: '2026',
          mediaType: 'movie',
          detail: '100%',
          occurredAt: '2026-12-21T12:00:00.000Z',
        },
      ],
    };

    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, cfg.sessionSecret);
    app = await buildApp({
      config: cfg,
      db,
      logger: false,
      extraActivitySources: [fakeSource],
      startBackgroundWorkers: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/activity?services=fakeflix',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = ActivityFeedResponseSchema.parse(res.json());
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.serviceSlug).toBe('fakeflix');
    expect(body.items[0]?.title).toBe('Fakeflix Movie');
  });
});
