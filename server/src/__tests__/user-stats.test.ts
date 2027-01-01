import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  UserStatsFooterResponseSchema,
  type AuthUser,
  type RecentRequestItem,
  type TrackseerrListensResponse,
  type UserStat,
  type UserStatsResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import type { MusicRequestProvider, StatsProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createRequestSourceRegistry } from '../services/requests/registry.js';
import type { RequestSource } from '../services/requests/types.js';
import {
  createRequestStatsProvider,
  createTautulliStatProvider,
  createTrackseerrStatProvider,
  createUserStatProviderRegistry,
  createUserStatsService,
  MAX_LISTEN_PAGES,
  type UserStatProvider,
} from '../services/stats/index.js';
import { createDefaultUserStatProviderRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

const NOW = new Date('2026-12-17T12:00:00Z');
const warn = vi.fn();
const logger = { warn };

function user(id: number, plexUserId = `plex-${id}`): AuthUser {
  return { id, plexUserId, authProvider: 'plex', subject: null, username: `user${id}`, email: null, thumb: null, role: 'user' };
}

function stat(id: string, value = '1'): UserStat {
  return { id, label: id, value, serviceSlug: 'ignored' };
}

function fakeProvider(
  id: string,
  getStats: (u: AuthUser) => Promise<UserStat[]>,
  configured = true,
): UserStatProvider {
  return { id, serviceSlug: id, isConfigured: () => configured, getStats };
}

afterEach(() => {
  warn.mockClear();
  vi.useRealTimers();
});

describe('user stat provider registry', () => {
  it('rejects duplicate and invalid ids', () => {
    const registry = createUserStatProviderRegistry([fakeProvider('a', async () => [])]);
    expect(() => registry.register(fakeProvider('a', async () => []))).toThrow(/already registered/);
    expect(() => registry.register(fakeProvider('Bad Id', async () => []))).toThrow(/Invalid/);
  });

  it('registers a fake second integration through its descriptor', () => {
    const comics: IntegrationDescriptor = {
      slug: 'kavita',
      name: 'Kavita',
      description: 'Comics',
      categories: ['books'],
      icon: 'book',
      envKeys: [],
      capabilities: [],
      register: {
        userStats: (registry) =>
          registry.register(fakeProvider('kavita', async () => [stat('issues-read', '9')])),
      },
      create: () => ({}),
    };
    const registry = createDefaultUserStatProviderRegistry(createTestShared(), [comics]);
    expect(registry.list().map((p) => p.id)).toEqual(['kavita', 'homelobby-requests']);
  });
});

describe('user stats service', () => {
  it('merges providers, namespaces ids and forces the provider service slug', async () => {
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([
        fakeProvider('one', async () => [stat('x', '5')]),
        fakeProvider('two', async () => [stat('x', '6')]),
        fakeProvider('off', async () => [stat('nope')], false),
      ]),
      logger,
    });
    const stats = await service.getStatsForUser(user(1));
    expect(stats.map((s) => [s.id, s.value, s.serviceSlug])).toEqual([
      ['one:x', '5', 'one'],
      ['two:x', '6', 'two'],
    ]);
  });

  it('drops a provider that rejects and logs a warning, keeping the rest', async () => {
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([
        fakeProvider('bad', async () => {
          throw new Error('upstream down');
        }),
        fakeProvider('good', async () => [stat('ok')]),
      ]),
      logger,
    });
    const stats = await service.getStatsForUser(user(1));
    expect(stats.map((s) => s.id)).toEqual(['good:ok']);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'bad', err: 'upstream down' }),
      expect.any(String),
    );
  });

  it('drops a provider that exceeds the timeout', async () => {
    vi.useFakeTimers();
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([
        fakeProvider('slow', () => new Promise<UserStat[]>(() => undefined)),
        fakeProvider('fast', async () => [stat('ok')]),
      ]),
      logger,
      timeoutMs: 3000,
    });
    const pending = service.getStatsForUser(user(1));
    await vi.advanceTimersByTimeAsync(3000);
    const stats = await pending;
    expect(stats.map((s) => s.id)).toEqual(['fast:ok']);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'slow', err: expect.stringContaining('timed out') }),
      expect.any(String),
    );
  });

  it('drops invalid stats without failing the provider', async () => {
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([
        fakeProvider('p', async () => [stat('good'), { ...stat('bad'), value: '' }]),
      ]),
      logger,
    });
    expect((await service.getStatsForUser(user(1))).map((s) => s.id)).toEqual(['p:good']);
  });

  it('caches per user for 5 minutes, then refetches', async () => {
    let clock = 1_000;
    const getStats = vi.fn(async (u: AuthUser) => [stat('id', String(u.id))]);
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([fakeProvider('p', getStats)]),
      logger,
      now: () => clock,
    });
    await service.getStatsForUser(user(1));
    await service.getStatsForUser(user(1));
    expect(getStats).toHaveBeenCalledTimes(1);
    clock += 5 * 60 * 1000 - 1;
    await service.getStatsForUser(user(1));
    expect(getStats).toHaveBeenCalledTimes(1);
    clock += 2;
    await service.getStatsForUser(user(1));
    expect(getStats).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight fetch for concurrent calls by the same user', async () => {
    const getStats = vi.fn(async () => [stat('id')]);
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([fakeProvider('p', getStats)]),
      logger,
    });
    await Promise.all([service.getStatsForUser(user(1)), service.getStatsForUser(user(1))]);
    expect(getStats).toHaveBeenCalledTimes(1);
  });

  it('caches a result missing a failed provider only briefly', async () => {
    let clock = 0;
    let fail = true;
    const getStats = vi.fn(async () => {
      if (fail) throw new Error('boom');
      return [stat('id')];
    });
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([fakeProvider('p', getStats)]),
      logger,
      now: () => clock,
    });
    expect(await service.getStatsForUser(user(1))).toEqual([]);
    fail = false;
    clock += 31_000;
    expect((await service.getStatsForUser(user(1))).length).toBe(1);
  });

  it('keeps the cache bounded and evicts the oldest entry', async () => {
    const getStats = vi.fn(async () => [stat('id')]);
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([fakeProvider('p', getStats)]),
      logger,
      maxEntries: 2,
    });
    await service.getStatsForUser(user(1));
    await service.getStatsForUser(user(2));
    await service.getStatsForUser(user(3)); // evicts user 1
    expect(getStats).toHaveBeenCalledTimes(3);
    await service.getStatsForUser(user(2)); // still cached
    expect(getStats).toHaveBeenCalledTimes(3);
    await service.getStatsForUser(user(1)); // refetched
    expect(getStats).toHaveBeenCalledTimes(4);
  });

  it('never serves one user the cached stats of another', async () => {
    const service = createUserStatsService({
      registry: createUserStatProviderRegistry([
        fakeProvider('p', async (u) => [stat('who', u.plexUserId ?? undefined)]),
      ]),
      logger,
    });
    const a = await service.getStatsForUser(user(1, 'plex-a'));
    const b = await service.getStatsForUser(user(2, 'plex-b'));
    expect(a[0]?.value).toBe('plex-a');
    expect(b[0]?.value).toBe('plex-b');
  });
});

describe('tautulli stat provider', () => {
  const history = (title: string, daysAgo: number) => ({
    title,
    fullTitle: title,
    mediaType: 'movie',
    year: null,
    playedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
    durationSeconds: 60,
    watchedStatus: 1,
    player: 'tv',
  });
  const response = (overrides: Partial<Extract<UserStatsResponse, { configured: true }>> = {}): UserStatsResponse => ({
    configured: true,
    username: 'user1',
    watchTime: [
      { queryDays: 7, totalPlays: 3, totalTimeSeconds: 100 },
      { queryDays: 30, totalPlays: 12, totalTimeSeconds: 45_300 },
    ],
    topPlayers: [],
    recentHistory: [history('Alien', 1), history('Alien', 3), history('Heat', 2), history('Old', 60), history('Old', 61), history('Old', 62)],
    fetchedAt: NOW.toISOString(),
    ...overrides,
  });
  const statsProvider = (getStatsForUser: StatsProvider['getStatsForUser']): StatsProvider => ({
    getStatsForUser,
    getHistoryForUser: vi.fn(),
    recentWatchedTmdb: vi.fn(),
    clearCache: vi.fn(),
  });

  it('reports plays, watch time and the most replayed title for the user mapped by Plex id', async () => {
    const getStatsForUser = vi.fn(async () => response());
    const provider = createTautulliStatProvider({
      stats: statsProvider(getStatsForUser),
      configured: true,
      now: () => NOW,
    });
    const u = user(7, 'plex-mapped');
    const stats = await provider.getStats(u);
    expect(getStatsForUser).toHaveBeenCalledWith(u);
    expect(stats.map((s) => [s.id, s.value])).toEqual([
      ['plays-30d', '12'],
      ['watch-time-30d', '12h 35m'],
      ['most-watched', 'Alien'],
    ]);
  });

  it('returns nothing when unconfigured or the user has no plays (no Tautulli mapping)', async () => {
    const off = createTautulliStatProvider({
      stats: statsProvider(async () => ({ configured: false, reason: 'no' })),
      configured: true,
    });
    expect(await off.getStats(user(1))).toEqual([]);
    const unmapped = createTautulliStatProvider({
      stats: statsProvider(async () =>
        response({ watchTime: [{ queryDays: 30, totalPlays: 0, totalTimeSeconds: 0 }], recentHistory: [] }),
      ),
      configured: true,
    });
    expect(await unmapped.getStats(user(1))).toEqual([]);
    expect(createTautulliStatProvider({ stats: statsProvider(vi.fn()), configured: false }).isConfigured()).toBe(false);
  });
});

describe('trackseerr stat provider', () => {
  const listen = (playedAt: string) => ({
    id: playedAt,
    artist: 'a',
    title: 't',
    album: null,
    playedAt,
    source: 's',
    lastfmStatus: '',
    listenbrainzStatus: '',
  });
  const trackseerr = (listListens: MusicRequestProvider['listListens']): MusicRequestProvider =>
    ({ isConfigured: true, listListens }) as unknown as MusicRequestProvider;

  it('counts this month across pages and stops once a page predates the month', async () => {
    const pages: TrackseerrListensResponse[] = [
      { configured: true, hasMore: true, items: [listen('2026-12-16T10:00:00Z'), listen('2026-12-02T10:00:00Z')] },
      { configured: true, hasMore: true, items: [listen('2026-12-01T00:00:00Z'), listen('2026-11-30T23:59:00Z')] },
      { configured: true, hasMore: true, items: [listen('2026-11-20T10:00:00Z')] },
      { configured: true, hasMore: false, items: [listen('2026-12-10T10:00:00Z')] },
    ];
    const listListens = vi.fn(async (_u: AuthUser, page: { limit: number; offset: number }) => {
      const res = pages[page.offset / 50];
      if (!res) throw new Error('unexpected page');
      return res;
    });
    const provider = createTrackseerrStatProvider({ trackseerr: trackseerr(listListens), now: () => NOW });
    const u = user(3);
    const stats = await provider.getStats(u);
    expect(stats).toEqual([
      { id: 'listens-month', label: 'Listens', value: '3', hint: 'This month', serviceSlug: 'trackseerr' },
    ]);
    expect(listListens).toHaveBeenCalledTimes(3);
    expect(listListens).toHaveBeenCalledWith(u, expect.any(Object));
  });

  it('bounds the upstream calls and marks a truncated count', async () => {
    const listListens = vi.fn(async () => ({
      configured: true,
      hasMore: true,
      items: [listen('2026-12-05T00:00:00Z')],
    }));
    const provider = createTrackseerrStatProvider({ trackseerr: trackseerr(listListens), now: () => NOW });
    const stats = await provider.getStats(user(1));
    expect(listListens).toHaveBeenCalledTimes(MAX_LISTEN_PAGES);
    expect(stats[0]?.value).toBe(`${MAX_LISTEN_PAGES}+`);
  });

  it('returns nothing when TrackSeerr has no listens', async () => {
    const provider = createTrackseerrStatProvider({
      trackseerr: trackseerr(async () => ({ configured: true, hasMore: false, items: [] })),
      now: () => NOW,
    });
    expect(await provider.getStats(user(1))).toEqual([]);
  });
});

describe('request stats provider', () => {
  const item = (id: string, createdAt: string, status: RecentRequestItem['status']): RecentRequestItem => ({
    id,
    sourceId: 'seerr',
    domain: 'media',
    mediaType: 'movie',
    externalId: id,
    title: id,
    subtitle: null,
    imageUrl: null,
    status,
    requestedBy: null,
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt,
    group: null,
    book: null,
  });
  const source = (id: string, listRecent: RequestSource['listRecent'], configured = true): RequestSource => ({
    id,
    label: id,
    domain: id,
    mediaTypes: [],
    nativeInbox: false,
    isConfigured: () => configured,
    listRecent,
  });

  it('counts only the viewer own requests across every registered source, even a fake third one', async () => {
    const seen: Array<{ viewer: number; allUsers: boolean }> = [];
    const registry = createRequestSourceRegistry();
    registry.register(
      source('seerr', async (ctx) => {
        seen.push({ viewer: ctx.viewer.id, allUsers: ctx.allUsers });
        return [item('a', '2026-12-03T00:00:00Z', 'available'), item('b', '2026-11-03T00:00:00Z', 'available')];
      }),
    );
    registry.register(
      source('fakearr', async () => [item('c', '2026-12-10T00:00:00Z', 'pending')]),
    );
    registry.register(
      source('broken', async () => {
        throw new Error('down');
      }),
    );
    registry.register(source('off', async () => [item('z', '2026-12-10T00:00:00Z', 'available')], false));
    const provider = createRequestStatsProvider({ sources: registry, logger, now: () => NOW });
    const admin: AuthUser = { ...user(9), role: 'admin' };
    const stats = await provider.getStats(admin);
    expect(stats.map((s) => [s.id, s.value])).toEqual([
      ['requests-month', '2'],
      ['requests-fulfilled', '2'],
    ]);
    expect(seen).toEqual([{ viewer: 9, allUsers: false }]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ source: 'broken' }), expect.any(String));
  });

  it('returns nothing when the user has no requests', async () => {
    const registry = createRequestSourceRegistry();
    registry.register(source('seerr', async () => []));
    expect(await createRequestStatsProvider({ sources: registry, now: () => NOW }).getStats(user(1))).toEqual([]);
  });
});

describe('GET /api/stats/footer', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function setup(timeoutMs?: number) {
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    });
    const db = openDatabase(':memory:');
    const cookies = ['alice', 'bob'].map((name) => {
      const u = upsertUser(db, {
        plexUserId: `plex-${name}`,
        username: name,
        email: `${name}@example.com`,
        thumb: null,
        role: 'user',
      });
      return `${SESSION_COOKIE_NAME}=${createSession(db, { userId: u.id, sessionSecret: config.sessionSecret, ttlDays: 7 }).rawToken}`;
    });
    // Fake second integration registered through its descriptor, next to the real request counter.
    const fake: IntegrationDescriptor = {
      slug: 'fakefin',
      name: 'Fakefin',
      description: 'Fake',
      categories: ['media'],
      icon: 'film',
      envKeys: [],
      capabilities: [],
      register: {
        userStats: (registry) =>
          registry.register(
            fakeProvider('fakefin', async (u) => [{ id: 'who', label: 'Who', value: u.username, serviceSlug: 'x' }]),
          ),
      },
      create: () => ({}),
    };
    const slow = fakeProvider('slow', () => new Promise<UserStat[]>(() => undefined));
    const requestSources = createRequestSourceRegistry();
    const userStatProviders = createDefaultUserStatProviderRegistry(
      createTestShared({ core: { requestSources, logger } }),
      [fake],
    );
    userStatProviders.register(slow);
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      integrations: createDefaultIntegrationRegistry(),
      userStatProviders,
      ...(timeoutMs !== undefined ? { userStatsTimeoutMs: timeoutMs } : {}),
    });
    return { app, alice: cookies[0] ?? '', bob: cookies[1] ?? '' };
  }

  it('requires authentication', async () => {
    const { app: a } = await setup(50);
    const res = await a.inject({ method: 'GET', url: '/api/stats/footer' });
    expect(res.statusCode).toBe(401);
  });

  it('serves each user only their own stats, drops the slow provider, and ignores query params', async () => {
    const { app: a, alice, bob } = await setup(50);
    const ra = await a.inject({ method: 'GET', url: '/api/stats/footer?userId=2', headers: { cookie: alice } });
    const rb = await a.inject({ method: 'GET', url: '/api/stats/footer', headers: { cookie: bob } });
    expect(ra.statusCode).toBe(200);
    const pa = UserStatsFooterResponseSchema.parse(ra.json());
    const pb = UserStatsFooterResponseSchema.parse(rb.json());
    expect(pa.stats).toEqual([
      { id: 'fakefin:who', label: 'Who', value: 'alice', serviceSlug: 'fakefin' },
    ]);
    expect(pb.stats[0]?.value).toBe('bob');
    expect(ra.headers['cache-control']).toContain('no-store');
  });
});
