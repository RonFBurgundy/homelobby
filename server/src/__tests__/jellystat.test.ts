import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  UserStatsFooterResponseSchema,
  UserStatsResponseSchema,
  WatchHistoryResponseSchema,
  type AuthUser,
  type UserStatsResponse,
  type WatchHistoryResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, resolveIdentityUser } from '../db/index.js';
import { createTautulliClient } from '../providers/index.js';
import { createJellystatClient, jellyfinUserIdOf, type JellystatClient } from '../providers/jellystat.js';
import { createJellyfinClient, type JellyfinClient } from '../providers/jellyfin.js';
import type { IntegrationEnv } from '../services/integrationEnv.js';
import {
  createCandidateSourceRegistry,
  createJellystatTasteSource,
  createRecommendationsService,
  createTasteSourceRegistry,
  type CandidateSource,
  type RecommendationCandidate,
  type WatchedTitle,
} from '../services/recommendations/index.js';
import {
  createJellystatStatProvider,
  createPersonalStatsProvider,
  createPersonalStatsSourceRegistry,
  createUserStatProviderRegistry,
  createUserStatsService,
  type PersonalStatsSource,
} from '../services/stats/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const BASE = 'http://192.168.1.30:8080';
const KEY = 'jellystat-secret-api-key';
const SERVER_ID = 'a'.repeat(32);
const ME = '1111aaaa2222bbbb3333cccc4444dddd';
const OTHER = '9999eeee8888ffff7777000066665555';
const OTHER_NAME = 'someone-else';

function stubEnv(values: Record<string, string>): IntegrationEnv {
  return {
    get: (name) => values[name] ?? '',
    isSet: (name) => (values[name] ?? '').length > 0,
  };
}

function jellyfinUser(userId = ME, id = 7): AuthUser {
  return {
    id,
    plexUserId: null,
    authProvider: 'jellyfin',
    subject: `jellyfin:${SERVER_ID}:${userId}`,
    username: 'jelly',
    email: null,
    thumb: null,
    role: 'user',
  };
}

function plexUser(): AuthUser {
  return {
    id: 2,
    plexUserId: 'plex-2',
    authProvider: 'plex',
    subject: 'plex:2',
    username: 'plexy',
    email: null,
    thumb: null,
    role: 'user',
  };
}

interface Play {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly seriesName?: string;
  readonly seriesId?: string;
  readonly itemId: string;
  readonly itemType: 'Movie' | 'Episode';
  readonly daysAgo: number;
  readonly duration?: number;
  readonly runtimeSeconds?: number;
  readonly device?: string;
  readonly client?: string;
}

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);

function row(play: Play, pascal = false): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    id: play.id,
    userId: play.userId,
    userName: play.userId === ME ? 'jelly' : OTHER_NAME,
    name: play.name,
    seriesName: play.seriesName ?? null,
    seriesId: play.seriesId ?? null,
    itemId: play.itemId,
    itemType: play.itemType,
    device: play.device ?? 'Living room TV',
    client: play.client ?? 'Jellyfin Web',
    duration: play.duration ?? 3600,
    runtimeTicks: (play.runtimeSeconds ?? 3600) * 10_000_000,
    // Postgres timestamps arrive without a zone designator.
    dateCreated: new Date(NOW - play.daysAgo * 86_400_000).toISOString().replace('Z', ''),
    ipAddress: '10.0.0.5',
  };
  if (!pascal) return fields;
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.charAt(0).toUpperCase() + k.slice(1), v]));
}

const PLAYS: Play[] = [
  { id: 'p1', userId: ME, name: 'Alien', itemId: 'aa01', itemType: 'Movie', daysAgo: 1, duration: 7000, runtimeSeconds: 7200 },
  { id: 'p2', userId: OTHER, name: 'Secret Documentary', itemId: 'bb01', itemType: 'Movie', daysAgo: 1 },
  { id: 'p3', userId: ME, name: 'Pilot', seriesName: 'Lost', seriesId: 'cc01', itemId: 'cc11', itemType: 'Episode', daysAgo: 2, duration: 600 },
  { id: 'p4', userId: ME, name: 'Walkabout', seriesName: 'Lost', seriesId: 'cc01', itemId: 'cc12', itemType: 'Episode', daysAgo: 3, duration: 3000 },
  { id: 'p5', userId: OTHER, name: 'Hidden Show Ep', seriesName: 'Hidden', seriesId: 'dd01', itemId: 'dd11', itemType: 'Episode', daysAgo: 4 },
  { id: 'p6', userId: ME, name: 'Heat', itemId: 'aa02', itemType: 'Movie', daysAgo: 5, device: 'Phone', client: 'Jellyfin Android' },
];

interface FakeJellystat {
  readonly fetchImpl: typeof fetch;
  readonly calls: Array<{ readonly url: URL; readonly headers: Headers }>;
}

/**
 * A server-wide Jellystat that IGNORES the `filter` parameter, as a misbehaving or older server
 * might: every user's rows come back, so only the client's own filtering keeps them apart.
 */
function fakeJellystat(options: { readonly pascal?: boolean; readonly plays?: readonly Play[]; readonly status?: number; readonly ignoreFilter?: boolean } = {}): FakeJellystat {
  const plays = options.plays ?? PLAYS;
  const calls: FakeJellystat['calls'] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    calls.push({ url, headers: new Headers(init?.headers) });
    if (options.status && options.status !== 200) return new Response('nope', { status: options.status });
    const pascal = options.pascal === true;
    const key = (k: string): string => (pascal ? k.charAt(0).toUpperCase() + k.slice(1) : k);
    if (url.pathname === '/History/Activity') {
      const page = Number(url.searchParams.get('page') ?? '1');
      const pageSize = Number(url.searchParams.get('pageSize') ?? '25');
      const wanted = /^UserId=(.+)$/.exec(url.searchParams.get('filter') ?? '')?.[1];
      const ordered = [...plays]
        .filter((p) => options.ignoreFilter === true || wanted === undefined || p.userId === wanted)
        .sort((a, b) => a.daysAgo - b.daysAgo);
      const slice = ordered.slice((page - 1) * pageSize, page * pageSize);
      return Response.json({ [key('count')]: ordered.length, [key('data')]: slice.map((p) => row(p, pascal)) });
    }
    if (url.pathname === '/Stats/UserStats') {
      const days = Number(url.searchParams.get('days') ?? '30');
      const inWindow = (p: Play): boolean => days === 0 || p.daysAgo <= days;
      const wantedId = /^Id=(.+)$/.exec(url.searchParams.get('filter') ?? '')?.[1];
      const users = [ME, OTHER].filter((id) => options.ignoreFilter === true || wantedId === undefined || id === wantedId).map((id) => {
        const own = plays.filter((p) => p.userId === id && inWindow(p));
        return {
          [key('id')]: id,
          [key('username')]: id === ME ? 'jelly' : OTHER_NAME,
          [key('playCount')]: own.length,
          [key('playDuration')]: own.reduce((sum, p) => sum + (p.duration ?? 3600), 0),
        };
      });
      return Response.json({ [key('count')]: users.length, [key('data')]: users });
    }
    return new Response('not found', { status: 404 });
  });
  return { fetchImpl, calls };
}

function client(fake: FakeJellystat, values: Record<string, string> = { JELLYSTAT_URL: BASE, JELLYSTAT_API_KEY: KEY }): JellystatClient {
  return createJellystatClient({ env: stubEnv(values), fetchImpl: fake.fetchImpl, logger: { warn: vi.fn() }, now: () => NOW });
}

function configured(res: UserStatsResponse): Extract<UserStatsResponse, { configured: true }> {
  if (!res.configured) throw new Error(`expected configured stats, got: ${res.reason}`);
  return res;
}

function configuredHistory(res: WatchHistoryResponse): Extract<WatchHistoryResponse, { configured: true }> {
  if (!res.configured) throw new Error(`expected configured history, got: ${res.reason}`);
  return res;
}

describe('jellyfinUserIdOf', () => {
  it('reads and normalises the Jellyfin user id and rejects every other subject', () => {
    expect(jellyfinUserIdOf(jellyfinUser('1111AAAA-2222-BBBB-3333-CCCC4444DDDD'))).toBe(ME);
    expect(jellyfinUserIdOf(plexUser())).toBeNull();
    expect(jellyfinUserIdOf({ ...jellyfinUser(), subject: null })).toBeNull();
    expect(jellyfinUserIdOf({ ...jellyfinUser(), subject: `jellyfin:${SERVER_ID}:not-a-guid` })).toBeNull();
    expect(jellyfinUserIdOf({ ...jellyfinUser(), authProvider: 'oidc' })).toBeNull();
  });
});

describe('Jellystat client', () => {
  it('sends the key only in x-api-token and asks for the signed-in user', async () => {
    const fake = fakeJellystat();
    await client(fake).getStatsForUser(jellyfinUser());
    expect(fake.calls.length).toBeGreaterThan(0);
    for (const call of fake.calls) {
      expect(call.headers.get('x-api-token')).toBe(KEY);
      expect(call.url.toString()).not.toContain(KEY);
      expect(call.url.origin).toBe(BASE);
    }
    const activity = fake.calls.find((c) => c.url.pathname === '/History/Activity');
    expect(activity?.url.searchParams.get('filter')).toBe(`UserId=${ME}`);
    const stats = fake.calls.filter((c) => c.url.pathname === '/Stats/UserStats');
    expect(stats.map((c) => c.url.searchParams.get('days')).sort()).toEqual(['0', '1', '30', '7']);
    expect(stats.every((c) => c.url.searchParams.get('filter') === `Id=${ME}`)).toBe(true);
  });

  it('never returns another user\'s rows even when the server ignores the filter', async () => {
    const fake = fakeJellystat({ ignoreFilter: true });
    const jelly = client(fake);
    const stats = configured(await jelly.getStatsForUser(jellyfinUser()));
    const history = configuredHistory(await jelly.getHistoryForUser(jellyfinUser(), { start: 0, length: 50 }));
    const recent = await jelly.recentWatchedItems(jellyfinUser(), 20);

    const everything = JSON.stringify({ stats, history, recent });
    for (const leaked of ['Secret Documentary', 'Hidden', OTHER_NAME, OTHER, 'bb01', 'dd01', '10.0.0.5']) {
      expect(everything).not.toContain(leaked);
    }
    expect(history.items.map((i) => i.title)).toEqual(['Alien', 'Lost - Pilot', 'Lost - Walkabout', 'Heat']);
    // Totals are the signed-in user's: 4 plays in 30 days, not 6.
    expect(stats.watchTime.find((b) => b.queryDays === 30)?.totalPlays).toBe(4);
  });

  it('returns the same shape Tautulli does for the stats page', async () => {
    const stats = configured(await client(fakeJellystat()).getStatsForUser(jellyfinUser()));
    expect(UserStatsResponseSchema.parse(stats)).toEqual(stats);
    expect(stats.username).toBe('jelly');
    expect(stats.watchTime.map((b) => b.queryDays)).toEqual([1, 7, 30, 0]);
    expect(stats.watchTime.find((b) => b.queryDays === 7)).toEqual({ queryDays: 7, totalPlays: 4, totalTimeSeconds: 7000 + 600 + 3000 + 3600 });
    expect(stats.topPlayers[0]).toEqual({ playerName: 'Living room TV', platform: 'Jellyfin Web', totalPlays: 3 });
    expect(stats.recentHistory[0]).toMatchObject({
      title: 'Alien',
      mediaType: 'movie',
      durationSeconds: 7000,
      watchedStatus: 1,
      player: 'Living room TV',
    });
    expect(stats.recentHistory[1]).toMatchObject({ title: 'Pilot', fullTitle: 'Lost - Pilot', mediaType: 'episode', watchedStatus: 0 });
    // A database timestamp without a zone is read as UTC.
    expect(stats.recentHistory[0]?.playedAt).toBe(new Date(NOW - 86_400_000).toISOString());
  });

  it('pages history by number and reports whether more remains', async () => {
    const fake = fakeJellystat();
    const jelly = client(fake);
    const first = configuredHistory(await jelly.getHistoryForUser(jellyfinUser(), { start: 0, length: 2 }));
    expect(first.items.map((i) => i.title)).toEqual(['Alien', 'Lost - Pilot']);
    expect(first.hasMore).toBe(true);
    const third = configuredHistory(await jelly.getHistoryForUser(jellyfinUser(), { start: 4, length: 2 }));
    expect(WatchHistoryResponseSchema.parse(third)).toEqual(third);
    const pages = fake.calls.filter((c) => c.url.pathname === '/History/Activity').map((c) => [c.url.searchParams.get('page'), c.url.searchParams.get('pageSize')]);
    expect(pages).toEqual([['1', '2'], ['3', '2']]);
    expect(third.items.length).toBeLessThanOrEqual(2);
  });

  it('copes with PascalCase keys from the server', async () => {
    const stats = configured(await client(fakeJellystat({ pascal: true })).getStatsForUser(jellyfinUser()));
    expect(stats.watchTime.find((b) => b.queryDays === 30)?.totalPlays).toBe(4);
    expect(stats.recentHistory.length).toBe(4);
  });

  it('caches per user and lets refresh bypass the cache', async () => {
    const fake = fakeJellystat();
    const jelly = client(fake);
    await jelly.getStatsForUser(jellyfinUser());
    const afterFirst = fake.calls.length;
    await jelly.getStatsForUser(jellyfinUser());
    expect(fake.calls.length).toBe(afterFirst);
    await jelly.getStatsForUser(jellyfinUser(), { bypassCache: true });
    expect(fake.calls.length).toBeGreaterThan(afterFirst);
  });

  it('answers not-linked without a request for a user who is not a Jellyfin account', async () => {
    const fake = fakeJellystat();
    const jelly = client(fake);
    expect(await jelly.getStatsForUser(plexUser())).toEqual({ configured: false, reason: 'Jellystat stats need a Jellyfin account' });
    expect(await jelly.getHistoryForUser(plexUser(), { start: 0, length: 5 })).toMatchObject({ configured: false });
    expect(await jelly.recentWatchedItems(plexUser(), 5)).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });

  it('is unconfigured, and makes no request, without both the URL and the key', async () => {
    for (const values of [{}, { JELLYSTAT_URL: BASE }, { JELLYSTAT_API_KEY: KEY }] as Array<Record<string, string>>) {
      const fake = fakeJellystat();
      const jelly = client(fake, values);
      expect(jelly.isConfigured()).toBe(false);
      expect(await jelly.getStatsForUser(jellyfinUser())).toMatchObject({ configured: false });
      expect(fake.calls).toHaveLength(0);
    }
  });

  it('rejects a URL that fails the SSRF check', async () => {
    const fake = fakeJellystat();
    const jelly = client(fake, { JELLYSTAT_URL: 'http://169.254.169.254', JELLYSTAT_API_KEY: KEY });
    await expect(jelly.getStatsForUser(jellyfinUser())).rejects.toThrow(/Invalid JELLYSTAT_URL/);
    expect(fake.calls).toHaveLength(0);
  });

  it('fails with a message that never contains the key', async () => {
    const jelly = client(fakeJellystat({ status: 401 }));
    const err = await jelly.getStatsForUser(jellyfinUser()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('401');
    expect((err as Error).message).not.toContain(KEY);
    const network = createJellystatClient({
      env: stubEnv({ JELLYSTAT_URL: BASE, JELLYSTAT_API_KEY: KEY }),
      fetchImpl: vi.fn<typeof fetch>(async () => {
        throw new Error(`connect failed with ${KEY}`);
      }),
    });
    const networkErr = await network.getStatsForUser(jellyfinUser()).catch((e: unknown) => e);
    expect((networkErr as Error).message).not.toContain(KEY);
  });

  it('collapses episodes into their show and keeps movies for the taste lookup', async () => {
    const items = await client(fakeJellystat()).recentWatchedItems(jellyfinUser(), 10);
    expect(items.map((i) => [i.mediaType, i.itemId, i.title])).toEqual([
      ['movie', 'aa01', 'Alien'],
      ['tv', 'cc01', 'Lost'],
      ['movie', 'aa02', 'Heat'],
    ]);
  });
});

describe('Jellystat taste source feeding recommendations', () => {
  function candidateSource(): CandidateSource & { readonly seeds: number[] } {
    const seeds: number[] = [];
    return {
      id: 'fake-candidates',
      seeds,
      isConfigured: () => true,
      async candidatesFor(_user, seed): Promise<RecommendationCandidate[]> {
        seeds.push(seed.tmdbId);
        return [
          {
            item: { id: 1000 + seed.tmdbId, mediaType: 'movie', title: `Like ${seed.title}`, overview: '', releaseDate: null, posterUrl: null, voteAverage: 7, status: 'unknown' },
            popularity: 5,
          },
        ];
      },
    };
  }

  function jellyfinWith(providerIds: Record<string, Record<string, string>>, lookups: string[][] = []): Pick<JellyfinClient, 'isConfigured' | 'hasApiKey' | 'listItemsByIds'> {
    return {
      isConfigured: () => true,
      hasApiKey: () => true,
      async listItemsByIds(ids) {
        lookups.push([...ids]);
        return ids.flatMap((id) => {
          const ids2 = providerIds[id];
          return ids2 ? [{ id, name: id, type: 'Movie', year: null, albumArtist: null, providerIds: ids2 }] : [];
        });
      },
    };
  }

  it('turns a Jellyfin user\'s plays into TMDb titles and "Because you watched" rows', async () => {
    const lookups: string[][] = [];
    const taste = createJellystatTasteSource({
      jellystat: client(fakeJellystat()),
      jellyfin: jellyfinWith({ aa01: { tmdb: '348' }, cc01: { tmdb: '4607' }, aa02: { imdb: 'tt1' } }, lookups),
    });
    const titles: WatchedTitle[] = await taste.recentTitles(jellyfinUser(), 10);
    expect(titles.map((t) => [t.mediaType, t.tmdbId, t.title])).toEqual([
      ['movie', 348, 'Alien'],
      ['tv', 4607, 'Lost'],
    ]);
    // Only the signed-in user's items were ever looked up in Jellyfin.
    expect(lookups.flat().sort()).toEqual(['aa01', 'aa02', 'cc01']);

    const candidates = candidateSource();
    const recommendations = createRecommendationsService({
      tasteSources: createTasteSourceRegistry([taste]),
      candidateSources: createCandidateSourceRegistry([candidates]),
      logger: { warn: vi.fn() },
    });
    const result = await recommendations.getForUser(jellyfinUser());
    expect(candidates.seeds.sort()).toEqual([348, 4607]);
    expect(result.configured).toBe(true);
    expect(result.seeds.map((s) => s.title).sort()).toEqual(['Alien', 'Lost']);
    expect(result.items.map((i) => i.becauseOf?.title).sort()).toEqual(['Alien', 'Lost']);
  });

  it('yields nothing for a Plex user and is unconfigured without a Jellyfin API key', async () => {
    const fake = fakeJellystat();
    const taste = createJellystatTasteSource({ jellystat: client(fake), jellyfin: jellyfinWith({}) });
    expect(await taste.recentTitles(plexUser(), 5)).toEqual([]);
    expect(fake.calls).toHaveLength(0);

    const keyless = createJellystatTasteSource({
      jellystat: client(fake),
      jellyfin: { ...jellyfinWith({}), hasApiKey: () => false },
    });
    expect(keyless.isConfigured()).toBe(false);
  });
});

describe('Jellyfin item lookup by id', () => {
  it('asks for provider ids with the API key and keeps only valid ids', async () => {
    const seen: URL[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      seen.push(new URL(typeof input === 'string' ? input : input.toString()));
      expect(new Headers(init?.headers).get('authorization')).toContain('Token="jf-key"');
      return Response.json({
        Items: [{ Id: 'AA01'.padEnd(32, '0'), Name: 'Alien', Type: 'Movie', ProviderIds: { Tmdb: '348', Imdb: ' ' } }, { nope: true }],
        TotalRecordCount: 2,
      });
    });
    const jf = createJellyfinClient({
      env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.40:8096', JELLYFIN_API_KEY: 'jf-key' }),
      version: '1',
      fetchImpl,
    });
    const items = await jf.listItemsByIds(['aa01'.padEnd(32, '0'), 'not an id', 'aa01'.padEnd(32, '0')]);
    expect(items).toHaveLength(1);
    expect(items[0]?.providerIds).toEqual({ tmdb: '348' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.searchParams.get('ids')).toBe('aa01'.padEnd(32, '0'));
    expect(seen[0]?.searchParams.get('fields')).toBe('ProviderIds');
    expect(await jf.listItemsByIds(['bad'])).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const keyless = createJellyfinClient({ env: stubEnv({ JELLYFIN_URL: 'http://192.168.1.40:8096' }), version: '1', fetchImpl });
    await expect(keyless.listItemsByIds(['aa01'.padEnd(32, '0')])).rejects.toThrow(/JELLYFIN_API_KEY/);
  });
});

describe('personal stats sources', () => {
  function fakeSource(id: string, handled: (u: AuthUser) => boolean, configuredFlag = true): PersonalStatsSource & { readonly seen: number[] } {
    const seen: number[] = [];
    return {
      id,
      seen,
      serviceSlug: id,
      featureIds: ['stats'],
      isConfigured: () => configuredFlag,
      handles: handled,
      provider: {
        async getStatsForUser(user): Promise<UserStatsResponse> {
          seen.push(user.id);
          return { configured: true, username: id, watchTime: [], topPlayers: [], recentHistory: [], fetchedAt: new Date(NOW).toISOString() };
        },
        async getHistoryForUser(user): Promise<WatchHistoryResponse> {
          seen.push(user.id);
          return { configured: true, items: [], hasMore: false };
        },
        clearCache: vi.fn(),
      },
    };
  }

  it('sends each user to the first configured source that handles them, else to the default', async () => {
    const jelly = fakeSource('fake-jelly', (u) => u.authProvider === 'jellyfin');
    const emby = fakeSource('fake-emby', (u) => u.authProvider === 'emby');
    const idle = fakeSource('fake-idle', () => true, false);
    const plex = fakeSource('fake-plex', (u) => u.plexUserId !== null);
    const provider = createPersonalStatsProvider(createPersonalStatsSourceRegistry([jelly, emby, idle, plex]));

    expect(configured(await provider.getStatsForUser(jellyfinUser())).username).toBe('fake-jelly');
    expect(configured(await provider.getStatsForUser({ ...jellyfinUser(), authProvider: 'emby' })).username).toBe('fake-emby');
    expect(configured(await provider.getStatsForUser(plexUser())).username).toBe('fake-plex');
    await provider.getHistoryForUser(jellyfinUser(), { start: 0, length: 5 });
    expect(jelly.seen).toEqual([7, 7]);
    expect(idle.seen).toEqual([]);
    // Nobody handles an OIDC user: the last source (the default) answers with its own reason.
    expect(configured(await provider.getStatsForUser({ ...plexUser(), plexUserId: null, authProvider: 'oidc' })).username).toBe('fake-plex');
    provider.clearCache();
    expect(plex.provider.clearCache).toHaveBeenCalled();
  });

  it('rejects duplicate and malformed source ids', () => {
    const registry = createPersonalStatsSourceRegistry([fakeSource('one', () => true)]);
    expect(() => registry.register(fakeSource('one', () => true))).toThrow(/already registered/);
    expect(() => registry.register(fakeSource('Bad Id', () => true))).toThrow(/Invalid/);
  });

  it('feeds the footer from a Jellystat-backed provider next to a fake second one, per user', async () => {
    const jelly = client(fakeJellystat());
    const registry = createUserStatProviderRegistry([
      createJellystatStatProvider({ stats: jelly, configured: true, now: () => new Date(NOW) }),
      {
        id: 'fake-stats',
        serviceSlug: 'fake-stats',
        isConfigured: () => true,
        getStats: async () => [{ id: 'x', label: 'Fake', value: '1', serviceSlug: 'fake-stats' }],
      },
    ]);
    const service = createUserStatsService({ registry, logger: { warn: vi.fn() } });

    const mine = await service.getStatsForUser(jellyfinUser());
    expect(mine.map((s) => s.id)).toEqual(['jellystat:plays-30d', 'jellystat:watch-time-30d', 'fake-stats:x']);
    expect(mine.find((s) => s.id === 'jellystat:plays-30d')?.value).toBe('4');
    const plex = await service.getStatsForUser(plexUser());
    expect(plex.map((s) => s.id)).toEqual(['fake-stats:x']);
  });
});

describe('Jellystat through the app', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (app) await app.close();
    if (db) db.close();
    app = undefined;
    db = undefined;
  });

  async function setup(env: Record<string, string>) {
    const fake = fakeJellystat();
    vi.stubGlobal('fetch', fake.fetchImpl);
    const config = loadConfig({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      COOKIE_SECURE: 'false',
      TAUTULLI_URL: 'http://192.168.1.11:8181',
      TAUTULLI_API_KEY: 'tautulli-key',
      ...env,
    });
    db = openDatabase(':memory:');
    const tautulliFetch = vi.fn<typeof fetch>(async () => Response.json({ response: { result: 'success', data: [] } }));
    const identity = resolveIdentityUser(
      db,
      { provider: 'jellyfin', externalId: `${SERVER_ID}:${ME}`, username: 'jelly', email: null, emailVerified: false, thumb: null, role: 'user' },
      { matchByVerifiedEmail: false, autoRegister: true },
    );
    if (identity.status !== 'ok') throw new Error('fixture user was not created');
    const session = createSession(db, { userId: identity.userId, sessionSecret: config.sessionSecret, ttlDays: 7 });
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      tautulli: createTautulliClient({ config, fetchImpl: tautulliFetch }),
    });
    return { app, fake, tautulliFetch, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('serves a Jellyfin user from Jellystat, never from Tautulli, with only their own rows', async () => {
    const h = await setup({ JELLYSTAT_URL: BASE, JELLYSTAT_API_KEY: KEY });
    const stats = await h.app.inject({ method: 'GET', url: '/api/stats/me', headers: { cookie: h.cookie } });
    expect(stats.statusCode).toBe(200);
    const parsed = configured(UserStatsResponseSchema.parse(stats.json()));
    expect(parsed.watchTime.find((b) => b.queryDays === 30)?.totalPlays).toBe(4);

    const history = await h.app.inject({ method: 'GET', url: '/api/stats/me/history?start=0&length=25', headers: { cookie: h.cookie } });
    expect(configuredHistory(WatchHistoryResponseSchema.parse(history.json())).items).toHaveLength(4);

    const footer = await h.app.inject({ method: 'GET', url: '/api/stats/footer', headers: { cookie: h.cookie } });
    const footerStats = UserStatsFooterResponseSchema.parse(footer.json()).stats;
    expect(footerStats.some((s) => s.id === 'jellystat:plays-30d')).toBe(true);

    expect(JSON.stringify([stats.json(), history.json(), footer.json()])).not.toContain('Secret Documentary');
    expect(h.tautulliFetch).not.toHaveBeenCalled();
    expect(h.fake.calls.every((c) => c.headers.get('x-api-token') === KEY)).toBe(true);
  });

  it('reports the default source\'s reason when Jellystat is not configured', async () => {
    const h = await setup({});
    const stats = await h.app.inject({ method: 'GET', url: '/api/stats/me', headers: { cookie: h.cookie } });
    expect(stats.statusCode).toBe(200);
    expect(UserStatsResponseSchema.parse(stats.json()).configured).toBe(false);
    expect(h.fake.calls).toHaveLength(0);
    expect(h.tautulliFetch).not.toHaveBeenCalled();
  });
});
