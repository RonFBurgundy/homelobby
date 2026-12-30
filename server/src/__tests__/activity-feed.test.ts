import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import {
  ActivityFeedResponseSchema,
  ActivityQuerySchema,
  type AuthUser,
  type WatchHistoryResponse,
} from '@homelobby/shared';
import { openDatabase, upsertUser } from '../db/index.js';
import { createRequestSourceRegistry, type RequestSource, type RequestSourceContext } from '../services/requests/index.js';
import {
  createPersonalStatsSourceRegistry,
  type PersonalStatsProvider,
  type PersonalStatsSource,
} from '../services/stats/index.js';
import {
  createActivityService,
  createActivitySourceRegistry,
  createLocalActivitySource,
  createRequestActivitySource,
  createWatchActivitySource,
  type ActivityLogger,
  type ActivitySource,
  type ActivitySourceItem,
} from '../services/activity/index.js';

function makeLogger(): { readonly log: ActivityLogger; readonly warnings: Array<{ obj: object; msg: string }> } {
  const warnings: Array<{ obj: object; msg: string }> = [];
  return {
    warnings,
    log: {
      warn(obj, msg) {
        warnings.push({ obj, msg });
      },
    },
  };
}

function makeUser(overrides: Partial<AuthUser> & { readonly id: number; readonly username: string }): AuthUser {
  return {
    id: overrides.id,
    plexUserId: overrides.plexUserId ?? `plex-${overrides.username}`,
    authProvider: overrides.authProvider ?? 'plex',
    username: overrides.username,
    email: overrides.email ?? `${overrides.username}@example.com`,
    thumb: overrides.thumb ?? null,
    role: overrides.role ?? 'user',
    subject: overrides.subject ?? null,
  };
}

function makeSourceItem(
  user: AuthUser,
  overrides: Partial<ActivitySourceItem> & {
    readonly id: string;
    readonly kind: ActivitySourceItem['kind'];
    readonly title: string;
    readonly occurredAt: string;
  },
): ActivitySourceItem {
  return {
    id: overrides.id,
    kind: overrides.kind,
    serviceSlug: overrides.serviceSlug ?? 'homelobby',
    user: { id: user.id, username: user.username, thumb: user.thumb },
    title: overrides.title,
    subtitle: overrides.subtitle ?? null,
    mediaType: overrides.mediaType ?? null,
    detail: overrides.detail ?? null,
    occurredAt: overrides.occurredAt,
  };
}

function makeWatchProvider(
  getHistory: (
    user: AuthUser,
    page: { start: number; length: number },
  ) => Promise<WatchHistoryResponse>,
): PersonalStatsProvider {
  return {
    getStatsForUser: async () => ({ configured: false, reason: 'unused in test' }),
    getHistoryForUser: getHistory,
    clearCache: () => undefined,
  };
}

const dbs: Database.Database[] = [];

afterEach(() => {
  for (const db of dbs) db.close();
  dbs.length = 0;
  vi.restoreAllMocks();
});

function openTestDb(): Database.Database {
  const db = openDatabase(':memory:');
  dbs.push(db);
  return db;
}

describe('activity-feed-core', () => {
  it('merges sources newest first and stamps sourceId', async () => {
    const alice = makeUser({ id: 1, username: 'alice', thumb: 'https://example.com/a.png' });
    const { log } = makeLogger();

    const sourceA: ActivitySource = {
      id: 'alpha',
      serviceSlug: 'alpha',
      kinds: ['watched'],
      isConfigured: () => true,
      list: async () => [
        makeSourceItem(alice, {
          id: 'a-old',
          kind: 'watched',
          serviceSlug: 'alpha',
          title: 'Old Movie',
          occurredAt: '2026-01-01T10:00:00.000Z',
        }),
        makeSourceItem(alice, {
          id: 'a-new',
          kind: 'watched',
          serviceSlug: 'alpha',
          title: 'Newest Movie',
          occurredAt: '2026-01-03T10:00:00.000Z',
        }),
        makeSourceItem(alice, {
          id: 'a-bad-date',
          kind: 'watched',
          serviceSlug: 'alpha',
          title: 'Corrupt Timestamp',
          occurredAt: 'not-a-date',
        }),
      ],
    };

    const sourceB: ActivitySource = {
      id: 'beta',
      serviceSlug: 'beta',
      kinds: ['requested'],
      isConfigured: () => true,
      list: async () => [
        makeSourceItem(alice, {
          id: 'b-mid',
          kind: 'requested',
          serviceSlug: 'beta',
          title: 'Middle Request',
          occurredAt: '2026-01-02T10:00:00.000Z',
        }),
      ],
    };

    const registry = createActivitySourceRegistry([sourceA, sourceB]);
    const service = createActivityService({ registry, log });

    const feed = await service.getFeed(alice, { limit: 10 });
    expect(ActivityFeedResponseSchema.parse(feed)).toEqual(feed);
    expect(feed.scope).toBe('user');
    expect(feed.items.map((item) => [item.id, item.sourceId])).toEqual([
      ['a-new', 'alpha'],
      ['b-mid', 'beta'],
      ['a-old', 'alpha'],
    ]);
    expect(feed.sources).toEqual([
      { id: 'alpha', ok: true },
      { id: 'beta', ok: true },
    ]);
    expect(feed.summary.total).toBe(3);
  });

  it("local source returns only the given user's downloads, bookmarks, watchlist and saved items", async () => {
    const db = openTestDb();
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

    db.prepare(
      `INSERT INTO book_downloads (user_id, book_id, title, authors, format, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(alice.id, 101, 'Dune', JSON.stringify(['Frank Herbert']), 'epub', '2026-02-01T12:00:00.000Z');
    db.prepare(
      `INSERT INTO book_downloads (user_id, book_id, title, authors, format, downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(bob.id, 102, 'Bob Book', JSON.stringify(['Bob Author']), 'pdf', '2026-02-01T13:00:00.000Z');

    db.prepare(
      `INSERT INTO book_bookmarks (user_id, book_id, title, authors, has_cover, formats, created_at)
       VALUES (?, ?, ?, ?, 0, '[]', ?)`,
    ).run(alice.id, 201, 'Hyperion', 'not-valid-json', '2026-02-02T12:00:00.000Z');
    db.prepare(
      `INSERT INTO book_bookmarks (user_id, book_id, title, authors, has_cover, formats, created_at)
       VALUES (?, ?, ?, ?, 0, '[]', ?)`,
    ).run(bob.id, 202, 'Bob Bookmark', JSON.stringify(['Someone']), '2026-02-02T13:00:00.000Z');

    db.prepare(
      `INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(alice.id, 'movie', 550, null, '2026-02-03T12:00:00.000Z');
    db.prepare(
      `INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(bob.id, 'tv', 1396, 'Breaking Bad', '2026-02-03T13:00:00.000Z');

    db.prepare(
      `INSERT INTO saved_items (user_id, kind, item_id, title, authors, cover_url, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    ).run(alice.id, 'podcast', 'pod-1', 'Darknet Diaries', JSON.stringify(['Jack Rhysider']), '2026-02-04T12:00:00.000Z');
    db.prepare(
      `INSERT INTO saved_items (user_id, kind, item_id, title, authors, cover_url, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    ).run(bob.id, 'podcast', 'pod-2', 'Bob Pod', JSON.stringify(['Host']), '2026-02-04T13:00:00.000Z');

    const local = createLocalActivitySource({ db });
    const items = await local.list(alice, { limit: 20 });

    expect(items).toHaveLength(4);
    expect(items.every((item) => item.user.id === alice.id)).toBe(true);

    const byKind = new Map(items.map((item) => [item.kind, item]));
    expect(byKind.get('downloaded')).toMatchObject({
      kind: 'downloaded',
      serviceSlug: 'homelobby',
      title: 'Dune',
      subtitle: 'Frank Herbert',
      mediaType: 'ebook',
      detail: 'EPUB',
      occurredAt: '2026-02-01T12:00:00.000Z',
    });
    expect(byKind.get('bookmarked')).toMatchObject({
      id: 'bookmark:201',
      kind: 'bookmarked',
      title: 'Hyperion',
      subtitle: null,
      mediaType: 'ebook',
      detail: null,
      occurredAt: '2026-02-02T12:00:00.000Z',
    });
    expect(byKind.get('watchlisted')).toMatchObject({
      id: 'watchlist:movie:550',
      kind: 'watchlisted',
      title: 'Untitled',
      subtitle: null,
      mediaType: 'movie',
      detail: null,
      occurredAt: '2026-02-03T12:00:00.000Z',
    });
    expect(byKind.get('saved')).toMatchObject({
      id: 'saved:podcast:pod-1',
      kind: 'saved',
      title: 'Darknet Diaries',
      subtitle: 'Jack Rhysider',
      mediaType: 'podcast',
      detail: null,
      occurredAt: '2026-02-04T12:00:00.000Z',
    });
  });

  it("request source never returns other users' requests", async () => {
    const admin = makeUser({ id: 1, username: 'admin', role: 'admin' });
    const { log } = makeLogger();
    const seenAllUsers: boolean[] = [];

    const fakeRequestSource: RequestSource = {
      id: 'seerr',
      label: 'Seerr',
      domain: 'media',
      mediaTypes: ['movie', 'tv'],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async (ctx: RequestSourceContext) => {
        seenAllUsers.push(ctx.allUsers);
        return [
          {
            id: '42',
            domain: 'media',
            mediaType: 'movie',
            externalId: '550',
            title: 'Fight Club',
            subtitle: '1999',
            imageUrl: null,
            status: 'available',
            requestedBy: ctx.viewer.username,
            createdAt: '2026-03-01T15:00:00.000Z',
            group: null,
            book: null,
          },
        ];
      },
    };

    const requestSources = createRequestSourceRegistry();
    requestSources.register(fakeRequestSource);

    const source = createRequestActivitySource({ requestSources, log });
    expect(source.isConfigured()).toBe(true);

    const items = await source.list(admin, { limit: 10 });
    expect(seenAllUsers).toEqual([false]);
    expect(items).toEqual([
      {
        id: 'request:seerr:42',
        kind: 'requested',
        serviceSlug: 'seerr',
        user: { id: admin.id, username: admin.username, thumb: null },
        title: 'Fight Club',
        subtitle: '1999',
        mediaType: 'movie',
        detail: 'available',
        occurredAt: '2026-03-01T15:00:00.000Z',
      },
    ]);
  });

  it('watch source maps history and returns [] when not configured', async () => {
    const alice = makeUser({ id: 1, username: 'alice' });
    let configured = true;
    const seenLengths: number[] = [];

    const personalStats = createPersonalStatsSourceRegistry([
      {
        id: 'tautulli',
        serviceSlug: 'tautulli',
        isConfigured: () => configured,
        handles: () => true,
        provider: makeWatchProvider(async (_user, page) => {
          seenLengths.push(page.length);
          if (!configured) {
            return { configured: false, reason: 'Tautulli not configured' };
          }
          return {
            configured: true,
            hasMore: false,
            items: [
              {
                id: 'play-1',
                title: 'Arrival',
                mediaType: 'movie',
                date: '2026-03-02T20:00:00.000Z',
                durationSeconds: 6900,
                percentComplete: 95,
              },
              {
                id: 'play-2',
                title: 'Severance S01E01',
                mediaType: 'episode',
                date: '2026-03-01T20:00:00.000Z',
                durationSeconds: 3000,
                percentComplete: 42.6,
              },
            ],
          };
        }),
      },
    ]);

    const watchSource = createWatchActivitySource({ personalStats });
    expect(watchSource.isConfigured()).toBe(true);

    const items = await watchSource.list(alice, { limit: 100 });
    expect(seenLengths).toEqual([50]);
    expect(items).toEqual([
      {
        id: 'watch:play-1',
        kind: 'watched',
        serviceSlug: 'tautulli',
        user: { id: alice.id, username: alice.username, thumb: null },
        title: 'Arrival',
        subtitle: null,
        mediaType: 'movie',
        detail: null,
        occurredAt: '2026-03-02T20:00:00.000Z',
      },
      {
        id: 'watch:play-2',
        kind: 'watched',
        serviceSlug: 'tautulli',
        user: { id: alice.id, username: alice.username, thumb: null },
        title: 'Severance S01E01',
        subtitle: null,
        mediaType: 'episode',
        detail: '43% watched',
        occurredAt: '2026-03-01T20:00:00.000Z',
      },
    ]);

    // Provider returns configured: false
    const unconfiguredProviderRegistry = createPersonalStatsSourceRegistry([
      {
        id: 'tautulli',
        serviceSlug: 'tautulli',
        isConfigured: () => true,
        handles: () => true,
        provider: makeWatchProvider(async () => ({ configured: false, reason: 'disabled' })),
      },
    ]);
    const watchUnconfigured = createWatchActivitySource({
      personalStats: unconfiguredProviderRegistry,
    });
    expect(await watchUnconfigured.list(alice, { limit: 10 })).toEqual([]);

    // Registry source itself not configured
    configured = false;
    expect(watchSource.isConfigured()).toBe(false);
    expect(await watchSource.list(alice, { limit: 10 })).toEqual([]);
  });

  it('a failing or slow source is reported ok:false and the rest still return', async () => {
    const alice = makeUser({ id: 1, username: 'alice' });
    const { log, warnings } = makeLogger();

    const goodSource: ActivitySource = {
      id: 'good',
      serviceSlug: 'good',
      kinds: ['saved'],
      isConfigured: () => true,
      list: async () => [
        makeSourceItem(alice, {
          id: 'ok-1',
          kind: 'saved',
          serviceSlug: 'good',
          title: 'Healthy Item',
          occurredAt: '2026-03-05T10:00:00.000Z',
        }),
      ],
    };

    const failingSource: ActivitySource = {
      id: 'broken',
      serviceSlug: 'broken',
      kinds: ['watched'],
      isConfigured: () => true,
      list: async () => {
        throw new Error('upstream 502');
      },
    };

    const slowSource: ActivitySource = {
      id: 'slow',
      serviceSlug: 'slow',
      kinds: ['requested'],
      isConfigured: () => true,
      list: () => new Promise<ActivitySourceItem[]>(() => undefined),
    };

    const registry = createActivitySourceRegistry([goodSource, failingSource, slowSource]);
    const service = createActivityService({ registry, log, timeoutMs: 20 });

    const feed = await service.getFeed(alice, { limit: 10 });
    expect(feed.items.map((item) => item.id)).toEqual(['ok-1']);
    expect(feed.sources).toEqual([
      { id: 'good', ok: true },
      { id: 'broken', ok: false },
      { id: 'slow', ok: false },
    ]);
    expect(warnings).toHaveLength(2);
    expect(warnings.every((w) => w.msg === 'Activity source failed')).toBe(true);
  });

  it('kinds and services filters skip non-matching sources and items; summary counts by kind, service and user', async () => {
    const alice = makeUser({ id: 1, username: 'alice' });
    const { log } = makeLogger();
    const skippedSourceCalled = vi.fn();

    const watchSource: ActivitySource = {
      id: 'watch',
      serviceSlug: 'homelobby',
      kinds: ['watched'],
      isConfigured: () => true,
      list: async () => {
        skippedSourceCalled();
        return [];
      },
    };

    const mixedSource: ActivitySource = {
      id: 'mixed',
      serviceSlug: 'homelobby',
      kinds: ['requested', 'saved'],
      isConfigured: () => true,
      list: async () => [
        makeSourceItem(alice, {
          id: 'r1',
          kind: 'requested',
          serviceSlug: 'seerr',
          title: 'Movie 1',
          occurredAt: '2026-03-04T10:00:00.000Z',
        }),
        makeSourceItem(alice, {
          id: 'r2',
          kind: 'requested',
          serviceSlug: 'seerr',
          title: 'Movie 2',
          occurredAt: '2026-03-03T10:00:00.000Z',
        }),
        makeSourceItem(alice, {
          id: 'r3',
          kind: 'requested',
          serviceSlug: 'trackseerr',
          title: 'Album 1',
          occurredAt: '2026-03-02T10:00:00.000Z',
        }),
        makeSourceItem(alice, {
          id: 's1',
          kind: 'saved',
          serviceSlug: 'homelobby',
          title: 'Saved 1',
          occurredAt: '2026-03-01T10:00:00.000Z',
        }),
      ],
    };

    const registry = createActivitySourceRegistry([watchSource, mixedSource]);
    const service = createActivityService({ registry, log });

    // Filter kinds: ['requested'], services: ['seerr'], limit: 1 (summary must count BEFORE slicing)
    const feed = await service.getFeed(alice, {
      limit: 1,
      kinds: ['requested'],
      services: ['seerr'],
    });

    expect(skippedSourceCalled).not.toHaveBeenCalled();
    expect(feed.sources).toEqual([{ id: 'mixed', ok: true }]);
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]?.id).toBe('r1');
    expect(feed.summary).toEqual({
      total: 2,
      byKind: [{ kind: 'requested', count: 2 }],
      byService: [{ serviceSlug: 'seerr', count: 2 }],
      byUser: [{ user: { id: 1, username: 'alice', thumb: null }, count: 2 }],
    });
  });

  it('getServerFeed merges several users, attributes each item to its user, respects concurrency, and serves a cached repeat within the TTL', async () => {
    const users = [
      makeUser({ id: 1, username: 'alice' }),
      makeUser({ id: 2, username: 'bob' }),
      makeUser({ id: 3, username: 'carol' }),
      makeUser({ id: 4, username: 'dave' }),
      makeUser({ id: 5, username: 'erin' }),
    ];
    const { log } = makeLogger();
    let currentNow = 1_000_000;
    let inFlight = 0;
    let maxInFlight = 0;
    let listCalls = 0;

    const source: ActivitySource = {
      id: 'shared-source',
      serviceSlug: 'tautulli',
      kinds: ['watched'],
      isConfigured: () => true,
      list: async (user, { limit }) => {
        listCalls += 1;
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight -= 1;
        expect(limit).toBe(25);
        // Intentionally reuse the same item id across users to verify per-user dedupe key
        return [
          makeSourceItem(user, {
            id: 'same-id',
            kind: 'watched',
            serviceSlug: 'tautulli',
            title: `Watch by ${user.username}`,
            occurredAt: `2026-03-0${user.id}T10:00:00.000Z`,
          }),
        ];
      },
    };

    const registry = createActivitySourceRegistry([source]);
    const service = createActivityService({
      registry,
      log,
      now: () => currentNow,
      serverCacheTtlMs: 60_000,
      concurrency: 2,
      perUserLimit: 25,
    });

    const first = await service.getServerFeed(users, { limit: 10 });
    expect(ActivityFeedResponseSchema.parse(first)).toEqual(first);
    expect(first.scope).toBe('server');
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(maxInFlight).toBe(2);
    expect(listCalls).toBe(5);
    expect(first.items).toHaveLength(5);
    expect(first.items.map((item) => item.user.username)).toEqual([
      'erin',
      'dave',
      'carol',
      'bob',
      'alice',
    ]);
    expect(first.summary.total).toBe(5);
    expect(first.summary.byUser).toHaveLength(5);

    // Within TTL (and different user array ordering) -> served from cache
    currentNow += 30_000;
    const second = await service.getServerFeed([...users].reverse(), { limit: 10 });
    expect(listCalls).toBe(5);
    expect(second).toEqual(first);

    // Past TTL -> refetches
    currentNow += 31_000;
    await service.getServerFeed(users, { limit: 10 });
    expect(listCalls).toBe(10);
  });

  it("watch source tags items with the answering integration's serviceSlug and returns [] when no source handles the user", async () => {
    const plexUser = makeUser({ id: 1, username: 'plexuser', authProvider: 'plex' });
    const jellyUser = makeUser({ id: 2, username: 'jellyuser', authProvider: 'jellyfin' });
    const localUser = makeUser({ id: 3, username: 'localuser', authProvider: 'local' });

    const tautulli: PersonalStatsSource = {
      id: 'tautulli',
      serviceSlug: 'tautulli',
      isConfigured: () => true,
      handles: (user) => user.authProvider === 'plex',
      provider: makeWatchProvider(async () => ({
        configured: true,
        hasMore: false,
        items: [
          {
            id: 'p1',
            title: 'Plex Play',
            mediaType: 'movie',
            date: '2026-03-10T10:00:00.000Z',
            durationSeconds: 3600,
            percentComplete: 100,
          },
        ],
      })),
    };

    const jellystat: PersonalStatsSource = {
      id: 'jellystat',
      serviceSlug: 'jellystat',
      isConfigured: () => true,
      handles: (user) => user.authProvider === 'jellyfin',
      provider: makeWatchProvider(async () => ({
        configured: true,
        hasMore: false,
        items: [
          {
            id: 'j1',
            title: 'Jellyfin Play',
            mediaType: 'episode',
            date: '2026-03-10T11:00:00.000Z',
            durationSeconds: 1800,
            percentComplete: 50,
          },
        ],
      })),
    };

    const personalStats = createPersonalStatsSourceRegistry([tautulli, jellystat]);
    const watchSource = createWatchActivitySource({ personalStats });

    const plexItems = await watchSource.list(plexUser, { limit: 10 });
    expect(plexItems).toHaveLength(1);
    expect(plexItems[0]?.serviceSlug).toBe('tautulli');

    const jellyItems = await watchSource.list(jellyUser, { limit: 10 });
    expect(jellyItems).toHaveLength(1);
    expect(jellyItems[0]?.serviceSlug).toBe('jellystat');

    // No fallback to last source when none handles the user
    const localItems = await watchSource.list(localUser, { limit: 10 });
    expect(localItems).toEqual([]);
  });

  it('a fake second integration registered as an ActivitySource appears in the feed end to end', async () => {
    const db = openTestDb();
    const alice = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const { log } = makeLogger();

    db.prepare(
      `INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(alice.id, 'movie', 603, 'The Matrix', '2026-03-11T10:00:00.000Z');

    const customIntegration: ActivitySource = {
      id: 'fakeflix',
      serviceSlug: 'fakeflix',
      kinds: ['watched'],
      isConfigured: () => true,
      list: async (user) => [
        makeSourceItem(user, {
          id: 'ff-1',
          kind: 'watched',
          serviceSlug: 'fakeflix',
          title: 'FakeFlix Original',
          mediaType: 'movie',
          detail: null,
          occurredAt: '2026-03-11T12:00:00.000Z',
        }),
      ],
    };

    const registry = createActivitySourceRegistry([createLocalActivitySource({ db })]);
    registry.register(customIntegration);

    const service = createActivityService({ registry, log });
    const feed = await service.getFeed(alice, { limit: 20 });

    expect(ActivityFeedResponseSchema.parse(feed)).toEqual(feed);
    expect(feed.items.map((item) => [item.id, item.sourceId, item.serviceSlug])).toEqual([
      ['ff-1', 'fakeflix', 'fakeflix'],
      ['watchlist:movie:603', 'homelobby', 'homelobby'],
    ]);
    expect(feed.summary.byService).toEqual([
      { serviceSlug: 'fakeflix', count: 1 },
      { serviceSlug: 'homelobby', count: 1 },
    ]);
  });

  it('ActivityQuerySchema rejects an unknown kind and caps limit at 200', () => {
    const defaults = ActivityQuerySchema.parse({});
    expect(defaults).toEqual({ limit: 100 });

    const parsed = ActivityQuerySchema.parse({
      limit: '50',
      kinds: 'watched, requested',
      services: 'tautulli,seerr',
      userId: '7',
    });
    expect(parsed).toEqual({
      limit: 50,
      kinds: ['watched', 'requested'],
      services: ['tautulli', 'seerr'],
      userId: 7,
    });

    expect(ActivityQuerySchema.safeParse({ kinds: 'watched,unknown_kind' }).success).toBe(false);
    expect(ActivityQuerySchema.safeParse({ limit: 201 }).success).toBe(false);
    expect(ActivityQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(ActivityQuerySchema.safeParse({ services: 'Invalid Slug' }).success).toBe(false);
  });
});
