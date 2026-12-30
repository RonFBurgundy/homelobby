import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  RecommendationsResponseSchema,
  type AuthUser,
  type SeerrMediaItem,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTautulliClient, parseTmdbGuid } from '../providers/index.js';
import type { MediaRequestProvider, StatsProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createCandidateSourceRegistry,
  createRecommendationsService,
  createSeerrCandidateSource,
  createTasteSourceRegistry,
  createTautulliTasteSource,
  type CandidateSource,
  type RecommendationCandidate,
  type TasteSource,
  type WatchedTitle,
} from '../services/recommendations/index.js';

const warn = vi.fn();
const logger = { warn };

function user(id: number, plexUserId: string | null = `plex-${id}`): AuthUser {
  return {
    id,
    plexUserId,
    authProvider: 'plex',
    subject: null,
    username: `user${id}`,
    email: null,
    thumb: null,
    role: 'user',
  };
}

function watched(tmdbId: number, title: string, daysAgo: number, mediaType: 'movie' | 'tv' = 'movie'): WatchedTitle {
  return {
    tmdbId,
    mediaType,
    title,
    watchedAt: new Date(Date.UTC(2026, 11, 20) - daysAgo * 86_400_000).toISOString(),
  };
}

function media(id: number, title: string, status: SeerrMediaItem['status'] = 'unknown', mediaType: 'movie' | 'tv' = 'movie'): SeerrMediaItem {
  return { id, mediaType, title, overview: '', releaseDate: null, posterUrl: null, voteAverage: 7, status };
}

function cand(id: number, popularity: number, status: SeerrMediaItem['status'] = 'unknown', title = `Title ${id}`): RecommendationCandidate {
  return { item: media(id, title, status), popularity };
}

function taste(titles: WatchedTitle[], id = 'fake-taste'): TasteSource & { calls: number } {
  const source = {
    id,
    calls: 0,
    isConfigured: () => true,
    async recentTitles(): Promise<WatchedTitle[]> {
      source.calls += 1;
      return titles;
    },
  };
  return source;
}

function candidates(
  bySeed: Record<number, RecommendationCandidate[]>,
  id = 'fake-candidates',
): CandidateSource & { calls: number[] } {
  const source = {
    id,
    calls: [] as number[],
    isConfigured: () => true,
    async candidatesFor(_user: AuthUser, seed: WatchedTitle): Promise<RecommendationCandidate[]> {
      source.calls.push(seed.tmdbId);
      return bySeed[seed.tmdbId] ?? [];
    },
  };
  return source;
}

function service(tasteSources: TasteSource[], candidateSources: CandidateSource[], extra: { ttlMs?: number; now?: () => number; concurrency?: number } = {}) {
  return createRecommendationsService({
    tasteSources: createTasteSourceRegistry(tasteSources),
    candidateSources: createCandidateSourceRegistry(candidateSources),
    logger,
    ...extra,
  });
}

afterEach(() => {
  warn.mockClear();
});

describe('TMDb guid parsing', () => {
  it('reads old-agent and new-style TMDb guids and ignores everything else', () => {
    expect(parseTmdbGuid('com.plexapp.agents.themoviedb://12180?lang=en')).toBe(12180);
    expect(parseTmdbGuid('tmdb://603')).toBe(603);
    expect(parseTmdbGuid('plex://movie/5d776b59ad5437001f79c6f8')).toBeNull();
    expect(parseTmdbGuid('com.plexapp.agents.thetvdb://81189/1/1')).toBeNull();
    expect(parseTmdbGuid(null)).toBeNull();
    expect(parseTmdbGuid('')).toBeNull();
  });
});

describe('Tautulli recentWatchedTmdb', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    TAUTULLI_URL: 'http://192.168.1.20:8181',
    TAUTULLI_API_KEY: 'recs-secret-key',
  });
  const rows = [
    { title: 'Pilot', grandparent_title: 'Breaking Bad', media_type: 'episode', date: 1710000500, guid: 'plex://episode/aaa', grandparent_guid: 'com.plexapp.agents.themoviedb://1396?lang=en' },
    { title: 'Cat', grandparent_title: 'Breaking Bad', media_type: 'episode', date: 1710000400, guid: 'plex://episode/bbb', grandparent_guid: 'tmdb://1396' },
    { title: 'Alien', media_type: 'movie', date: 1710000300, guid: 'tmdb://348' },
    { title: 'Mystery', media_type: 'movie', date: 1710000200, guid: 'plex://movie/ccc' },
    { title: 'Some Song', media_type: 'track', date: 1710000100, guid: 'tmdb://9' },
    { title: 'Heat', media_type: 'movie', date: 1710000000, guid: 'com.plexapp.agents.themoviedb://949' },
  ];

  function client() {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ response: { result: 'success', data: { data: rows } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    return { fetchImpl, client: createTautulliClient({ config, fetchImpl }) };
  }

  it('collapses episodes to their show, dedupes, and skips titles without a TMDb id', async () => {
    const { client: c, fetchImpl } = client();
    const titles = await c.recentWatchedTmdb(user(1), 10);
    expect(titles.map((t) => [t.mediaType, t.tmdbId, t.title])).toEqual([
      ['tv', 1396, 'Breaking Bad'],
      ['movie', 348, 'Alien'],
      ['movie', 949, 'Heat'],
    ]);
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.searchParams.get('cmd')).toBe('get_history');
    expect(url.searchParams.get('user_id')).toBe('plex-1');
  });

  it('honours the limit', async () => {
    const { client: c } = client();
    expect(await c.recentWatchedTmdb(user(1), 2)).toHaveLength(2);
  });

  it('makes no request for a user without a Plex id', async () => {
    const { client: c, fetchImpl } = client();
    expect(await c.recentWatchedTmdb(user(2, null), 10)).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Tautulli recentWatchedTmdb with new-agent guids', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    TAUTULLI_URL: 'http://192.168.1.20:8181',
    TAUTULLI_API_KEY: 'recs-secret-key',
  });
  const history = [
    { title: 'Alien', media_type: 'movie', date: 1710000500, guid: 'plex://movie/aaa', rating_key: 101 },
    { title: 'Pilot', grandparent_title: 'Severance', media_type: 'episode', date: 1710000400, guid: 'plex://episode/bbb', grandparent_guid: 'plex://show/ccc', rating_key: 201, grandparent_rating_key: 200 },
    { title: 'Ep 2', grandparent_title: 'Severance', media_type: 'episode', date: 1710000300, guid: 'plex://episode/ddd', grandparent_guid: 'plex://show/ccc', rating_key: 202, grandparent_rating_key: 200 },
    { title: 'Broken', media_type: 'movie', date: 1710000200, guid: 'plex://movie/eee', rating_key: 103 },
  ];
  const guidsByKey: Record<string, string[]> = {
    '101': ['imdb://tt0078748', 'tmdb://348', 'tvdb://1'],
    '200': ['imdb://tt11280740', 'tmdb://95396'],
  };

  function setup() {
    const metadataCalls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const cmd = url.searchParams.get('cmd');
      const json = (data: unknown, result = 'success') =>
        new Response(JSON.stringify({ response: { result, data } }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (cmd === 'get_history') return json({ data: history });
      const key = url.searchParams.get('rating_key') ?? '';
      metadataCalls.push(key);
      if (key === '103') throw new Error(`connect ECONNREFUSED apikey=${url.searchParams.get('apikey')}`);
      return json({ guids: guidsByKey[key] ?? [] });
    });
    const logs: Array<Record<string, unknown>> = [];
    const client = createTautulliClient({ config, fetchImpl, logger: { warn: (obj) => void logs.push(obj) } });
    return { client, fetchImpl, metadataCalls, logs };
  }

  it('resolves plex:// movies and TV episodes (via the show) through get_metadata', async () => {
    const { client, metadataCalls } = setup();
    const titles = await client.recentWatchedTmdb(user(1), 10);
    expect(titles.map((t) => [t.mediaType, t.tmdbId, t.title])).toEqual([
      ['movie', 348, 'Alien'],
      ['tv', 95396, 'Severance'],
    ]);
    // The show is looked up once even though two episodes were watched.
    expect(metadataCalls.sort()).toEqual(['101', '103', '200']);
  });

  it('serves repeat loads from the rating-key cache without refetching metadata', async () => {
    const { client, metadataCalls } = setup();
    await client.recentWatchedTmdb(user(1), 10);
    const before = metadataCalls.length;
    const again = await client.recentWatchedTmdb(user(1), 10);
    expect(again.map((t) => t.tmdbId)).toEqual([348, 95396]);
    // Only the failed lookup (never cached) is retried.
    expect(metadataCalls.slice(before)).toEqual(['103']);
  });

  it('skips an item whose metadata lookup fails, with a redacted structured warning', async () => {
    const { client, logs } = setup();
    const titles = await client.recentWatchedTmdb(user(1), 10);
    expect(titles.map((t) => t.title)).not.toContain('Broken');
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ ratingKey: '103', title: 'Broken' });
    expect(JSON.stringify(logs)).not.toContain('recs-secret-key');
  });

  it('only looks up as many titles as needed to reach the limit', async () => {
    const { client, metadataCalls } = setup();
    const titles = await client.recentWatchedTmdb(user(1), 1);
    expect(titles).toHaveLength(1);
    expect(metadataCalls).not.toContain('103');
  });

  it('caches a 400 metadata miss so the next load does not refetch it', async () => {
    const metadataCalls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const cmd = url.searchParams.get('cmd');
      const json = (data: unknown) =>
        new Response(JSON.stringify({ response: { result: 'success', data } }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (cmd === 'get_history') {
        return json({
          data: [
            { title: 'Alien', media_type: 'movie', date: 1710000500, guid: 'plex://movie/aaa', rating_key: 101 },
            { title: 'Removed', media_type: 'movie', date: 1710000200, guid: 'plex://movie/zzz', rating_key: 999 },
          ],
        });
      }
      const key = url.searchParams.get('rating_key') ?? '';
      metadataCalls.push(key);
      if (key === '999') {
        return new Response('Unable to retrieve metadata for rating_key 999', { status: 400 });
      }
      return json({ guids: guidsByKey[key] ?? [] });
    });
    const logs: Array<Record<string, unknown>> = [];
    const client = createTautulliClient({ config, fetchImpl, logger: { warn: (obj) => void logs.push(obj) } });

    const first = await client.recentWatchedTmdb(user(1), 10);
    const second = await client.recentWatchedTmdb(user(1), 10);

    expect(first.map((t) => t.tmdbId)).toEqual([348]);
    expect(second.map((t) => t.tmdbId)).toEqual([348]);
    expect(metadataCalls.filter((k) => k === '999')).toHaveLength(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ ratingKey: '999', title: 'Removed' });
    expect(typeof logs[0]?.cachedForMs).toBe('number');
  });

  it('retries a metadata lookup after a 500', async () => {
    const metadataCalls: string[] = [];
    let failFirst = true;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const cmd = url.searchParams.get('cmd');
      const json = (data: unknown) =>
        new Response(JSON.stringify({ response: { result: 'success', data } }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (cmd === 'get_history') {
        return json({
          data: [
            { title: 'Alien', media_type: 'movie', date: 1710000500, guid: 'plex://movie/aaa', rating_key: 101 },
          ],
        });
      }
      const key = url.searchParams.get('rating_key') ?? '';
      metadataCalls.push(key);
      if (key === '101' && failFirst) {
        failFirst = false;
        return new Response('Internal Server Error', { status: 500 });
      }
      return json({ guids: guidsByKey[key] ?? [] });
    });
    const logs: Array<Record<string, unknown>> = [];
    const client = createTautulliClient({ config, fetchImpl, logger: { warn: (obj) => void logs.push(obj) } });

    const first = await client.recentWatchedTmdb(user(1), 10);
    const second = await client.recentWatchedTmdb(user(1), 10);

    expect(first).toEqual([]);
    expect(second.map((t) => t.tmdbId)).toEqual([348]);
    expect(metadataCalls.filter((k) => k === '101')).toHaveLength(2);
  });
});

describe('recommendation pipeline', () => {
  it('ranks by how many seeds suggest a title, then popularity, and names the newest seed', async () => {
    const t = taste([watched(1, 'Alien', 1), watched(2, 'Heat', 2), watched(3, 'Dune', 3)]);
    const c = candidates({
      1: [cand(10, 5), cand(11, 90), cand(12, 1)],
      2: [cand(10, 5), cand(11, 90), cand(13, 50)],
      3: [cand(10, 5), cand(14, 99)],
    });
    const result = await service([t], [c]).getForUser(user(1));
    expect(result.configured).toBe(true);
    expect(result.seeds.map((s) => s.title)).toEqual(['Alien', 'Heat', 'Dune']);
    // 10 (3 seeds) > 11 (2 seeds, higher popularity than 10 irrelevant) > then single-seed by popularity.
    expect(result.items.map((i) => i.id)).toEqual([10, 11, 14, 13, 12]);
    expect(result.items[0]?.becauseOf).toEqual({ title: 'Alien' });
    expect(result.items.find((i) => i.id === 14)?.becauseOf).toEqual({ title: 'Dune' });
    expect(() => RecommendationsResponseSchema.parse(result)).not.toThrow();
  });

  it('drops watched titles, seeds, requested and available titles, and duplicate candidates', async () => {
    const t = taste([watched(1, 'Alien', 1), watched(2, 'Heat', 2)]);
    const c = candidates({
      1: [cand(2, 50), cand(1, 50), cand(20, 10, 'pending'), cand(21, 10, 'available'), cand(22, 10, 'processing'), cand(23, 10, 'partially_available'), cand(30, 10)],
      2: [cand(30, 10)],
    });
    const result = await service([t], [c]).getForUser(user(1));
    expect(result.items.map((i) => i.id)).toEqual([30]);
  });

  it('treats a TV show and a movie with the same TMDb id as different titles', async () => {
    const t = taste([watched(5, 'Show', 1, 'tv')]);
    const c = candidates({ 5: [{ item: media(5, 'Movie Five'), popularity: 1 }] });
    const result = await service([t], [c]).getForUser(user(1));
    expect(result.items.map((i) => `${i.mediaType}:${i.id}`)).toEqual(['movie:5']);
  });

  it('caps seeds at five and the row at twenty', async () => {
    const seeds = Array.from({ length: 8 }, (_, i) => watched(i + 1, `Seed ${i + 1}`, i + 1));
    const many = Array.from({ length: 30 }, (_, i) => cand(100 + i, i));
    const c = candidates(Object.fromEntries(seeds.map((s) => [s.tmdbId, many])));
    const result = await service([taste(seeds)], [c]).getForUser(user(1));
    expect(c.calls).toHaveLength(5);
    expect(result.seeds).toHaveLength(5);
    expect(result.items).toHaveLength(20);
  });

  it('runs at most three upstream calls at once', async () => {
    const seeds = Array.from({ length: 5 }, (_, i) => watched(i + 1, `Seed ${i + 1}`, i + 1));
    let active = 0;
    let peak = 0;
    const c: CandidateSource = {
      id: 'slow',
      isConfigured: () => true,
      async candidatesFor() {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return [];
      },
    };
    await service([taste(seeds)], [c]).getForUser(user(1));
    expect(peak).toBe(3);
  });

  it('serves the second request from the per-user cache without calling upstream', async () => {
    const t = taste([watched(1, 'Alien', 1)]);
    const c = candidates({ 1: [cand(10, 1)] });
    let clock = 1_000;
    const svc = service([t], [c], { now: () => clock });
    const first = await svc.getForUser(user(1));
    const second = await svc.getForUser(user(1));
    expect(second).toEqual(first);
    expect(t.calls).toBe(1);
    expect(c.calls).toHaveLength(1);
    // Another user is never answered from this user's entry.
    await svc.getForUser(user(2));
    expect(t.calls).toBe(2);
    clock += 16 * 60 * 1000;
    await svc.getForUser(user(1));
    expect(t.calls).toBe(3);
  });

  it('a user without a Plex id gets a configured, empty row and Tautulli is never called', async () => {
    const statsFake: StatsProvider = {
      recentWatchedTmdb: vi.fn(async () => [{ tmdbId: 1, mediaType: 'movie' as const, title: 'X', watchedAt: new Date().toISOString() }]),
      getHistoryForUser: vi.fn(),
      getStatsForUser: vi.fn(),
      clearCache: vi.fn(),
    };
    const c = candidates({ 1: [cand(10, 1)] });
    const svc = service([createTautulliTasteSource({ stats: statsFake, configured: true })], [c]);
    const result = await svc.getForUser(user(9, null));
    expect(result).toEqual({ configured: true, items: [], seeds: [] });
    expect(statsFake.recentWatchedTmdb).not.toHaveBeenCalled();
    expect(c.calls).toEqual([]);
  });

  it('is not configured when either side has no configured source', async () => {
    const off: TasteSource = { id: 'off', isConfigured: () => false, recentTitles: vi.fn() };
    expect(await service([off], [candidates({})]).getForUser(user(1))).toEqual({ configured: false, items: [], seeds: [] });
    expect(await service([], [candidates({})]).getForUser(user(1))).toEqual({ configured: false, items: [], seeds: [] });
    expect(await service([taste([])], []).getForUser(user(1))).toEqual({ configured: false, items: [], seeds: [] });
  });

  it('degrades to what still works when a source fails, logging a warning', async () => {
    const bad: CandidateSource = {
      id: 'bad',
      isConfigured: () => true,
      candidatesFor: async () => {
        throw new Error('upstream down');
      },
    };
    const good = candidates({ 1: [cand(10, 1)] });
    const result = await service([taste([watched(1, 'Alien', 1)])], [bad, good]).getForUser(user(1));
    expect(result.items.map((i) => i.id)).toEqual([10]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ source: 'bad', err: 'upstream down' }), expect.any(String));

    const brokenTaste: TasteSource = {
      id: 'broken',
      isConfigured: () => true,
      recentTitles: async () => {
        throw new Error('tautulli down');
      },
    };
    const empty = await service([brokenTaste], [good]).getForUser(user(1));
    expect(empty).toEqual({ configured: true, items: [], seeds: [] });
  });

  it('merges a fake second candidate source and a fake second taste source end to end', async () => {
    const t1 = taste([watched(1, 'Alien', 1)], 'taste-a');
    const t2 = taste([watched(2, 'Heat', 2), watched(1, 'Alien', 5)], 'taste-b');
    const c1 = candidates({ 1: [cand(10, 1), cand(11, 1)], 2: [cand(12, 1)] }, 'cands-a');
    const c2 = candidates({ 1: [cand(10, 1), cand(40, 1)], 2: [cand(41, 1)] }, 'cands-b');
    const result = await service([t1, t2], [c1, c2]).getForUser(user(1));
    expect(result.seeds.map((s) => s.title)).toEqual(['Alien', 'Heat']);
    expect(result.items[0]?.id).toBe(10);
    expect(result.items.map((i) => i.id).sort((a, b) => a - b)).toEqual([10, 11, 12, 40, 41]);
  });

  it('wraps Seerr as one candidate source', async () => {
    const seerr = {
      isConfigured: true,
      listRecommendations: vi.fn(async () => [{ item: media(10, 'Ten'), popularity: 3 }]),
    } as unknown as MediaRequestProvider;
    const source = createSeerrCandidateSource({ seerr });
    expect(source.isConfigured()).toBe(true);
    const found = await source.candidatesFor(user(1), watched(7, 'Alien', 1, 'tv'));
    expect(seerr.listRecommendations).toHaveBeenCalledWith('tv', 7);
    expect(found[0]?.item.id).toBe(10);
  });
});

describe('Seerr listRecommendations', () => {
  it('maps the recommendations payload with popularity', async () => {
    const config = loadConfig({ NODE_ENV: 'test', SEERR_URL: 'http://192.168.1.10:5055', SEERR_API_KEY: 'k' });
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toContain('/api/v1/movie/348/recommendations');
      return new Response(
        JSON.stringify({
          results: [
            { id: 1, mediaType: 'movie', title: 'A', popularity: 12.5, mediaInfo: { status: 5 } },
            { id: 2, title: 'B' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const seerr = createSeerrClient({ config, fetchImpl });
    const recs = await seerr.listRecommendations('movie', 348);
    expect(recs.map((r) => [r.item.id, r.item.status, r.popularity])).toEqual([
      [1, 'available', 12.5],
      [2, 'unknown', 0],
    ]);
  });
});

describe('GET /api/discover/recommendations', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function setup(env: Record<string, string> = {}, disabled: string[] = []) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      ...env,
    });
    const db = openDatabase(':memory:');
    if (disabled.length > 0) {
      db.prepare("INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, 'now')").run(
        'features.disabled',
        JSON.stringify(disabled),
      );
    }
    const u = upsertUser(db, { plexUserId: 'plex-1', username: 'alice', email: null, thumb: null, role: 'user' });
    const s = createSession(db, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      tasteSources: createTasteSourceRegistry([taste([watched(1, 'Alien', 1)])]),
      candidateSources: createCandidateSourceRegistry([candidates({ 1: [cand(10, 1)] })]),
    });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}` };
  }

  it('returns 401 without a session', async () => {
    const { app: a } = await setup();
    expect((await a.inject({ method: 'GET', url: '/api/discover/recommendations' })).statusCode).toBe(401);
  });

  it('returns the signed-in user\'s recommendations', async () => {
    const { app: a, cookie } = await setup();
    const res = await a.inject({ method: 'GET', url: '/api/discover/recommendations', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = RecommendationsResponseSchema.parse(JSON.parse(res.body));
    expect(body.items.map((i) => i.id)).toEqual([10]);
    expect(body.seeds).toEqual([{ title: 'Alien' }]);
  });

  it('returns 403 feature_disabled while the movies and TV feature is switched off', async () => {
    const { app: a, cookie } = await setup({}, ['movies_tv']);
    const res = await a.inject({ method: 'GET', url: '/api/discover/recommendations', headers: { cookie } });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'feature_disabled' });
  });
});
