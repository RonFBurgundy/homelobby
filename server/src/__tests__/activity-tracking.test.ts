import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  ActivityFeedResponseSchema,
  type ActivityFeedResponse,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { listActivityEventsForUser } from '../db/activityEvents.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { migration as backfillMigration } from '../db/migrations/070_activity_events_backfill.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createActivityService,
  createActivitySourceRegistry,
  createLocalActivitySource,
} from '../services/activity/index.js';
import {
  createMediaAvailabilityService,
  createMediaAvailabilitySourceRegistry,
} from '../services/mediaAvailability/index.js';
import { createMediaBackendRegistry } from '../services/mediaBackends/index.js';
import {
  createLocalWatchlistAdapter,
  createWatchlistImportRegistry,
  createWatchlistService,
  createWatchlistSourceRegistry,
  type WatchlistAdapter,
  type WatchlistService,
} from '../services/watchlist/index.js';

let app: FastifyInstance | undefined;
let db: Database.Database;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('network access is not allowed in tests');
    }),
  );
  db = openDatabase(':memory:');
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  db.close();
  vi.unstubAllGlobals();
});

function addUser(name: string, role: 'user' | 'admin' = 'user'): AuthUser {
  return upsertUser(db, {
    plexUserId: `plex-${name}`,
    username: name,
    email: `${name}@example.com`,
    thumb: null,
    role,
  });
}

function localFeedService() {
  return createActivityService({
    registry: createActivitySourceRegistry([createLocalActivitySource({ db })]),
    log: { warn: () => undefined },
  });
}

function fakeAdapter(add: WatchlistAdapter['add']): WatchlistAdapter {
  return {
    id: 'fakewl',
    label: 'Fake Watchlist',
    synced: false,
    isAvailableFor: async () => true,
    list: async () => [],
    add,
    remove: async () => undefined,
  };
}

function watchlistWith(adapter: WatchlistAdapter): WatchlistService {
  const registry = createWatchlistSourceRegistry();
  registry.register(adapter);
  const logger = { warn: () => undefined };
  return createWatchlistService({
    registry,
    imports: createWatchlistImportRegistry(),
    local: createLocalWatchlistAdapter(db),
    db,
    mediaBackends: createMediaBackendRegistry(),
    mediaAvailability: createMediaAvailabilityService({
      sources: createMediaAvailabilitySourceRegistry(),
      logger,
    }),
    logger,
  });
}

describe('activity tracking', () => {
  it('records a book saved over PUT /api/saved in the user feed and the admin summary', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SESSION_SECRET: 'activity-tracking-test-secret-0123456789abcdef',
    });
    const admin = addUser('admin', 'admin');
    const alice = addUser('alice');
    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, config.sessionSecret);
    const session = createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false });
    const cookie = `${SESSION_COOKIE_NAME}=${session.rawToken}`;

    const save = await app.inject({
      method: 'PUT',
      url: '/api/saved',
      headers: { cookie, [CSRF_HEADER_NAME]: session.csrfToken },
      payload: {
        kind: 'book',
        itemId: '42',
        title: 'Dune',
        authors: ['Frank Herbert'],
        coverUrl: null,
      },
    });
    expect(save.statusCode).toBe(200);

    const mine = await app.inject({ method: 'GET', url: '/api/activity/me', headers: { cookie } });
    const myFeed: ActivityFeedResponse = ActivityFeedResponseSchema.parse(mine.json());
    expect(myFeed.items).toEqual([
      expect.objectContaining({
        kind: 'saved',
        title: 'Dune',
        subtitle: 'Frank Herbert',
        mediaType: 'book',
        serviceSlug: 'homelobby',
      }),
    ]);

    const server = await app.inject({
      method: 'GET',
      url: '/api/admin/activity',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}` },
    });
    const serverFeed = ActivityFeedResponseSchema.parse(server.json());
    expect(serverFeed.summary.byKind).toEqual([{ kind: 'saved', count: 1 }]);
  });

  it('records a watchlist add held by a non-local adapter under that adapter', async () => {
    const alice = addUser('alice');
    const add = vi.fn(async () => undefined);

    await watchlistWith(fakeAdapter(add)).add(alice, {
      mediaType: 'movie',
      tmdbId: 603,
      title: 'The Matrix',
    });

    expect(add).toHaveBeenCalledTimes(1);
    const feed = await localFeedService().getFeed(alice, { limit: 10 });
    expect(feed.items).toEqual([
      expect.objectContaining({
        kind: 'watchlisted',
        serviceSlug: 'fakewl',
        title: 'The Matrix',
        mediaType: 'movie',
      }),
    ]);
    expect(feed.summary.byService).toEqual([{ serviceSlug: 'fakewl', count: 1 }]);
  });

  it('records nothing and propagates the error when the adapter add throws', async () => {
    const alice = addUser('alice');
    const service = watchlistWith(
      fakeAdapter(async () => {
        throw new Error('upstream refused');
      }),
    );

    await expect(service.add(alice, { mediaType: 'tv', tmdbId: 1396 })).rejects.toThrow(
      'upstream refused',
    );
    expect(listActivityEventsForUser(db, alice.id, 10)).toEqual([]);
  });

  it('counts every saved item in the admin summary, beyond the per-user fetch window', async () => {
    const alice = addUser('alice');
    const insert = db.prepare<[number, string, string]>(
      `INSERT INTO user_activity_events
         (user_id, kind, service_slug, media_type, item_id, title, occurred_at)
       VALUES (?, 'saved', 'homelobby', 'book', ?, ?, '2026-12-01T00:00:00.000Z')`,
    );
    for (let i = 0; i < 30; i += 1) insert.run(alice.id, `book:${i}`, `Book ${i}`);

    const feed = await localFeedService().getServerFeed([alice], { limit: 5 });

    expect(feed.items).toHaveLength(5);
    expect(feed.summary.total).toBe(30);
    expect(feed.summary.byKind).toEqual([{ kind: 'saved', count: 30 }]);
    expect(feed.summary.byUser.map((entry) => entry.count)).toEqual([30]);

    const filtered = await localFeedService().getServerFeed([alice], {
      limit: 5,
      kinds: ['watchlisted'],
    });
    expect(filtered.summary.total).toBe(0);
  });

  it('applies the kind filter before the per-user limit', async () => {
    const alice = addUser('alice');
    const insert = db.prepare<[number, string, string, string, string]>(
      `INSERT INTO user_activity_events
         (user_id, kind, service_slug, media_type, item_id, title, occurred_at)
       VALUES (?, ?, 'homelobby', 'book', ?, ?, ?)`,
    );
    for (let i = 0; i < 3; i += 1) {
      insert.run(alice.id, 'saved', `book:${i}`, `Saved ${i}`, '2026-11-01T00:00:00.000Z');
    }
    for (let i = 0; i < 30; i += 1) {
      insert.run(alice.id, 'watchlisted', `movie:${i}`, `Watch ${i}`, '2026-12-01T00:00:00.000Z');
    }

    const server = await localFeedService().getServerFeed([alice], {
      limit: 100,
      kinds: ['saved'],
    });
    const own = await localFeedService().getFeed(alice, { limit: 5, kinds: ['saved'] });

    for (const feed of [server, own]) {
      expect(feed.items.map((item) => item.title).sort()).toEqual([
        'Saved 0',
        'Saved 1',
        'Saved 2',
      ]);
      expect(feed.summary.total).toBe(3);
    }
  });

  it('falls back to counting fetched items when a source count fails', async () => {
    const alice = addUser('alice');
    const warnings: string[] = [];
    const service = createActivityService({
      registry: createActivitySourceRegistry([
        {
          id: 'fakeflix',
          serviceSlug: 'fakeflix',
          kinds: ['watched'],
          isConfigured: () => true,
          list: async (user) => [
            {
              id: 'f1',
              kind: 'watched',
              serviceSlug: 'fakeflix',
              user: { id: user.id, username: user.username, thumb: user.thumb },
              title: 'Arrival',
              subtitle: null,
              mediaType: 'movie',
              detail: null,
              occurredAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          countByKind: async () => {
            throw new Error('count unavailable');
          },
        },
      ]),
      log: { warn: (_obj, msg) => warnings.push(msg) },
    });

    const feed = await service.getServerFeed([alice], { limit: 10 });

    expect(feed.summary.total).toBe(1);
    expect(warnings).toEqual(['Activity source count failed; counting fetched items instead']);
  });

  it('backfills watchlist and saved rows once and never produces bookmarked items', async () => {
    const alice = addUser('alice');
    const watch = db.prepare<[number, number, string | null]>(
      `INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at)
       VALUES (?, 'movie', ?, ?, '2026-12-02T00:00:00.000Z')`,
    );
    watch.run(alice.id, 603, 'The Matrix');
    watch.run(alice.id, 550, null);
    db.prepare<[number]>(
      `INSERT INTO saved_items (user_id, kind, item_id, title, authors, cover_url, created_at)
       VALUES (?, 'book', '42', 'Dune', '["Frank Herbert"]', NULL, '2026-12-03T00:00:00.000Z')`,
    ).run(alice.id);

    backfillMigration.up(db);
    backfillMigration.up(db);

    const events = listActivityEventsForUser(db, alice.id, 10);
    expect(
      events.map((e) => [e.kind, e.item_id, e.title, e.subtitle, e.occurred_at]),
    ).toEqual([
      ['saved', 'book:42', 'Dune', 'Frank Herbert', '2026-12-03T00:00:00.000Z'],
      ['watchlisted', 'movie:550', 'Untitled', null, '2026-12-02T00:00:00.000Z'],
      ['watchlisted', 'movie:603', 'The Matrix', null, '2026-12-02T00:00:00.000Z'],
    ]);

    const feed = await localFeedService().getFeed(alice, { limit: 10 });
    expect(feed.items).toHaveLength(3);
    expect(feed.items.some((item) => item.kind === 'bookmarked')).toBe(false);
  });
});
