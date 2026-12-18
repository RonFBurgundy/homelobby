import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { BookDiscoverResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createBookDiscoverClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

type BookDiscoverLogger = NonNullable<Parameters<typeof createBookDiscoverClient>[0]['logger']>;

describe('Books & Audiobooks Discover provider and route', () => {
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
    readonly hardcoverApiToken?: string;
    readonly shelfmarkUrl?: string;
    readonly fetchImpl?: typeof fetch;
    readonly logger?: BookDiscoverLogger;
  }): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      HARDCOVER_API_TOKEN: opts.hardcoverApiToken ?? '',
      SHELFMARK_URL: opts.shelfmarkUrl ?? '',
      CALIBRE_WEB_URL: 'http://calibre.test',
      CALIBRE_WEB_USERNAME: 'reader',
      CALIBRE_WEB_PASSWORD: 'secret',
    });

    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55509',
      username: 'discover-reader',
      email: 'discover-reader@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      bookDiscover: createBookDiscoverClient({
        config,
        fetchImpl: opts.fetchImpl,
        logger: opts.logger,
      }),
      logger: false,
    });

    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    };
  }

  it('requires authentication on GET /api/requests/books/discover', async () => {
    const { app: testApp } = await setupApp({});
    const res = await testApp.inject({
      method: 'GET',
      url: '/api/requests/books/discover',
    });

    expect(res.statusCode).toBe(401);
  });

  it('uses Open Library zero-config fallback with normalized rows and cover URLs', async () => {
    const seenUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      seenUrls.push(url);

      if (url.includes('/trending/weekly.json')) {
        return new Response(
          JSON.stringify({
            works: [
              {
                key: '/works/OL1W',
                title: 'Project Hail Mary',
                author_name: ['Andy Weir'],
                first_publish_year: 2021,
                cover_i: 1052341,
                isbn: ['9780593135204'],
                ratings_average: 4.5,
              },
              {
                key: '/works/OL1W-DUP',
                title: '  project   hail mary ',
                author_name: ['Andy Weir'],
                first_publish_year: 2021,
                cover_i: 999999,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/subjects/science_fiction.json')) {
        return new Response(
          JSON.stringify({
            works: [
              {
                key: '/works/OL2W',
                title: 'Dune',
                authors: [{ name: 'Frank Herbert' }],
                first_publish_year: 1965,
                cover_id: 240727,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/subjects/mystery_and_detective_stories.json')) {
        return new Response(
          JSON.stringify({
            works: [
              {
                key: '/works/OL3W',
                title: 'And Then There Were None',
                authors: [{ name: 'Agatha Christie' }],
                first_publish_year: 1939,
                cover_id: 8231990,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    });

    const { app: testApp, cookieHeader } = await setupApp({
      fetchImpl: fetchMock,
      shelfmarkUrl: '',
    });

    const res = await testApp.inject({
      method: 'GET',
      url: '/api/requests/books/discover',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const parsed = BookDiscoverResponseSchema.parse(res.json());
    expect(parsed.configured).toBe(true);
    expect(parsed.provider).toBe('openlibrary');
    expect(parsed.canRequest).toBe(false);
    expect(parsed.rows.map((r) => r.title)).toEqual([
      'Trending Books',
      'Sci-Fi & Fantasy',
      'Mystery & Thriller',
    ]);

    expect(parsed.rows[0]?.items).toHaveLength(1);
    expect(parsed.rows[0]?.items[0]).toMatchObject({
      id: 'openlibrary:/works/OL1W',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      year: 2021,
      coverUrl: 'https://covers.openlibrary.org/b/id/1052341-L.jpg',
      isbn: '9780593135204',
      rating: 4.5,
      provider: 'openlibrary',
    });
    expect(parsed.rows[1]?.items[0]?.coverUrl).toBe(
      'https://covers.openlibrary.org/b/id/240727-L.jpg',
    );
    expect(parsed.rows[2]?.items[0]?.coverUrl).toBe(
      'https://covers.openlibrary.org/b/id/8231990-L.jpg',
    );
    expect(seenUrls).toHaveLength(3);
  });

  it('queries Hardcover GraphQL when token is set and caches subsequent calls', async () => {
    const seenHeaders: Array<HeadersInit | undefined> = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      seenHeaders.push(init?.headers);
      return new Response(
        JSON.stringify({
          data: {
            trending: [
              {
                id: 101,
                title: 'The Three-Body Problem',
                description: 'First contact in China.',
                release_year: 2008,
                rating: 4.3,
                image: { url: 'https://assets.hardcover.app/three-body.jpg' },
                contributions: [{ author: { name: 'Cixin Liu' } }],
                editions: [{ isbn_13: '9780765377067', isbn_10: '0765377063' }],
                book_series: [{ position: 1, series: { name: "Remembrance of Earth's Past" } }],
              },
            ],
            new_releases: [
              {
                id: 102,
                title: 'Wind and Truth',
                description: 'Fifth Stormlight book.',
                release_year: 2024,
                rating: 4.6,
                image: { url: 'https://assets.hardcover.app/wind-and-truth.jpg' },
                contributions: [{ author: { name: 'Brandon Sanderson' } }],
                editions: [{ isbn_13: '9781250319180' }],
                book_series: [{ position: 5, series: { name: 'The Stormlight Archive' } }],
              },
            ],
            scifi_fantasy: [
              {
                id: 103,
                title: 'Hyperion',
                release_year: 1989,
                image: { url: 'https://assets.hardcover.app/hyperion.jpg' },
                contributions: [{ author: { name: 'Dan Simmons' } }],
              },
            ],
            mystery_thriller: [
              {
                id: 104,
                title: 'Gone Girl',
                release_year: 2012,
                image: { url: 'https://assets.hardcover.app/gone-girl.jpg' },
                contributions: [{ author: { name: 'Gillian Flynn' } }],
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const { app: testApp, cookieHeader } = await setupApp({
      hardcoverApiToken: 'hc-secret-token-123',
      shelfmarkUrl: 'http://192.168.1.11:8084',
      fetchImpl: fetchMock,
    });

    const firstRes = await testApp.inject({
      method: 'GET',
      url: '/api/requests/books/discover',
      headers: { cookie: cookieHeader },
    });
    expect(firstRes.statusCode).toBe(200);
    const firstParsed = BookDiscoverResponseSchema.parse(firstRes.json());
    expect(firstParsed.configured).toBe(true);
    expect(firstParsed.provider).toBe('hardcover');
    expect(firstParsed.canRequest).toBe(true);
    expect(firstParsed.rows.map((r) => r.key)).toEqual([
      'trending',
      'new_releases',
      'scifi_fantasy',
      'mystery_thriller',
    ]);
    expect(firstParsed.rows[0]?.items[0]).toMatchObject({
      id: 'hardcover:101',
      title: 'The Three-Body Problem',
      authors: ['Cixin Liu'],
      year: 2008,
      coverUrl: 'https://assets.hardcover.app/three-body.jpg',
      isbn: '9780765377067',
      seriesName: "Remembrance of Earth's Past",
      seriesPosition: 1,
      provider: 'hardcover',
    });

    // Second call should hit the 30-minute in-memory cache with zero additional upstream fetches
    const secondRes = await testApp.inject({
      method: 'GET',
      url: '/api/requests/books/discover',
      headers: { cookie: cookieHeader },
    });
    expect(secondRes.statusCode).toBe(200);
    expect(secondRes.json()).toEqual(firstParsed);
    // One book query plus one separate audiobook query; second route call is served from cache.
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const authHeader = (seenHeaders[0] as Record<string, string>)?.Authorization;
    expect(authHeader).toBe('Bearer hc-secret-token-123');
  });

  it('falls back to Open Library when Hardcover returns 500 and never logs the token', async () => {
    const loggedMessages: string[] = [];
    const logger: BookDiscoverLogger = {
      warn: (obj, msg) => {
        loggedMessages.push(`${msg} ${JSON.stringify(obj)}`);
      },
    };

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('api.hardcover.app')) {
        return new Response('Internal Server Error', { status: 500 });
      }

      if (url.includes('/trending/weekly.json')) {
        return new Response(
          JSON.stringify({
            works: [
              {
                key: '/works/OL99W',
                title: 'Foundation',
                author_name: ['Isaac Asimov'],
                first_publish_year: 1951,
                cover_i: 555111,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ works: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const secretToken = 'super-secret-hardcover-token-xyz';
    const { app: testApp, cookieHeader } = await setupApp({
      hardcoverApiToken: `Bearer ${secretToken}`,
      fetchImpl: fetchMock,
      logger,
    });

    const res = await testApp.inject({
      method: 'GET',
      url: '/api/requests/books/discover',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const parsed = BookDiscoverResponseSchema.parse(res.json());
    expect(parsed.provider).toBe('openlibrary');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.items[0]?.title).toBe('Foundation');

    expect(loggedMessages.length).toBeGreaterThan(0);
    for (const entry of loggedMessages) {
      expect(entry).not.toContain(secretToken);
    }
  });
});
