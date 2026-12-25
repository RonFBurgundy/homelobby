import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('TrackSeerr artist shows, calendar files and store links', () => {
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

  async function setup(trackseerrFetch: typeof fetch): Promise<{ cookie: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55601',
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
    return { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  const json = (body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  it('maps artist shows from TrackSeerr', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/concerts/artist');
      expect(url.searchParams.get('name')).toBe('Beck');
      return json({
        items: [
          { id: 'evt-1', name: 'Beck Live', artist_name: 'Beck', city: 'Austin', distance_km: 12.5 },
          { id: '', name: 'dropped' },
        ],
      });
    });
    const { cookie } = await setup(f);
    const res = await app!.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/artist?name=%20Beck%20',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ items: { id: string; artistName: string; distanceKm: number }[] }>();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ id: 'evt-1', artistName: 'Beck', distanceKm: 12.5 });
  });

  it('proxies ics with safe headers', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      expect(new URL(String(input)).pathname).toBe('/api/concerts/evt%3A1.x/calendar.ics');
      return new Response('BEGIN:VCALENDAR\nEND:VCALENDAR', {
        status: 200,
        headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
      });
    });
    const { cookie } = await setup(f);
    const res = await app!.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/evt:1.x/calendar.ics',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      "attachment; filename=\"evt_1_x.ics\"; filename*=UTF-8''evt_1_x.ics",
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toContain('BEGIN:VCALENDAR');
  });

  it('rejects traversal ids and keeps dots out of the filename', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response('BEGIN:VCALENDAR', { status: 200, headers: { 'Content-Type': 'text/calendar' } }),
    );
    const { cookie } = await setup(f);
    const traversal = await app!.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/..%2Fevil/calendar.ics',
      headers: { cookie },
    });
    expect([400, 404]).toContain(traversal.statusCode);
    expect(f).not.toHaveBeenCalled();
    const dots = await app!.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/..evil/calendar.ics',
      headers: { cookie },
    });
    expect(dots.statusCode).toBe(200);
    expect(dots.headers['content-disposition']).toBe(
      "attachment; filename=\"evil.ics\"; filename*=UTF-8''evil.ics",
    );
  });

  it('returns 502 for non-calendar or oversized upstream bodies', async () => {
    const wrongType = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    const { cookie } = await setup(wrongType);
    const res = await app!.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/evt-1/calendar.ics',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(502);
    await app!.close();
    db!.close();
    app = undefined;
    db = undefined;

    const big = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response('x'.repeat(256 * 1024 + 1), {
          status: 200,
          headers: { 'Content-Type': 'text/calendar' },
        }),
    );
    const second = await setup(big);
    const res2 = await app!.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/evt-1/calendar.ics',
      headers: { cookie: second.cookie },
    });
    expect(res2.statusCode).toBe(502);
  });

  it('drops non-https store links', async () => {
    const f = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/store-links');
      expect(url.searchParams.get('artist')).toBe('Beck');
      expect(url.searchParams.get('album')).toBe('Odelay');
      return json({
        links: [
          { store: 'Bandcamp', label: 'Bandcamp', url: 'https://bandcamp.com/x', kind: 'direct' },
          { store: 'Evil', label: 'Evil', url: 'http://evil.example/x', kind: 'direct' },
          { store: 'JS', label: 'JS', url: 'javascript:alert(1)', kind: 'search' },
          { store: 'Amazon', label: 'Amazon', url: 'https://amazon.com/s?k=beck', kind: 'search' },
        ],
      });
    });
    const { cookie } = await setup(f);
    const res = await app!.inject({
      method: 'GET',
      url: '/api/requests/music/store-links?artist=Beck&album=Odelay',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const links = res.json<{ links: { store: string; kind: string }[] }>().links;
    expect(links.map((l) => l.store)).toEqual(['Bandcamp', 'Amazon']);
  });

  it('maps listen links and forwards release group and artist ids', async () => {
    const rg = '6b3f9f0e-1d2c-4a5b-8c7d-0123456789ab';
    const f = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      expect(url.searchParams.get('release_group_mbid')).toBe(rg);
      expect(url.searchParams.get('artist_mbid')).toBe(rg);
      expect(url.searchParams.has('artist')).toBe(false);
      return json({
        links: [
          { store: 'Spotify', label: 'Listen on Spotify', url: 'https://open.spotify.com/x', kind: 'direct', listen: true },
          { store: 'Bandcamp', label: 'Bandcamp', url: 'https://bandcamp.com/x', kind: 'direct' },
        ],
      });
    });
    const { cookie } = await setup(f);
    const res = await app!.inject({
      method: 'GET',
      url: `/api/requests/music/store-links?releaseGroupMbid=${rg}&artistMbid=${rg}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ links: { store: string; listen: boolean }[] }>().links.map((l) => [l.store, l.listen])).toEqual([
      ['Spotify', true],
      ['Bandcamp', false],
    ]);
  });

  it('rejects non-UUID release group and artist ids', async () => {
    const f = vi.fn<typeof fetch>();
    const { cookie } = await setup(f);
    for (const q of ['releaseGroupMbid=nope&artist=Beck', 'artistMbid=1234&artist=Beck']) {
      const res = await app!.inject({
        method: 'GET',
        url: `/api/requests/music/store-links?${q}`,
        headers: { cookie },
      });
      expect(res.statusCode, q).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects bad params with 400', async () => {
    const f = vi.fn<typeof fetch>();
    const { cookie } = await setup(f);
    for (const url of [
      '/api/requests/music/concerts/artist',
      '/api/requests/music/concerts/artist?name=%20%20',
      `/api/requests/music/concerts/artist?name=${'a'.repeat(201)}`,
      '/api/requests/music/store-links',
      `/api/requests/music/store-links?artist=${'a'.repeat(301)}`,
      `/api/requests/music/concerts/${'a'.repeat(121)}/calendar.ics`,
      '/api/requests/music/concerts/bad%20id/calendar.ics',
    ]) {
      const res = await app!.inject({ method: 'GET', url, headers: { cookie } });
      // Fastify rejects over-long path params itself (414) before the handler's 400.
      expect([400, 414], url).toContain(res.statusCode);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    const f = vi.fn<typeof fetch>();
    await setup(f);
    for (const url of [
      '/api/requests/music/concerts/artist?name=Beck',
      '/api/requests/music/concerts/evt-1/calendar.ics',
      '/api/requests/music/store-links?artist=Beck',
    ]) {
      const res = await app!.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
    expect(f).not.toHaveBeenCalled();
  });
});
