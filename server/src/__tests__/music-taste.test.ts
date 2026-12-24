import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser, TasteMap, TasteSettings } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, resolveIdentityUser, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { MusicTasteSource } from '../services/musicTaste/index.js';

const emptySettings: TasteSettings = {
  likedGenres: [],
  hiddenGenres: [],
  moreArtists: [],
  hiddenArtists: [],
  suggestedGenres: [],
};

const upstreamSettings = {
  liked_genres: ['Jazz'],
  hidden_genres: ['Polka'],
  more_artists: [{ key: 'beck', name: 'Beck' }, { key: '', name: 'bad' }],
  hidden_artists: [],
  suggested_genres: ['Folk'],
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('taste map, feedback and discover events', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  interface Setup {
    readonly cookie: string;
    readonly csrf: string;
  }

  async function setup(opts: {
    readonly trackseerrFetch?: typeof fetch;
    readonly extra?: readonly MusicTasteSource[];
    readonly unlinked?: boolean;
    readonly denyMusic?: boolean;
  }): Promise<Setup> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      ...(opts.trackseerrFetch
        ? { TRACKSEERR_URL: 'http://192.168.1.10:5251', TRACKSEERR_API_KEY: 'trackseerr-secret-key' }
        : {}),
    });
    db = openDatabase(':memory:');
    let userId: number;
    if (opts.unlinked) {
      const r = resolveIdentityUser(
        db,
        { provider: 'fake-pw', externalId: 'alice', username: 'alice', email: null, emailVerified: false, thumb: null, role: 'user' },
        { matchByVerifiedEmail: false, autoRegister: true },
      );
      if (r.status !== 'ok') throw new Error('user not created');
      userId = r.userId;
    } else {
      userId = upsertUser(db, {
        plexUserId: '55601',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
        role: 'user',
      }).id;
    }
    if (opts.denyMusic) {
      db.prepare(
        "INSERT INTO user_feature_denials (subject, feature_id, created_at, updated_at) VALUES (?, 'music', 'now', 'now')",
      ).run(opts.unlinked ? 'fake-pw:alice' : 'plex:55601');
    }
    const session = createSession(db, { userId, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config }),
      ...(opts.trackseerrFetch
        ? { trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }) }
        : {}),
      ...(opts.extra ? { extraMusicTasteSources: opts.extra } : {}),
      logger: false,
    });
    return { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
  }

  const headers = (s: Setup): Record<string, string> => ({
    cookie: s.cookie,
    [CSRF_HEADER_NAME]: s.csrf,
  });

  describe('TrackSeerr adapter', () => {
    it('normalises the map (building status) and drops malformed entries', async () => {
      const f = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/api/discovery/map');
        expect(url.searchParams.get('window')).toBe('30d');
        expect(new Headers(init?.headers).get('X-Api-User')).toBeTruthy();
        return json({
          genres: [
            { name: 'Jazz', weight: 2, x: 0.1, y: 0.2, radius: 3, liked: true },
            { weight: 1 },
          ],
          artists: [
            {
              key: 'beck', name: 'Beck', genre: 'Rock', x: 1, y: 2, weight: 3, owned: true,
              library_artist_id: 'lib-1', discovery_id: null,
            },
            { name: 'no key' },
          ],
          links: [{ a: 'beck', b: 'x', score: 0.5 }, { a: 'only' }],
          window: '30d',
          built_at: '2026-12-01T00:00:00Z',
          status: 'building',
          name: 'Alice',
          deezer_id: '9',
          image_url: 'https://img.example/a.png',
        });
      });
      const s = await setup({ trackseerrFetch: f });
      const res = await app!.inject({ method: 'GET', url: '/api/taste/map?window=30d', headers: { cookie: s.cookie } });
      expect(res.statusCode).toBe(200);
      const map = res.json<TasteMap>();
      expect(map.status).toBe('building');
      expect(map.genres).toHaveLength(1);
      expect(map.genres[0]?.liked).toBe(true);
      expect(map.artists).toHaveLength(1);
      expect(map.artists[0]).toMatchObject({ key: 'beck', owned: true, libraryArtistId: 'lib-1', discoveryId: null, liked: false });
      expect(map.links).toHaveLength(1);
      expect(map.builtAt).toBe('2026-12-01T00:00:00Z');
    });

    it('defaults the window to 365d and rejects a bad window', async () => {
      const f = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        expect(new URL(String(input)).searchParams.get('window')).toBe('365d');
        return json({ genres: [], artists: [], links: [], window: '365d', built_at: 'x', status: 'ready', name: '', deezer_id: '', image_url: '' });
      });
      const s = await setup({ trackseerrFetch: f });
      const ok = await app!.inject({ method: 'GET', url: '/api/taste/map', headers: { cookie: s.cookie } });
      expect(ok.statusCode).toBe(200);
      expect(f).toHaveBeenCalledTimes(1);
      const bad = await app!.inject({ method: 'GET', url: '/api/taste/map?window=7d', headers: { cookie: s.cookie } });
      expect(bad.statusCode).toBe(400);
      expect(f).toHaveBeenCalledTimes(1);
    });

    it('reads settings, saves genres, sends feedback and undoes it', async () => {
      const calls: string[] = [];
      const f = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url.pathname}`);
        if (url.pathname === '/api/account/taste/feedback' && method === 'POST') {
          expect(JSON.parse(String(init?.body))).toEqual({ kind: 'more_artist', name: 'Beck' });
          return json({
            ...upstreamSettings,
            effect: { lifted: 2, hidden: 0, favourite_added: true, favourites_full: false, rating_sent_to: ['plex'] },
          });
        }
        if (url.pathname === '/api/account/taste/genres') {
          expect(JSON.parse(String(init?.body))).toEqual({ liked: ['Jazz'], hidden: ['Polka'] });
        }
        if (method === 'DELETE' && url.pathname.endsWith('/gone')) return json({ detail: 'No such feedback' }, 404);
        return json(upstreamSettings);
      });
      const s = await setup({ trackseerrFetch: f });

      const get = await app!.inject({ method: 'GET', url: '/api/taste/settings', headers: { cookie: s.cookie } });
      expect(get.json<TasteSettings>()).toEqual({
        likedGenres: ['Jazz'],
        hiddenGenres: ['Polka'],
        moreArtists: [{ key: 'beck', name: 'Beck' }],
        hiddenArtists: [],
        suggestedGenres: ['Folk'],
      });

      const put = await app!.inject({ method: 'PUT', url: '/api/taste/genres', headers: headers(s), payload: { liked: ['Jazz'], hidden: ['Polka'] } });
      expect(put.statusCode).toBe(200);

      const fb = await app!.inject({ method: 'POST', url: '/api/taste/feedback', headers: headers(s), payload: { kind: 'more_artist', name: 'Beck' } });
      expect(fb.statusCode).toBe(200);
      expect(fb.json<{ effect: unknown }>().effect).toEqual({
        lifted: 2, hidden: 0, favouriteAdded: true, favouritesFull: false, ratingSentTo: ['plex'],
      });

      const undo = await app!.inject({ method: 'DELETE', url: '/api/taste/feedback/more_artist/beck%20x', headers: headers(s) });
      expect(undo.statusCode).toBe(200);
      expect(calls).toContain('DELETE /api/account/taste/feedback/more_artist/beck%20x');

      const missing = await app!.inject({ method: 'DELETE', url: '/api/taste/feedback/more_artist/gone', headers: headers(s) });
      expect(missing.statusCode).toBe(404);

      const badKind = await app!.inject({ method: 'DELETE', url: '/api/taste/feedback/bogus/x', headers: headers(s) });
      expect(badKind.statusCode).toBe(400);
    });

    it('answers 503 with fixed text and never forwards the upstream body', async () => {
      const f = vi.fn<typeof fetch>().mockResolvedValue(json({ detail: 'secret-upstream-detail' }, 500));
      const s = await setup({ trackseerrFetch: f });
      const res = await app!.inject({ method: 'GET', url: '/api/taste/settings', headers: { cookie: s.cookie } });
      expect(res.statusCode).toBe(503);
      expect(res.body).not.toContain('secret-upstream-detail');
    });

    it('posts one discover event per card (TrackSeerr also feeds its gems log) and answers 202', async () => {
      const calls: { path: string; body: unknown }[] = [];
      const f = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
        return json({ ok: true });
      });
      const s = await setup({ trackseerrFetch: f });
      for (const row of ['gems', 'similar']) {
        const res = await app!.inject({ method: 'POST', url: '/api/taste/events', headers: headers(s), payload: { row, artist: 'Beck', event: 'opened' } });
        expect(res.statusCode).toBe(202);
        expect(res.json()).toEqual({ ok: true });
      }
      expect(calls).toEqual([
        { path: '/api/account/discovery/events', body: { row: 'gems', artist: 'Beck', event: 'opened' } },
        { path: '/api/account/discovery/events', body: { row: 'similar', artist: 'Beck', event: 'opened' } },
      ]);
    });

    it('still answers 202 when the upstream event call fails', async () => {
      const f = vi.fn<typeof fetch>().mockResolvedValue(json({ detail: 'boom' }, 500));
      const s = await setup({ trackseerrFetch: f });
      const res = await app!.inject({ method: 'POST', url: '/api/taste/events', headers: headers(s), payload: { row: 'gems', artist: 'Beck', event: 'shown' } });
      expect(res.statusCode).toBe(202);
    });

    it('lists no sources and answers 404 for an unlinked user', async () => {
      const f = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: f, unlinked: true });
      const sources = await app!.inject({ method: 'GET', url: '/api/taste/sources', headers: { cookie: s.cookie } });
      expect(sources.json()).toEqual({ sources: [] });
      const map = await app!.inject({ method: 'GET', url: '/api/taste/map', headers: { cookie: s.cookie } });
      expect(map.statusCode).toBe(404);
      const ev = await app!.inject({ method: 'POST', url: '/api/taste/events', headers: headers(s), payload: { row: 'gems', artist: 'Beck', event: 'shown' } });
      expect(ev.statusCode).toBe(404);
      expect(f).not.toHaveBeenCalled();
    });

    it('lists TrackSeerr as a source when linked', async () => {
      const s = await setup({ trackseerrFetch: vi.fn<typeof fetch>() });
      const res = await app!.inject({ method: 'GET', url: '/api/taste/sources', headers: { cookie: s.cookie } });
      expect(res.json()).toEqual({ sources: [{ id: 'trackseerr', label: 'TrackSeerr' }] });
    });
  });

  describe('music feature switch', () => {
    it('refuses a user denied the music feature on every taste route', async () => {
      const f = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: f, denyMusic: true });
      const map = await app!.inject({ method: 'GET', url: '/api/taste/map', headers: { cookie: s.cookie } });
      expect(map.statusCode).toBe(403);
      expect(map.json<{ code: string }>().code).toBe('feature_disabled');
      const ev = await app!.inject({ method: 'POST', url: '/api/taste/events', headers: headers(s), payload: { row: 'gems', artist: 'Beck', event: 'shown' } });
      expect(ev.statusCode).toBe(403);
      expect(ev.json<{ code: string }>().code).toBe('feature_disabled');
      expect(f).not.toHaveBeenCalled();
    });
  });

  describe('request validation', () => {
    it('requires CSRF on every mutation and a session on every route', async () => {
      const f = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: f });
      const cookieOnly = { cookie: s.cookie };
      const cases: [string, string, unknown][] = [
        ['PUT', '/api/taste/genres', { liked: [], hidden: [] }],
        ['POST', '/api/taste/feedback', { kind: 'more_artist', name: 'Beck' }],
        ['DELETE', '/api/taste/feedback/more_artist/beck', undefined],
        ['POST', '/api/taste/events', { row: 'gems', artist: 'Beck', event: 'shown' }],
      ];
      for (const [method, url, payload] of cases) {
        const res = await app!.inject({ method: method as 'PUT', url, headers: cookieOnly, ...(payload ? { payload } : {}) });
        expect(res.statusCode, `${method} ${url}`).toBe(403);
      }
      for (const url of ['/api/taste/sources', '/api/taste/map', '/api/taste/settings']) {
        expect((await app!.inject({ method: 'GET', url })).statusCode, url).toBe(401);
      }
      expect(f).not.toHaveBeenCalled();
    });

    it('rejects an unknown event, an unknown feedback kind and over-long names with 400', async () => {
      const f = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: f });
      const bad: [string, string, unknown][] = [
        ['POST', '/api/taste/events', { row: 'gems', artist: 'Beck', event: 'exploded' }],
        ['POST', '/api/taste/events', { row: 'r'.repeat(65), artist: 'Beck', event: 'shown' }],
        ['POST', '/api/taste/feedback', { kind: 'nuke', name: 'Beck' }],
        ['POST', '/api/taste/feedback', { kind: 'more_artist', name: 'x'.repeat(301) }],
        ['PUT', '/api/taste/genres', { liked: 'Jazz', hidden: [] }],
      ];
      for (const [method, url, payload] of bad) {
        const res = await app!.inject({ method: method as 'POST', url, headers: headers(s), payload: payload as object });
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      }
      expect(f).not.toHaveBeenCalled();
    });
  });

  describe('a second integration through the same routes', () => {
    function fakeSource(calls: string[]): MusicTasteSource {
      const map: TasteMap = {
        genres: [{ name: 'Ambient', weight: 1, x: 0, y: 0, radius: 1, liked: false }],
        artists: [],
        links: [],
        window: '365d',
        builtAt: '2026-12-01T00:00:00Z',
        status: 'ready',
        name: 'Fake',
        deezerId: '',
        imageUrl: '',
      };
      return {
        id: 'fakefm',
        label: 'Fake FM',
        isConfigured: () => true,
        isAvailableFor: (user: AuthUser) => user.username === 'alice',
        tasteMap: async () => map,
        tasteSettings: async () => emptySettings,
        setLikedGenres: async () => emptySettings,
        feedback: async () => ({
          ...emptySettings,
          effect: { lifted: 0, hidden: 0, favouriteAdded: false, favouritesFull: false, ratingSentTo: [] },
        }),
        undoFeedback: async () => emptySettings,
        recordEvent: async (_user, ev) => {
          calls.push(`${ev.row}:${ev.artist}:${ev.event}`);
        },
      };
    }

    it('lists the fake source and serves its map and events with TrackSeerr unconfigured', async () => {
      const calls: string[] = [];
      // The taste routes follow the music feature, which needs TrackSeerr configured. The user is not
      // linked to TrackSeerr, so its source is unavailable and the fake one answers.
      const tsFetch = vi.fn<typeof fetch>();
      const s = await setup({ trackseerrFetch: tsFetch, unlinked: true, extra: [fakeSource(calls)] });
      const sources = await app!.inject({ method: 'GET', url: '/api/taste/sources', headers: { cookie: s.cookie } });
      expect(sources.json()).toEqual({ sources: [{ id: 'fakefm', label: 'Fake FM' }] });
      const map = await app!.inject({ method: 'GET', url: '/api/taste/map', headers: { cookie: s.cookie } });
      expect(map.statusCode).toBe(200);
      expect(map.json<TasteMap>().genres[0]?.name).toBe('Ambient');
      const settings = await app!.inject({ method: 'GET', url: '/api/taste/settings', headers: { cookie: s.cookie } });
      expect(settings.json()).toEqual(emptySettings);
      const ev = await app!.inject({ method: 'POST', url: '/api/taste/events', headers: headers(s), payload: { source: 'fakefm', row: 'new', artist: 'Eno', event: 'shown' } });
      expect(ev.statusCode).toBe(202);
      expect(calls).toEqual(['new:Eno:shown']);
      expect(tsFetch).not.toHaveBeenCalled();
    });
  });
});
