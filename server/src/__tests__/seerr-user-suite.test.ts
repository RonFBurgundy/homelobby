import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  type AuthUser,
  SeerrDiscoverResponseSchema,
  SeerrGenresResponseSchema,
  SeerrIssuesListResponseSchema,
  SeerrMediaDetailSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('Seerr user suite: enriched detail, genres, and user-scoped issues', () => {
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

  async function setupApp(opts: {
    readonly seerrFetch?: typeof fetch;
  }): Promise<{
    app: FastifyInstance;
    userCookie: string;
    userCsrf: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    db = openDatabase(':memory:');
    const regularUser = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });

    const userSession = createSession(
      db,
      { userId: regularUser.id, ttlDays: 7 },
      config.sessionSecret,
    );

    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: opts.seerrFetch }),
      logger: false,
    });

    return {
      app,
      userCookie: `${SESSION_COOKIE_NAME}=${userSession.rawToken}`,
      userCsrf: userSession.csrfToken,
    };
  }

  it('enriches media detail with mediaDbId, cast (max 10), trailerUrl, and recommendations (max 12)', async () => {
    const castEntries = Array.from({ length: 14 }, (_, idx) => ({
      id: idx + 1,
      name: `Actor ${idx + 1}`,
      character: `Role ${idx + 1}`,
      profilePath: idx % 2 === 0 ? `/actor${idx + 1}.jpg` : null,
    }));

    const recommendationEntries = Array.from({ length: 15 }, (_, idx) => ({
      id: 900 + idx,
      title: `Rec Movie ${idx + 1}`,
      overview: `Overview ${idx + 1}`,
      releaseDate: '2024-01-01',
      posterPath: `/rec${idx + 1}.jpg`,
      voteAverage: 7.5,
      mediaInfo: { status: 5 },
    }));

    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/movie/603/recommendations')) {
        return new Response(
          JSON.stringify({ page: 1, totalPages: 1, results: recommendationEntries }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/movie/603')) {
        return new Response(
          JSON.stringify({
            id: 603,
            title: 'The Matrix',
            tagline: 'Welcome to the Real World.',
            overview: 'A computer hacker learns about the true nature of reality.',
            releaseDate: '1999-03-31',
            runtime: 136,
            voteAverage: 8.7,
            posterPath: '/matrix.jpg',
            backdropPath: '/matrix-bg.jpg',
            genres: [{ id: 28, name: 'Action' }],
            status: 'Released',
            mediaInfo: { id: 42, status: 5, status4k: 1 },
            credits: { cast: castEntries },
            relatedVideos: [
              { site: 'Vimeo', type: 'Trailer', key: 'invalid_site' },
              { site: 'YouTube', type: 'Teaser', key: 'teaser123' },
              { site: 'YouTube', type: 'Trailer', key: 'bad key!' },
              { site: 'YouTube', type: 'Trailer', key: 'vKQi3bBA1y8' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const ctx = await setupApp({ seerrFetch });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/detail/movie/603',
      headers: { cookie: ctx.userCookie },
    });

    expect(res.statusCode).toBe(200);
    const parsed = SeerrMediaDetailSchema.parse(res.json());
    expect(parsed.mediaDbId).toBe(42);
    expect(parsed.trailerUrl).toBe('https://www.youtube.com/watch?v=vKQi3bBA1y8');
    expect(parsed.cast).toHaveLength(10);
    expect(parsed.cast?.[0]).toEqual({
      id: 1,
      name: 'Actor 1',
      character: 'Role 1',
      profileUrl: 'https://image.tmdb.org/t/p/w185/actor1.jpg',
    });
    expect(parsed.cast?.[1]?.profileUrl).toBeNull();
    expect(parsed.recommendations).toHaveLength(12);
    expect(parsed.recommendations?.[0]?.mediaType).toBe('movie');
  });

  it('survives recommendations endpoint failure when fetching media detail', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/recommendations')) {
        return new Response(JSON.stringify({ message: 'Upstream failure' }), { status: 500 });
      }
      if (url.includes('/api/v1/tv/1399')) {
        return new Response(
          JSON.stringify({
            id: 1399,
            name: 'Game of Thrones',
            overview: 'Seven noble families fight.',
            firstAirDate: '2011-04-17',
            mediaInfo: { id: 88, status: 4 },
            seasons: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const ctx = await setupApp({ seerrFetch });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/detail/tv/1399',
      headers: { cookie: ctx.userCookie },
    });

    expect(res.statusCode).toBe(200);
    const parsed = SeerrMediaDetailSchema.parse(res.json());
    expect(parsed.id).toBe(1399);
    expect(parsed.mediaDbId).toBe(88);
    expect(parsed.recommendations).toEqual([]);
    expect(parsed.cast).toEqual([]);
    expect(parsed.trailerUrl).toBeNull();
  });

  it('lists genres and discovers media by genre', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/genres/movie')) {
        return new Response(
          JSON.stringify([
            { id: 28, name: 'Action' },
            { id: 878, name: 'Science Fiction' },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/discover/tv/genre/18')) {
        expect(url).toContain('page=2');
        return new Response(
          JSON.stringify({
            page: 2,
            totalPages: 5,
            results: [
              {
                id: 1396,
                name: 'Breaking Bad',
                overview: 'Chemistry teacher turns to crime.',
                firstAirDate: '2008-01-20',
                posterPath: '/bb.jpg',
                voteAverage: 8.9,
                mediaInfo: { status: 5 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const ctx = await setupApp({ seerrFetch });

    const genresRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/genres/movie',
      headers: { cookie: ctx.userCookie },
    });
    expect(genresRes.statusCode).toBe(200);
    const genresParsed = SeerrGenresResponseSchema.parse(genresRes.json());
    expect(genresParsed.configured).toBe(true);
    expect(genresParsed.mediaType).toBe('movie');
    expect(genresParsed.genres).toEqual([
      { id: 28, name: 'Action' },
      { id: 878, name: 'Science Fiction' },
    ]);

    const discoverRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/genre/tv/18?page=2',
      headers: { cookie: ctx.userCookie },
    });
    expect(discoverRes.statusCode).toBe(200);
    const discoverParsed = SeerrDiscoverResponseSchema.parse(discoverRes.json());
    expect(discoverParsed.page).toBe(2);
    expect(discoverParsed.totalPages).toBe(5);
    expect(discoverParsed.results).toHaveLength(1);
    expect(discoverParsed.results[0]?.title).toBe('Breaking Bad');
    expect(discoverParsed.results[0]?.mediaType).toBe('tv');

    const badGenreRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/genre/movie/notanid',
      headers: { cookie: ctx.userCookie },
    });
    expect(badGenreRes.statusCode).toBe(400);
  });

  it('filters listMyIssues strictly to caller and enforces CSRF + issueType mapping on POST /issues', async () => {
    let capturedPostBody: unknown = null;

    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/user')) {
        return new Response(
          JSON.stringify({
            results: [
              { id: 7, plexId: '55501', plexUsername: 'alice' },
              { id: 9, plexId: '99999', plexUsername: 'bob' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/issue') && (init?.method ?? 'GET') === 'GET') {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 101,
                issueType: 2,
                status: 1,
                message: 'Audio out of sync',
                createdAt: '2026-01-01T00:00:00.000Z',
                createdBy: { id: 7, plexId: '55501' },
                media: { tmdbId: 603, mediaType: 'movie', title: 'The Matrix' },
              },
              {
                id: 102,
                issueType: 3,
                status: 2,
                message: 'Missing English subtitles',
                createdAt: '2026-01-02T00:00:00.000Z',
                createdBy: { id: 9, plexId: '99999' },
                media: { tmdbId: 155, mediaType: 'movie', title: 'The Dark Knight' },
              },
              {
                id: 103,
                issueType: 1,
                status: 2,
                message: 'Video stutters at 12:00',
                createdAt: '2026-01-03T00:00:00.000Z',
                createdBy: { id: 7 },
                media: { tmdbId: 1399, mediaType: 'tv', name: 'Game of Thrones' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/issue') && init?.method === 'POST') {
        capturedPostBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ id: 501 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const ctx = await setupApp({ seerrFetch });

    // GET /api/requests/media/issues should only return Alice's issues (101, 103), never Bob's (102)
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/issues',
      headers: { cookie: ctx.userCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listParsed = SeerrIssuesListResponseSchema.parse(listRes.json());
    expect(listParsed.configured).toBe(true);
    expect(listParsed.issues.map((i) => i.id)).toEqual([101, 103]);
    expect(listParsed.issues[0]).toMatchObject({
      id: 101,
      issueType: 'audio',
      status: 'open',
      mediaType: 'movie',
      mediaId: 603,
      mediaTitle: 'The Matrix',
    });
    expect(listParsed.issues[1]).toMatchObject({
      id: 103,
      issueType: 'video',
      status: 'resolved',
      mediaType: 'tv',
      mediaId: 1399,
      mediaTitle: 'Game of Thrones',
    });

    // POST without CSRF must be rejected
    const noCsrfRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues',
      headers: { cookie: ctx.userCookie },
      payload: {
        mediaDbId: 42,
        issueType: 'subtitle',
        message: 'Subtitles are delayed by 5 seconds',
      },
    });
    expect(noCsrfRes.statusCode).toBe(403);

    // POST with CSRF maps subtitle -> 3 and forwards season/episode
    const postRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues',
      headers: {
        cookie: ctx.userCookie,
        [CSRF_HEADER_NAME]: ctx.userCsrf,
      },
      payload: {
        mediaDbId: 42,
        issueType: 'subtitle',
        message: 'Subtitles are delayed by 5 seconds',
        problemSeason: 1,
        problemEpisode: 3,
      },
    });
    expect(postRes.statusCode).toBe(201);
    expect(postRes.json()).toEqual({ ok: true, issueId: 501 });
    expect(capturedPostBody).toEqual({
      issueType: 3,
      message: 'Subtitles are delayed by 5 seconds',
      mediaId: 42,
      problemSeason: 1,
      problemEpisode: 3,
      userId: 7,
    });
  });

  describe('account linking and issue paging (direct client)', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    const alice: AuthUser = {
      id: 1,
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    } as AuthUser;

    function json(body: unknown, status = 200): Response {
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }

    it('ensureAccount returns linked for an existing Seerr user', async () => {
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] }),
      );
      const client = createSeerrClient({ config, fetchImpl });
      await expect(client.ensureAccount(alice)).resolves.toEqual({
        service: 'seerr',
        status: 'linked',
        identity: { externalId: '7', username: 'alice' },
      });
    });

    it('ensureAccount returns unavailable when Seerr is not configured', async () => {
      const client = createSeerrClient({ config: loadConfig({ NODE_ENV: 'test' }) });
      await expect(client.ensureAccount(alice)).resolves.toEqual({
        service: 'seerr',
        status: 'unavailable',
      });
    });

    it('ensureAccount returns created after importing from Plex', async () => {
      let imported = false;
      const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/v1/user/import-from-plex') && init?.method === 'POST') {
          imported = true;
          return json([{ id: 12, plexId: '55501', plexUsername: 'alice' }]);
        }
        if (url.includes('/api/v1/user')) {
          return json({ results: imported ? [{ id: 12, plexId: '55501' }] : [] });
        }
        return new Response('nope', { status: 404 });
      });
      const client = createSeerrClient({ config, fetchImpl });
      await expect(client.ensureAccount(alice)).resolves.toEqual({
        service: 'seerr',
        status: 'created',
        identity: { externalId: '12' },
      });
      expect(imported).toBe(true);
    });

    it('ensureAccount returns failed and logs a warning when import returns 500', async () => {
      const warn = vi.fn();
      const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/v1/user/import-from-plex') && init?.method === 'POST') {
          return new Response('boom', { status: 500 });
        }
        return json({ results: [] });
      });
      const client = createSeerrClient({ config, fetchImpl, logger: { warn } });
      const result = await client.ensureAccount(alice);
      expect(result.status).toBe('failed');
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ plexUserId: '55501' }),
        'Seerr import-from-plex failed',
      );
    });

    it('listMyIssues pages past the first 100 server-wide issues', async () => {
      const requested: string[] = [];
      const issue = (id: number, creator: number) => ({
        id,
        issueType: 1,
        status: 1,
        message: `issue ${id}`,
        createdAt: '2026-01-01T00:00:00.000Z',
        createdBy: { id: creator, plexId: creator === 7 ? '55501' : '99999' },
        media: { tmdbId: id, mediaType: 'movie', title: `Movie ${id}` },
      });
      const all = Array.from({ length: 150 }, (_, i) => issue(i + 1, i + 1 === 120 ? 7 : 9));
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/v1/issue')) {
          requested.push(url);
          const parsed = new URL(url);
          const skip = Number(parsed.searchParams.get('skip') ?? '0');
          const take = Number(parsed.searchParams.get('take') ?? '10');
          return json({
            pageInfo: { pages: 2 },
            results: all.slice(skip, skip + take),
          });
        }
        return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
      });
      const client = createSeerrClient({ config, fetchImpl });
      const res = await client.listMyIssues(alice);
      expect(res.issues.map((i) => i.id)).toEqual([120]);
      expect(requested).toHaveLength(2);
      expect(requested[0]).toContain('skip=0');
      expect(requested[1]).toContain('skip=100');
      expect(requested[1]).toContain('take=100');
      expect(requested[1]).toContain('filter=all');
    });

    it('logs and degrades when the Seerr user list cannot be loaded', async () => {
      const warn = vi.fn();
      const fetchImpl = vi.fn<typeof fetch>(async () => json({ message: 'boom' }, 500));
      const client = createSeerrClient({ config, fetchImpl, logger: { warn } });
      const res = await client.listMyIssues(alice);
      expect(res).toEqual({ configured: true, issues: [] });
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(String) }),
        'Failed to load Seerr users',
      );
    });

    it('listMyIssues enriches missing titles, posterUrl, and subtitle with per-item deduplication', async () => {
      let tvDetailCalls = 0;
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/issue') {
          return json({
            pageInfo: { pages: 1 },
            results: [
              {
                id: 1,
                issueType: 2,
                status: 1,
                message: 'Audio issue',
                problemSeason: 2,
                problemEpisode: 4,
                createdAt: '2026-01-01T00:00:00.000Z',
                createdBy: { id: 7, plexId: '55501' },
                media: { tmdbId: 196322, mediaType: 'tv' },
              },
              {
                id: 2,
                issueType: 3,
                status: 1,
                message: 'Subtitle issue',
                problemSeason: 2,
                problemEpisode: 4,
                createdAt: '2026-01-02T00:00:00.000Z',
                createdBy: { id: 7, plexId: '55501' },
                media: { tmdbId: 196322, mediaType: 'tv' },
              },
              {
                id: 3,
                issueType: 1,
                status: 1,
                message: 'Video stutter',
                createdAt: '2026-01-03T00:00:00.000Z',
                createdBy: { id: 7, plexId: '55501' },
                media: { tmdbId: 603, mediaType: 'movie' },
              },
            ],
          });
        }
        if (url.pathname === '/api/v1/tv/196322') {
          tvDetailCalls += 1;
          return json({
            id: 196322,
            name: 'Severance',
            posterPath: '/sev.jpg',
            firstAirDate: '2022-02-18',
          });
        }
        if (url.pathname === '/api/v1/movie/603') {
          return json({
            id: 603,
            title: 'The Matrix',
            posterPath: '/matrix.jpg',
            releaseDate: '1999-03-31',
          });
        }
        return new Response('Not found', { status: 404 });
      });

      const client = createSeerrClient({ config, fetchImpl });
      const res = await client.listMyIssues(alice);

      expect(tvDetailCalls).toBe(1);
      expect(res.issues).toHaveLength(3);
      expect(res.issues[0]).toMatchObject({
        id: 1,
        mediaTitle: 'Severance',
        posterUrl: 'https://image.tmdb.org/t/p/w342/sev.jpg',
        subtitle: '2022 · Season 2, Episode 4',
      });
      expect(res.issues[1]).toMatchObject({
        id: 2,
        mediaTitle: 'Severance',
        posterUrl: 'https://image.tmdb.org/t/p/w342/sev.jpg',
        subtitle: '2022 · Season 2, Episode 4',
      });
      expect(res.issues[2]).toMatchObject({
        id: 3,
        mediaTitle: 'The Matrix',
        posterUrl: 'https://image.tmdb.org/t/p/w342/matrix.jpg',
        subtitle: '1999',
      });
    });

    it('listMyIssues falls back gracefully and logs once per key when detail lookup fails with 500', async () => {
      const warn = vi.fn();
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/issue') {
          return json({
            pageInfo: { pages: 1 },
            results: [
              {
                id: 1,
                issueType: 2,
                status: 1,
                message: 'Audio issue',
                problemSeason: 2,
                problemEpisode: 4,
                createdAt: '2026-01-01T00:00:00.000Z',
                createdBy: { id: 7, plexId: '55501' },
                media: { tmdbId: 196322, mediaType: 'tv' },
              },
              {
                id: 2,
                issueType: 3,
                status: 1,
                message: 'Subtitle issue',
                problemSeason: 2,
                problemEpisode: 4,
                createdAt: '2026-01-02T00:00:00.000Z',
                createdBy: { id: 7, plexId: '55501' },
                media: { tmdbId: 196322, mediaType: 'tv' },
              },
            ],
          });
        }
        if (url.pathname === '/api/v1/tv/196322') {
          return json({ message: 'upstream error' }, 500);
        }
        return new Response('Not found', { status: 404 });
      });

      const client = createSeerrClient({ config, fetchImpl, logger: { warn } });
      const res = await client.listMyIssues(alice);

      expect(res.issues).toHaveLength(2);
      expect(res.issues[0]).toMatchObject({
        id: 1,
        mediaTitle: 'TV show (TMDB 196322)',
        posterUrl: null,
        subtitle: 'Season 2, Episode 4',
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ mediaType: 'tv', mediaId: 196322, err: expect.any(String) }),
        'Seerr issue title lookup failed',
      );
    });

    function issueRow(id: number, tmdbId: number, mediaType: 'movie' | 'tv', title?: string) {
      return {
        id,
        issueType: 1,
        status: 1,
        message: `Issue ${id}`,
        createdAt: '2026-01-01T00:00:00.000Z',
        createdBy: { id: 7, plexId: '55501' },
        media: { tmdbId, mediaType, ...(title !== undefined ? { title } : {}) },
      };
    }

    it('listMyIssues never runs more than 8 detail lookups concurrently across 20 distinct titles', async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      let detailCalls = 0;
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/issue') {
          return json({
            pageInfo: { pages: 1 },
            results: Array.from({ length: 20 }, (_, i) => issueRow(i + 1, 1000 + i, 'movie')),
          });
        }
        const match = /^\/api\/v1\/movie\/(\d+)$/.exec(url.pathname);
        if (match) {
          detailCalls += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight -= 1;
          return json({ id: Number(match[1]), title: `Movie Title ${match[1]}` });
        }
        return new Response('Not found', { status: 404 });
      });

      const client = createSeerrClient({ config, fetchImpl });
      const res = await client.listMyIssues(alice);

      expect(res.issues).toHaveLength(20);
      expect(detailCalls).toBe(20);
      expect(maxInFlight).toBeLessThanOrEqual(8);
      expect(maxInFlight).toBeGreaterThan(1);
      expect(res.issues[0]?.mediaTitle).toBe('Movie Title 1000');
    });

    it('listMyIssues makes no new detail requests after the issue-list cache is cleared within the summary TTL', async () => {
      let detailCalls = 0;
      const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/issue' && init?.method === 'POST') {
          return json({ id: 99 });
        }
        if (url.pathname === '/api/v1/issue') {
          return json({ pageInfo: { pages: 1 }, results: [issueRow(1, 603, 'movie')] });
        }
        if (url.pathname === '/api/v1/movie/603') {
          detailCalls += 1;
          return json({ id: 603, title: 'The Matrix' });
        }
        return new Response('Not found', { status: 404 });
      });

      const client = createSeerrClient({ config, fetchImpl });
      await client.listMyIssues(alice);
      expect(detailCalls).toBe(1);

      await client.createIssue(alice, { mediaDbId: 5, issueType: 'audio', message: 'Clears the list cache' });
      const res = await client.listMyIssues(alice);

      expect(res.issues[0]?.mediaTitle).toBe('The Matrix');
      expect(detailCalls).toBe(1);
    });

    it('listMyIssues replaces a placeholder detail title with the friendly fallback', async () => {
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/issue') {
          return json({ pageInfo: { pages: 1 }, results: [issueRow(1, 5, 'tv')] });
        }
        if (url.pathname === '/api/v1/tv/5') {
          return json({ id: 5 });
        }
        return new Response('Not found', { status: 404 });
      });

      const client = createSeerrClient({ config, fetchImpl });
      const res = await client.listMyIssues(alice);

      expect(res.issues[0]?.mediaTitle).toBe('TV show (TMDB 5)');
    });

    it('listMyIssues still fills poster and year when Seerr already carries an inline title', async () => {
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/issue') {
          return json({ pageInfo: { pages: 1 }, results: [issueRow(1, 603, 'movie', 'Inline Matrix')] });
        }
        if (url.pathname === '/api/v1/movie/603') {
          return json({
            id: 603,
            title: 'Detail Matrix',
            posterPath: '/matrix.jpg',
            releaseDate: '1999-03-31',
          });
        }
        return new Response('Not found', { status: 404 });
      });

      const client = createSeerrClient({ config, fetchImpl });
      const res = await client.listMyIssues(alice);

      expect(res.issues[0]).toMatchObject({
        mediaTitle: 'Inline Matrix',
        posterUrl: 'https://image.tmdb.org/t/p/w342/matrix.jpg',
        subtitle: '1999',
      });
    });

    it('listMyIssues does not cache a list that was in flight when the issue-list cache was cleared', async () => {
      let issueGets = 0;
      let reachedFirstFetch: () => void = () => undefined;
      const firstFetchReached = new Promise<void>((resolve) => {
        reachedFirstFetch = resolve;
      });
      let releaseFirstFetch: () => void = () => undefined;
      const firstFetchGate = new Promise<void>((resolve) => {
        releaseFirstFetch = resolve;
      });
      const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/issue' && init?.method === 'POST') {
          return json({ id: 99 });
        }
        if (url.pathname === '/api/v1/issue') {
          issueGets += 1;
          if (issueGets === 1) {
            reachedFirstFetch();
            await firstFetchGate;
            return json({ pageInfo: { pages: 1 }, results: [issueRow(1, 603, 'movie', 'Stale')] });
          }
          return json({ pageInfo: { pages: 1 }, results: [issueRow(1, 603, 'movie', 'Fresh')] });
        }
        if (url.pathname === '/api/v1/movie/603') {
          return json({ id: 603, title: 'The Matrix' });
        }
        return new Response('Not found', { status: 404 });
      });

      const client = createSeerrClient({ config, fetchImpl });
      const inFlight = client.listMyIssues(alice);
      await firstFetchReached;
      await client.createIssue(alice, { mediaDbId: 5, issueType: 'audio', message: 'Clears the list cache' });
      releaseFirstFetch();
      const stale = await inFlight;
      expect(stale.issues[0]?.mediaTitle).toBe('Stale');

      const next = await client.listMyIssues(alice);
      expect(next.issues[0]?.mediaTitle).toBe('Fresh');
      expect(issueGets).toBe(2);
    });
  });
});
