import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  ArtistSuggestionsResponseSchema,
  FavoriteArtistsResponseSchema,
  FavoriteRatingsResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const UPSTREAM_FAVORITES = {
  artists: [
    { name: 'Daft Punk', deezer_id: '27', image_url: 'https://img.example/dp.jpg', rating: 4 },
  ],
  onboarding_done: true,
  share_ratings: true,
  rating_servers: [{ server_id: 'plex-1', name: 'Plex', kind: 'plex', stars: true }],
};

describe('TrackSeerr favourite artists proxy', () => {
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

  async function setupApp(trackseerrFetch: typeof fetch): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: '',
      SEERR_API_KEY: '',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: trackseerrFetch }),
      logger: false,
    });
    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  function unknownUserFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(JSON.stringify({ detail: 'Unknown user in X-Api-User' }), {
          status: 401,
          headers: JSON_HEADERS,
        }),
    );
  }

  it('GET returns camelCased picks and sends X-Api-Key + X-Api-User upstream', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () => new Response(JSON.stringify(UPSTREAM_FAVORITES), { status: 200, headers: JSON_HEADERS }),
    );
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/music/favorite-artists',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const parsed = FavoriteArtistsResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.accountLinked).toBe(true);
    expect(parsed.artists).toEqual([
      { name: 'Daft Punk', deezerId: '27', imageUrl: 'https://img.example/dp.jpg', rating: 4 },
    ]);
    expect(parsed.onboardingDone).toBe(true);
    expect(parsed.shareRatings).toBe(true);
    expect(parsed.ratingServers).toEqual([
      { serverId: 'plex-1', name: 'Plex', kind: 'plex', stars: true },
    ]);

    const [calledUrl, init] = fetchMock.mock.calls[0] ?? [];
    expect(new URL(String(calledUrl)).pathname).toBe('/api/account/favorite-artists');
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Api-Key']).toBe('trackseerr-secret-key');
    expect(headers['X-Api-User']).toBe('55501');
  });

  it('GET for a user unknown to TrackSeerr returns 200 unlinked and never nags onboarding', async () => {
    const { app: server, cookieHeader } = await setupApp(unknownUserFetch());
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/music/favorite-artists',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    const parsed = FavoriteArtistsResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.accountLinked).toBe(false);
    expect(parsed.onboardingDone).toBe(true);
    expect(parsed.artists).toEqual([]);
  });

  it('PUT without CSRF is rejected with 403 and makes no upstream call', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'PUT',
      url: '/api/account/music/favorite-artists',
      headers: { cookie: cookieHeader },
      payload: { artists: [{ name: 'Daft Punk' }] },
    });
    expect(res.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('PUT with 51 artists is a 400 with no upstream call', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { app: server, cookieHeader, csrfToken } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'PUT',
      url: '/api/account/music/favorite-artists',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { artists: Array.from({ length: 51 }, (_, i) => ({ name: `Artist ${i}` })) },
    });
    expect(res.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('PUT valid sends a snake_case body with default rating 5', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () => new Response(JSON.stringify(UPSTREAM_FAVORITES), { status: 200, headers: JSON_HEADERS }),
    );
    const { app: server, cookieHeader, csrfToken } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'PUT',
      url: '/api/account/music/favorite-artists',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        artists: [{ name: '  Daft Punk  ', deezerId: '27' }, { name: 'Justice', rating: 3 }],
        shareRatings: true,
      },
    });
    expect(res.statusCode).toBe(200);
    FavoriteArtistsResponseSchema.parse(res.json());

    const [calledUrl, init] = fetchMock.mock.calls[0] ?? [];
    expect(new URL(String(calledUrl)).pathname).toBe('/api/account/favorite-artists');
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({
      artists: [
        { name: 'Daft Punk', deezer_id: '27', image_url: '', rating: 5 },
        { name: 'Justice', deezer_id: '', image_url: '', rating: 3 },
      ],
      share_ratings: true,
    });
  });

  it('PUT for a user unknown to TrackSeerr maps to 409 trackseerr_account_missing', async () => {
    const { app: server, cookieHeader, csrfToken } = await setupApp(unknownUserFetch());
    const res = await server.inject({
      method: 'PUT',
      url: '/api/account/music/favorite-artists',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { artists: [{ name: 'Daft Punk' }] },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'trackseerr_account_missing' });
  });

  it('upstream 500 maps to 502', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response('boom', { status: 500 }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/music/favorite-artists',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(502);
  });

  it('suggestions with two seeds sends two repeated seed params upstream', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify([{ name: 'Justice', deezer_id: '9', image_url: 'https://img.example/j.jpg' }, { nope: 1 }]),
          { status: 200, headers: JSON_HEADERS },
        ),
    );
    const { app: server, cookieHeader } = await setupApp(fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/music/favorite-artists/suggestions?seed=Daft%20Punk&seed=Air',
      headers: { cookie: cookieHeader },
    });
    expect(res.statusCode).toBe(200);
    expect(ArtistSuggestionsResponseSchema.parse(res.json()).items).toEqual([
      { name: 'Justice', deezerId: '9', imageUrl: 'https://img.example/j.jpg' },
    ]);
    const [calledUrl] = fetchMock.mock.calls[0] ?? [];
    const url = new URL(String(calledUrl));
    expect(url.pathname).toBe('/api/account/favorite-artists/suggestions');
    expect(url.searchParams.getAll('seed')).toEqual(['Daft Punk', 'Air']);
  });

  it('skip onboarding POSTs upstream with CSRF; ratings drop malformed rows', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/account/favorite-artists/ratings') {
        return new Response(
          JSON.stringify([
            {
              artist_name: 'Daft Punk',
              server_id: 'plex-1',
              status: 'sent',
              detail: '',
              rating: 5,
              updated_at: '2026-01-01T00:00:00Z',
            },
            { artist_name: 'Bad', server_id: 'x', status: 'weird', rating: 1 },
          ]),
          { status: 200, headers: JSON_HEADERS },
        );
      }
      return new Response(JSON.stringify({ ...UPSTREAM_FAVORITES, onboarding_done: true }), {
        status: 200,
        headers: JSON_HEADERS,
      });
    });
    const { app: server, cookieHeader, csrfToken } = await setupApp(fetchMock);

    const noCsrf = await server.inject({
      method: 'POST',
      url: '/api/account/music/onboarding/skip',
      headers: { cookie: cookieHeader },
    });
    expect(noCsrf.statusCode).toBe(403);

    const skip = await server.inject({
      method: 'POST',
      url: '/api/account/music/onboarding/skip',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(skip.statusCode).toBe(200);
    expect(FavoriteArtistsResponseSchema.parse(skip.json()).onboardingDone).toBe(true);
    const [skipUrl, skipInit] = fetchMock.mock.calls[0] ?? [];
    expect(new URL(String(skipUrl)).pathname).toBe('/api/account/onboarding/skip');
    expect(skipInit?.method).toBe('POST');

    const ratings = await server.inject({
      method: 'GET',
      url: '/api/account/music/favorite-artists/ratings',
      headers: { cookie: cookieHeader },
    });
    expect(ratings.statusCode).toBe(200);
    const items = FavoriteRatingsResponseSchema.parse(ratings.json()).items;
    expect(items).toHaveLength(1);
    expect(items[0]?.artistName).toBe('Daft Punk');
  });
});
