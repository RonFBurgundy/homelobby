import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser, TasteMap, TasteMapTimeline, TasteSettings } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, resolveIdentityUser, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import type { MusicTasteSource } from '../services/musicTaste/index.js';

const emptySettings: TasteSettings = {
  likedGenres: [],
  hiddenGenres: [],
  moreArtists: [],
  hiddenArtists: [],
  suggestedGenres: [],
};

const emptyMap: TasteMap = {
  genres: [],
  artists: [],
  links: [],
  window: '365d',
  builtAt: '',
  status: 'ready',
  name: '',
  deezerId: '',
  imageUrl: '',
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('taste map timeline', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(opts: {
    readonly trackseerrFetch?: typeof fetch;
    readonly extra?: readonly MusicTasteSource[];
    readonly unlinked?: boolean;
    readonly denyMusic?: boolean;
  }): Promise<string> {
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
        {
          provider: 'fake-pw',
          externalId: 'alice',
          username: 'alice',
          email: null,
          emailVerified: false,
          thumb: null,
          role: 'user',
        },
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
    return `${SESSION_COOKIE_NAME}=${session.rawToken}`;
  }

  describe('TrackSeerr adapter', () => {
    it('relays ready payload in camelCase, sends X-Api-User, clamps weights, drops NaN, and truncates', async () => {
      const f = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/api/discovery/map/timeline');
        expect(new Headers(init?.headers).get('X-Api-User')).toBeTruthy();
        return new Response(
          JSON.stringify({
            months: ['2024-01', '2024-02'],
            genres: {
              jazz: [1.7, -0.2, 0.5],
              rock: [0.4, null, 0.8],
            },
            artists: {
              miles: [0.9, 0.3],
            },
            built_at: '2024-02-15T12:00:00Z',
            status: 'ready',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });
      const cookie = await setup({ trackseerrFetch: f });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map/timeline',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        months: ['2024-01', '2024-02'],
        genres: {
          jazz: [1, 0],
          rock: [0.4, 0.8],
        },
        artists: {
          miles: [0.9, 0.3],
        },
        builtAt: '2024-02-15T12:00:00Z',
        status: 'ready',
      });
    });

    it('relays building status with empty months and null builtAt', async () => {
      const f = vi.fn<typeof fetch>().mockResolvedValue(
        json({
          months: [],
          genres: {},
          artists: {},
          built_at: null,
          status: 'building',
        }),
      );
      const cookie = await setup({ trackseerrFetch: f });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map/timeline',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        months: [],
        genres: {},
        artists: {},
        builtAt: null,
        status: 'building',
      });
    });
  });

  describe('integration-agnostic source selection', () => {
    it('picks a second source with its own tasteMapTimeline when it is the available one', async () => {
      const customTimeline: TasteMapTimeline = {
        months: ['2025-01'],
        genres: { ambient: [0.75] },
        artists: { eno: [0.9] },
        builtAt: '2025-01-31T00:00:00Z',
        status: 'ready',
      };
      const secondSource: MusicTasteSource = {
        id: 'custom-taste',
        label: 'Custom Taste',
        isConfigured: () => true,
        isAvailableFor: (_user: AuthUser) => true,
        tasteMap: async () => emptyMap,
        tasteMapTimeline: async () => customTimeline,
        tasteSettings: async () => emptySettings,
        setLikedGenres: async () => emptySettings,
        feedback: async () => ({
          ...emptySettings,
          effect: { lifted: 0, hidden: 0, favouriteAdded: false, favouritesFull: false, ratingSentTo: [] },
        }),
        undoFeedback: async () => emptySettings,
        recordEvent: async () => {},
      };
      const cookie = await setup({ extra: [secondSource], unlinked: true });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map/timeline',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(customTimeline);
    });

    it('returns an empty ready timeline when the available source does not implement tasteMapTimeline', async () => {
      const sourceWithoutTimeline: MusicTasteSource = {
        id: 'no-timeline',
        label: 'No Timeline',
        isConfigured: () => true,
        isAvailableFor: (_user: AuthUser) => true,
        tasteMap: async () => emptyMap,
        tasteSettings: async () => emptySettings,
        setLikedGenres: async () => emptySettings,
        feedback: async () => ({
          ...emptySettings,
          effect: { lifted: 0, hidden: 0, favouriteAdded: false, favouritesFull: false, ratingSentTo: [] },
        }),
        undoFeedback: async () => emptySettings,
        recordEvent: async () => {},
      };
      const cookie = await setup({ extra: [sourceWithoutTimeline], unlinked: true });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map/timeline',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        months: [],
        genres: {},
        artists: {},
        builtAt: null,
        status: 'ready',
      });
    });
  });

  describe('auth and feature gating', () => {
    it('returns 401 when unauthenticated', async () => {
      await setup({});
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map/timeline',
      });
      expect(res.statusCode).toBe(401);
    });

    it('denies access when the music feature is off for the user', async () => {
      const f = vi.fn<typeof fetch>();
      const cookie = await setup({ trackseerrFetch: f, denyMusic: true });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map/timeline',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(403);
      expect(f).not.toHaveBeenCalled();
    });
  });

  describe('taste map window=time and profileSource', () => {
    it('accepts window=time, forwards it upstream, and passes through profile_source when present', async () => {
      const f = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/api/discovery/map');
        expect(url.searchParams.get('window')).toBe('time');
        return json({
          genres: [],
          artists: [],
          links: [],
          window: 'time',
          built_at: '2026-01-01T00:00:00Z',
          status: 'ready',
          profile_source: 'library',
          name: '',
          deezer_id: '',
          image_url: '',
        });
      });
      const cookie = await setup({ trackseerrFetch: f });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map?window=time',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().profileSource).toBe('library');
      expect(f).toHaveBeenCalledTimes(1);
    });

    it('omits profileSource when profile_source is absent upstream', async () => {
      const f = vi.fn<typeof fetch>().mockImplementation(async () =>
        json({
          genres: [],
          artists: [],
          links: [],
          window: '365d',
          built_at: '2026-01-01T00:00:00Z',
          status: 'ready',
          name: '',
          deezer_id: '',
          image_url: '',
        }),
      );
      const cookie = await setup({ trackseerrFetch: f });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map?window=365d',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().profileSource).toBeUndefined();
    });

    it('returns 400 with updated message for invalid window', async () => {
      const f = vi.fn<typeof fetch>();
      const cookie = await setup({ trackseerrFetch: f });
      const res = await app!.inject({
        method: 'GET',
        url: '/api/taste/map?window=forever',
        headers: { cookie },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'Window must be 30d, 365d, all or time' });
      expect(f).not.toHaveBeenCalled();
    });
  });
});
