import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { RecentRequestsResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createBookRequest } from '../db/bookRequests.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  buildRecentFeed,
  createRequestSourceRegistry,
  type RequestSource,
  type RequestSourceRegistry,
  type SourceRecentRequestItem,
} from '../services/requests/index.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function seerrFetch(): typeof fetch {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v1/request') {
      return new Response(
        JSON.stringify({
          pageInfo: { results: 1 },
          results: [
            {
              id: 21,
              status: 1,
              is4k: false,
              createdAt: '2025-12-15T01:00:00.000Z',
              requestedBy: { displayName: 'bob', plexId: '55502' },
              media: {
                mediaType: 'tv',
                tmdbId: 1399,
                name: 'Game of Thrones',
                posterPath: '/got.jpg',
                firstAirDate: '2011-04-17',
                status: 3,
              },
            },
          ],
        }),
        { status: 200, headers: JSON_HEADERS },
      );
    }
    return new Response('{}', { status: 404 });
  });
}

function trackseerrFetch(): typeof fetch {
  const track = (id: string, at: string, cover: string | null): Record<string, unknown> => ({
    id,
    user_id: '55501',
    item_type: 'track',
    title: `Track ${id}`,
    artist: 'Artist',
    status: 'pending',
    cover_url: cover,
    trigger: 'playlist',
    trigger_ref: 'p1',
    trigger_label: 'Cottagecore Mix',
    created_at: at,
  });
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/users/me') {
      // The Home Lobby admin in these tests is also a TrackSeerr admin.
      return new Response(JSON.stringify({ is_admin: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.pathname === '/api/requests') {
      return new Response(
        JSON.stringify({
          requests: [
            track('t1', '2025-12-15T04:00:00.000Z', 'https://img.example.com/t1.jpg'),
            track('t2', '2025-12-15T05:00:00.000Z', null),
            {
              id: 'm10',
              user_id: '55501',
              item_type: 'album',
              title: 'Random Access Memories',
              artist: 'Daft Punk',
              status: 'available',
              created_at: '2025-12-15T02:00:00.000Z',
            },
            {
              id: 'm11',
              user_id: '55502',
              item_type: 'artist',
              title: 'Boards of Canada',
              artist: '',
              status: 'pending',
              created_at: '2025-12-15T03:00:00.000Z',
            },
          ],
        }),
        { status: 200, headers: JSON_HEADERS },
      );
    }
    if (url.pathname === '/api/playlists') {
      return new Response(
        JSON.stringify([{ id: 'p1', name: 'Cottagecore Mix', poster_url: 'https://img.example.com/pl.jpg' }]),
        { status: 200, headers: JSON_HEADERS },
      );
    }
    return new Response('{}', { status: 404 });
  });
}

type FakeSource = RequestSource & { listRecent: ReturnType<typeof vi.fn> };

function item(id: string, createdAt: string): SourceRecentRequestItem {
  return {
    id,
    domain: 'media',
    mediaType: 'movie',
    externalId: id,
    title: id,
    subtitle: null,
    imageUrl: null,
    status: 'pending',
    requestedBy: 'alice',
    createdAt,
    group: null,
    book: null,
  };
}

function fake(
  id: string,
  domain: string,
  items: SourceRecentRequestItem[] = [],
  mediaTypes: readonly string[] = ['movie'],
): FakeSource {
  return {
    id,
    label: id,
    domain,
    mediaTypes,
    nativeInbox: false,
    isConfigured: () => true,
    listRecent: vi.fn().mockResolvedValue(items),
  };
}

describe('request source registry', () => {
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

  async function setup(extra: { requestSources?: RequestSourceRegistry } = {}) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const mk = (plexUserId: string, username: string, role: 'user' | 'admin') =>
      upsertUser(db as Database.Database, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role,
      });
    const alice = mk('55501', 'alice', 'user');
    const bob = mk('55502', 'bob', 'user');
    const admin = mk('55599', 'alice', 'admin');
    const cookie = (id: number): string =>
      `${SESSION_COOKIE_NAME}=${createSession(db as Database.Database, { userId: id, ttlDays: 7 }, config.sessionSecret).rawToken}`;
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: seerrFetch() }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: trackseerrFetch() }),
      logger: false,
      ...extra,
    });
    const bookReq = (user: typeof bob, title: string): void => {
      createBookRequest(db as Database.Database, user, {
        kind: 'ebook',
        externalId: `OL-${title}`,
        title,
        authors: ['William Gibson'],
        publishYear: 1984,
        isbn: null,
        coverUrl: null,
        provider: null,
        seriesName: null,
        seriesPosition: null,
        sourceUrl: null,
        note: '',
      });
    };
    bookReq(bob, 'Neuromancer');
    return { app, alice: cookie(alice.id), admin: cookie(admin.id) };
  }

  it('keeps the three-source response identical (snapshot)', async () => {
    const { app: server, admin } = await setup();
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: admin },
    });
    expect(res.statusCode).toBe(200);
    const body = RecentRequestsResponseSchema.parse(res.json());
    // createdAt of the book is "now"; pin it so the snapshot is deterministic.
    const normalised = body.items.map((i) => (i.domain === 'books' ? { ...i, createdAt: 'NOW' } : i));
    expect(JSON.stringify(normalised, null, 2)).toMatchSnapshot();
  });
  describe('registry', () => {
    it('validates slugs and rejects duplicates', () => {
      const registry = createRequestSourceRegistry();
      registry.register(fake('one', 'media'));
      expect(() => registry.register(fake('one', 'media'))).toThrow(/already registered/);
      expect(() => registry.register(fake('Bad Id', 'media'))).toThrow(/Invalid request source id/);
      expect(() => registry.register(fake('two', 'Bad Domain'))).toThrow(/Invalid request source domain/);
      expect(registry.get('one')?.id).toBe('one');
      expect(registry.list()).toHaveLength(1);
    });

    it('allows many sources per domain', () => {
      const registry = createRequestSourceRegistry();
      registry.register(fake('a', 'media'));
      registry.register(fake('b', 'media'));
      registry.register(fake('c', 'music'));
      expect(registry.forDomain('media').map((s) => s.id)).toEqual(['a', 'b']);
    });
  });

  describe('buildRecentFeed', () => {
    const viewer = {
      id: 1,
      plexUserId: '1',
      authProvider: 'plex',
      subject: null,
      username: 'alice',
      email: 'a@example.com',
      thumb: null,
      role: 'user' as const,
    };
    const log = { warn: vi.fn() };

    it('merges two sources sharing a domain', async () => {
      const registry = createRequestSourceRegistry();
      registry.register(fake('a', 'media', [item('a:1', '2025-01-01T00:00:00.000Z')]));
      registry.register(fake('b', 'media', [item('b:1', '2025-01-02T00:00:00.000Z')]));
      const items = await buildRecentFeed(registry, { viewer, isAdmin: false, log });
      expect(items.map((i) => i.id)).toEqual(['b:1', 'a:1']);
    });

    it('stamps each item with the id of the source that produced it', async () => {
      const registry = createRequestSourceRegistry();
      registry.register(fake('a', 'media', [item('a:1', '2025-01-01T00:00:00.000Z')]));
      registry.register(fake('b', 'media', [item('b:1', '2025-01-02T00:00:00.000Z')]));
      const items = await buildRecentFeed(registry, { viewer, isAdmin: false, log });
      expect(items.map((i) => [i.id, i.sourceId])).toEqual([
        ['b:1', 'b'],
        ['a:1', 'a'],
      ]);
    });

    it('calls only sources matching the domain filter', async () => {
      const registry = createRequestSourceRegistry();
      const media = fake('a', 'media', [item('a:1', '2025-01-01T00:00:00.000Z')]);
      const music = fake('c', 'music', [item('c:1', '2025-01-01T00:00:00.000Z')]);
      registry.register(media);
      registry.register(music);
      const items = await buildRecentFeed(registry, { viewer, isAdmin: false, domain: 'music', log });
      expect(items.map((i) => i.id)).toEqual(['c:1']);
      expect(media.listRecent).not.toHaveBeenCalled();
    });

    it('skips sources whose mediaTypes exclude the media type filter', async () => {
      const registry = createRequestSourceRegistry();
      const movies = fake('a', 'media', [item('a:1', '2025-01-01T00:00:00.000Z')], ['movie']);
      const shows = fake('b', 'media', [{ ...item('b:1', '2025-01-01T00:00:00.000Z'), mediaType: 'tv' }], ['tv']);
      registry.register(movies);
      registry.register(shows);
      const items = await buildRecentFeed(registry, { viewer, isAdmin: false, mediaType: 'tv', log });
      expect(items.map((i) => i.id)).toEqual(['b:1']);
      expect(movies.listRecent).not.toHaveBeenCalled();
    });

    it('logs and skips a rejecting source', async () => {
      const registry = createRequestSourceRegistry();
      registry.register({
        ...fake('bad', 'media'),
        listRecent: vi.fn().mockRejectedValue(new Error('upstream down')),
      });
      registry.register(fake('ok', 'media', [item('ok:1', '2025-01-01T00:00:00.000Z')]));
      const items = await buildRecentFeed(registry, { viewer, isAdmin: false, log });
      expect(items.map((i) => i.id)).toEqual(['ok:1']);
      expect(log.warn).toHaveBeenCalledWith(
        { source: 'bad', err: 'upstream down' },
        expect.any(String),
      );
    });

    it('skips unconfigured sources', async () => {
      const registry = createRequestSourceRegistry();
      const off = { ...fake('off', 'media', [item('off:1', '2025-01-01T00:00:00.000Z')]), isConfigured: () => false };
      registry.register(off);
      expect(await buildRecentFeed(registry, { viewer, isAdmin: false, log })).toEqual([]);
      expect(off.listRecent).not.toHaveBeenCalled();
    });
  });

  it('serves a fakeflix source registered via BuildAppOptions with no core edits', async () => {
    const registry = createRequestSourceRegistry();
    registry.register(
      fake(
        'fakeflix',
        'streaming',
        [{ ...item('fakeflix:9', '2030-01-01T00:00:00.000Z'), domain: 'streaming', mediaType: 'series', title: 'Fake Show' }],
        ['series'],
      ),
    );
    const { app: server, alice } = await setup({ requestSources: registry });
    const res = await server.inject({
      method: 'GET',
      url: '/api/requests/recent',
      headers: { cookie: alice },
    });
    expect(res.statusCode).toBe(200);
    const body = RecentRequestsResponseSchema.parse(res.json());
    expect(body.items.map((i) => i.id)).toEqual(['fakeflix:9']);
    expect(body.items[0]?.domain).toBe('streaming');

    const filtered = await server.inject({
      method: 'GET',
      url: '/api/requests/recent?domain=streaming&mediaType=series',
      headers: { cookie: alice },
    });
    expect(RecentRequestsResponseSchema.parse(filtered.json()).items).toHaveLength(1);
  });
});
