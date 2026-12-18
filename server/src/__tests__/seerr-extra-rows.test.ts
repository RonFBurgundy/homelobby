import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  SeerrHomeResponseSchema,
  SeerrNetworkMediaResponseSchema,
  SeerrNetworksResponseSchema,
  SeerrStudioMediaResponseSchema,
  SeerrStudiosResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { loadConfig } from '../config.js';
import { createSeerrClient } from '../providers/index.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeClient(failNetwork?: string, failStudio?: string): {
  client: ReturnType<typeof createSeerrClient>;
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
} {
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    SEERR_URL: 'http://192.168.1.10:5055',
    SEERR_API_KEY: 'seerr-secret-key',
  });
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (failNetwork && url.includes(`/discover/tv/network/${failNetwork}`)) {
      return new Response('boom', { status: 500 });
    }
    if (url.includes('/api/v1/media?')) {
      return json({
        results: [
          { mediaType: 'movie', tmdbId: 11 },
          { mediaType: 'tv', tmdbId: 22 },
          { mediaType: 'movie', tmdbId: 11 },
        ],
      });
    }
    const studioMeta = /\/api\/v1\/studio\/(\d+)$/.exec(url);
    if (studioMeta) {
      if (failStudio && studioMeta[1] === failStudio) {
        return new Response('boom', { status: 500 });
      }
      if (studioMeta[1] === '3') {
        return json({ id: 3, name: 'Pixar Animation', logoPath: null });
      }
      return json({ id: Number(studioMeta[1]), name: `Studio ${studioMeta[1]}`, logoPath: `/slogo${studioMeta[1]}.png` });
    }
    const studio = /discover\/movies\/studio\/(\d+)/.exec(url);
    if (studio) {
      const pageMatch = /[?&]page=(\d+)/.exec(url);
      return json({
        page: Number(pageMatch?.[1] ?? 1),
        totalPages: 4,
        studio: { id: Number(studio[1]), name: `Studio ${studio[1]}`, logoPath: `/slogo${studio[1]}.png` },
        results: [{ id: 100 + Number(studio[1]), title: `S${studio[1]}`, posterPath: '/s.jpg' }],
      });
    }
    const meta = /\/api\/v1\/network\/(\d+)$/.exec(url);
    if (meta) {
      if (failNetwork && meta[1] === failNetwork) {
        return new Response('boom', { status: 500 });
      }
      return json({ id: Number(meta[1]), name: `Net ${meta[1]}`, logoPath: `/logo${meta[1]}.png` });
    }
    const network = /discover\/tv\/network\/(\d+)/.exec(url);
    if (network) {
      const pageMatch = /[?&]page=(\d+)/.exec(url);
      return json({ page: Number(pageMatch?.[1] ?? 1), totalPages: 7, results: [{ id: 200 + Number(network[1]), name: `N${network[1]}`, posterPath: '/n.jpg' }] });
    }
    const detail = /\/api\/v1\/(movie|tv)\/(\d+)$/.exec(url);
    if (detail) {
      return json({
        id: Number(detail[2]),
        title: `Detail ${detail[2]}`,
        name: `Detail ${detail[2]}`,
        overview: 'o',
        posterPath: `/p${detail[2]}.jpg`,
        voteAverage: 7,
        mediaInfo: { status: 5 },
      });
    }
    return json({ page: 1, totalPages: 1, results: [{ id: 1, mediaType: 'movie', title: 'Base' }] });
  });
  return { client: createSeerrClient({ config, fetchImpl: fetchMock }), fetchMock };
}

describe('Seerr extra discover rows', () => {
  it('adds the recently added row (no per-studio or per-network rows) with enriched posters', async () => {
    const { client, fetchMock } = makeClient();
    const home = SeerrHomeResponseSchema.parse(await client.discoverHome());
    const keys = home.rows.map((r) => r.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'recently_added',
      ]),
    );
    expect(keys.some((k) => k.startsWith('network_'))).toBe(false);
    expect(keys.some((k) => k.startsWith('studio_'))).toBe(false);
    const recent = home.rows.find((r) => r.key === 'recently_added');
    expect(recent?.title).toBe('Recently Added');
    expect(recent?.items.map((i) => i.id)).toEqual([11, 22]);
    expect(recent?.items[0]?.posterUrl).toContain('/p11.jpg');
    const mediaCall = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .find((u) => u.includes('/api/v1/media?'));
    expect(mediaCall).toContain('sort=mediaAdded');
    expect(mediaCall).toContain('filter=allavailable');
  });

  it('omits a failing row without affecting the others', async () => {
    const { client } = makeClient('49');
    const home = await client.discoverHome();
    const keys = home.rows.map((r) => r.key);
    expect(keys).toContain('recently_added');
    expect(keys.some((k) => k.startsWith('studio_'))).toBe(false);
  });
});

describe('Seerr networks endpoints', () => {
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

  async function setup(failNetwork?: string, failStudio?: string): Promise<{ app: FastifyInstance; cookie: string }> {
    const { client } = makeClient(failNetwork, failStudio);
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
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
    app = await buildApp({ config, db, seerr: client, logger: false });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('lists networks with duotone logos', async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/networks',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = SeerrNetworksResponseSchema.parse(res.json());
    expect(body.configured).toBe(true);
    expect(body.networks).toHaveLength(20);
    const netflix = body.networks.find((n) => n.id === 213);
    expect(netflix?.name).toBe('Net 213');
    expect(netflix?.logoUrl).toBe(
      'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/logo213.png',
    );
  });

  it('falls back to a null logo and the hardcoded name when a lookup fails', async () => {
    const ctx = await setup('49');
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/networks',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = SeerrNetworksResponseSchema.parse(res.json());
    expect(body.networks).toHaveLength(20);
    expect(body.networks.find((n) => n.id === 49)).toEqual({ id: 49, name: 'HBO', logoUrl: null });
    expect(body.networks.find((n) => n.id === 213)?.logoUrl).not.toBeNull();
  });

  it('pages a network feed', async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/network/213?page=3',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = SeerrNetworkMediaResponseSchema.parse(res.json());
    expect(body.page).toBe(3);
    expect(body.totalPages).toBe(7);
    expect(body.network.id).toBe(213);
    expect(body.network.logoUrl).toContain('/logo213.png');
    expect(body.results[0]?.mediaType).toBe('tv');
  });

  it('returns 404 for ids outside the allowlist and 400 for out-of-range pages', async () => {
    const ctx = await setup();
    const unknown = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/network/999999',
      headers: { cookie: ctx.cookie },
    });
    expect(unknown.statusCode).toBe(404);
    const badPage = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/network/213?page=501',
      headers: { cookie: ctx.cookie },
    });
    expect(badPage.statusCode).toBe(400);
  });

  it('requires authentication', async () => {
    const ctx = await setup();
    const list = await ctx.app.inject({ method: 'GET', url: '/api/requests/media/networks' });
    const feed = await ctx.app.inject({ method: 'GET', url: '/api/requests/media/network/213' });
    expect(list.statusCode).toBe(401);
    expect(feed.statusCode).toBe(401);
  });
});

describe('Seerr studios endpoints', () => {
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

  async function setup(failStudio?: string): Promise<{ app: FastifyInstance; cookie: string }> {
    const { client } = makeClient(undefined, failStudio);
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55502',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({ config, db, seerr: client, logger: false });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('lists studios with logos and a null logo when TMDB has none', async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/studios',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = SeerrStudiosResponseSchema.parse(res.json());
    expect(body.configured).toBe(true);
    expect(body.studios.length).toBeGreaterThanOrEqual(20);
    expect(body.studios.map((s) => s.id)).toEqual(expect.arrayContaining([420, 3, 41077]));
    const marvel = body.studios.find((s) => s.id === 420);
    expect(marvel?.name).toBe('Studio 420');
    expect(marvel?.logoUrl).toBe(
      'https://image.tmdb.org/t/p/w780_filter(duotone,ffffff,bababa)/slogo420.png',
    );
    expect(body.studios.find((s) => s.id === 3)).toEqual({ id: 3, name: 'Pixar Animation', logoUrl: null });
  });

  it('falls back to the hardcoded name and null logo when a lookup fails', async () => {
    const ctx = await setup('41077');
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/studios',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = SeerrStudiosResponseSchema.parse(res.json());
    expect(body.studios.find((s) => s.id === 41077)).toEqual({ id: 41077, name: 'A24', logoUrl: null });
    expect(body.studios.find((s) => s.id === 420)?.logoUrl).not.toBeNull();
  });

  it('pages a studio feed as movies', async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/studio/420?page=2',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = SeerrStudioMediaResponseSchema.parse(res.json());
    expect(body.page).toBe(2);
    expect(body.totalPages).toBe(4);
    expect(body.studio.id).toBe(420);
    expect(body.studio.logoUrl).toContain('/slogo420.png');
    expect(body.results[0]?.mediaType).toBe('movie');
  });

  it('returns 404 for ids outside the allowlist (including network ids) and 400 for bad pages', async () => {
    const ctx = await setup();
    for (const id of ['999999', '213', 'abc']) {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/requests/media/studio/${id}`,
        headers: { cookie: ctx.cookie },
      });
      expect(res.statusCode).toBe(404);
    }
    const badPage = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/studio/420?page=501',
      headers: { cookie: ctx.cookie },
    });
    expect(badPage.statusCode).toBe(400);
  });

  it('requires authentication', async () => {
    const ctx = await setup();
    const list = await ctx.app.inject({ method: 'GET', url: '/api/requests/media/studios' });
    const feed = await ctx.app.inject({ method: 'GET', url: '/api/requests/media/studio/420' });
    expect(list.statusCode).toBe(401);
    expect(feed.statusCode).toBe(401);
  });
});
