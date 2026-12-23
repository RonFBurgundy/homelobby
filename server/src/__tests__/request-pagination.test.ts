import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  BookRequestsListResponseSchema,
  MusicRequestsListResponseSchema,
  SeerrRequestsListResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createBookRequest } from '../db/bookRequests.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Paginated My Requests routes', () => {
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

  async function setup(opts: {
    readonly seerrFetch?: typeof fetch;
    readonly trackseerrFetch?: typeof fetch;
  }): Promise<{
    cookie: string;
    otherCookie: string;
    db: Database.Database;
    app: FastifyInstance;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const bob = upsertUser(db, {
      plexUserId: '55502',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });
    const aliceSession = createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret);
    const bobSession = createSession(db, { userId: bob.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: opts.seerrFetch }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      logger: false,
    });
    return {
      app,
      db,
      cookie: `${SESSION_COOKIE_NAME}=${aliceSession.rawToken}`,
      otherCookie: `${SESSION_COOKIE_NAME}=${bobSession.rawToken}`,
    };
  }

  function musicRows(count: number, userId = '55501'): unknown[] {
    return Array.from({ length: count }, (_, i) => ({
      id: `m${i}`,
      user_id: userId,
      item_type: 'album',
      title: `Album ${i}`,
      artist: 'Artist',
      status: 'pending',
      created_at: '2026-12-01T00:00:00Z',
    }));
  }

  describe('music', () => {
    it('forwards page and page_size upstream and computes hasMore from total', async () => {
      const urls: URL[] = [];
      const trackseerrFetch = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        urls.push(url);
        return json({ requests: musicRows(20), count: 20, total: 45, page: 2, page_size: 20 });
      });
      const ctx = await setup({ trackseerrFetch });
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/music/requests?page=2&pageSize=20',
        headers: { cookie: ctx.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = MusicRequestsListResponseSchema.parse(res.json());
      expect(body.requests).toHaveLength(20);
      expect(body.total).toBe(45);
      expect(body.hasMore).toBe(true);
      const upstream = urls.find((u) => u.pathname === '/api/requests');
      expect(upstream?.searchParams.get('page')).toBe('2');
      expect(upstream?.searchParams.get('page_size')).toBe('20');
    });

    it('reports hasMore false on the last page', async () => {
      const trackseerrFetch = vi.fn<typeof fetch>(async () =>
        json({ requests: musicRows(5), count: 5, total: 45, page: 3, page_size: 20 }),
      );
      const ctx = await setup({ trackseerrFetch });
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/music/requests?page=3&pageSize=20',
        headers: { cookie: ctx.cookie },
      });
      expect(MusicRequestsListResponseSchema.parse(res.json()).hasMore).toBe(false);
    });

    it('falls back to a full-page heuristic when upstream omits total', async () => {
      const trackseerrFetch = vi.fn<typeof fetch>(async () => json({ requests: musicRows(20) }));
      const ctx = await setup({ trackseerrFetch });
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/music/requests?page=1&pageSize=20',
        headers: { cookie: ctx.cookie },
      });
      const body = MusicRequestsListResponseSchema.parse(res.json());
      expect(body.total).toBeNull();
      expect(body.hasMore).toBe(true);
    });

    it('sends no page params upstream when none are supplied', async () => {
      const urls: URL[] = [];
      const trackseerrFetch = vi.fn<typeof fetch>(async (input) => {
        urls.push(new URL(String(input)));
        return json({ requests: musicRows(3) });
      });
      const ctx = await setup({ trackseerrFetch });
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/music/requests',
        headers: { cookie: ctx.cookie },
      });
      const body = MusicRequestsListResponseSchema.parse(res.json());
      expect(body.hasMore).toBe(false);
      expect(body.requests).toHaveLength(3);
      const upstream = urls.find((u) => u.pathname === '/api/requests');
      expect(upstream?.searchParams.has('page')).toBe(false);
      expect(upstream?.searchParams.has('page_size')).toBe(false);
    });

    it('ignores invalid values and clamps oversized pageSize', async () => {
      const urls: URL[] = [];
      const trackseerrFetch = vi.fn<typeof fetch>(async (input) => {
        urls.push(new URL(String(input)));
        return json({ requests: [], total: 0 });
      });
      const ctx = await setup({ trackseerrFetch });
      await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/music/requests?pageSize=abc&page=-1',
        headers: { cookie: ctx.cookie },
      });
      await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/music/requests?pageSize=1000&page=0',
        headers: { cookie: ctx.cookie },
      });
      const upstream = urls.filter((u) => u.pathname === '/api/requests');
      expect(upstream[0]?.searchParams.get('page')).toBe('1');
      expect(upstream[0]?.searchParams.get('page_size')).toBe('20');
      expect(upstream[1]?.searchParams.get('page')).toBe('1');
      expect(upstream[1]?.searchParams.get('page_size')).toBe('100');
    });
  });

  describe('books', () => {
    function seedBooks(database: Database.Database, userId: number, count: number): void {
      const user = {
        id: userId,
        plexUserId: userId === 1 ? '55501' : '55502',
        authProvider: 'plex',
        subject: null,
        username: userId === 1 ? 'alice' : 'bob',
        email: null,
        thumb: null,
        role: 'user' as const,
      };
      for (let i = 0; i < count; i += 1) {
        createBookRequest(database, user, {
          kind: 'ebook',
          externalId: null,
          title: `Book ${userId}-${i}`,
          authors: ['Author'],
          publishYear: null,
          isbn: null,
          coverUrl: null,
          provider: null,
          seriesName: null,
          seriesPosition: null,
          sourceUrl: null,
          note: '',
        });
      }
    }

    it('pages 20 at a time with hasMore and isolates users', async () => {
      const ctx = await setup({});
      seedBooks(ctx.db, 1, 25);
      seedBooks(ctx.db, 2, 3);

      const first = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/books?limit=20&offset=0',
        headers: { cookie: ctx.cookie },
      });
      const firstBody = BookRequestsListResponseSchema.parse(first.json());
      expect(firstBody.requests).toHaveLength(20);
      expect(firstBody.hasMore).toBe(true);

      const second = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/books?limit=20&offset=20',
        headers: { cookie: ctx.cookie },
      });
      const secondBody = BookRequestsListResponseSchema.parse(second.json());
      expect(secondBody.requests).toHaveLength(5);
      expect(secondBody.hasMore).toBe(false);

      const ids = new Set([...firstBody.requests, ...secondBody.requests].map((r) => r.id));
      expect(ids.size).toBe(25);

      const other = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/books?limit=20',
        headers: { cookie: ctx.otherCookie },
      });
      const otherBody = BookRequestsListResponseSchema.parse(other.json());
      expect(otherBody.requests).toHaveLength(3);
      expect(otherBody.requests.every((r) => r.title.startsWith('Book 2-'))).toBe(true);
      expect(otherBody.hasMore).toBe(false);
    });

    it('defaults to 20 when only offset is present and clamps limit to 100', async () => {
      const ctx = await setup({});
      seedBooks(ctx.db, 1, 130);

      const offsetOnly = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/books?offset=0',
        headers: { cookie: ctx.cookie },
      });
      expect(BookRequestsListResponseSchema.parse(offsetOnly.json()).requests).toHaveLength(20);

      const huge = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/books?limit=1000',
        headers: { cookie: ctx.cookie },
      });
      const hugeBody = BookRequestsListResponseSchema.parse(huge.json());
      expect(hugeBody.requests).toHaveLength(100);
      expect(hugeBody.hasMore).toBe(true);

      const bad = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/books?limit=abc&offset=-5',
        headers: { cookie: ctx.cookie },
      });
      expect(bad.statusCode).toBe(200);
      expect(BookRequestsListResponseSchema.parse(bad.json()).requests).toHaveLength(20);
    });

    it('keeps the unpaged behaviour when no params are present', async () => {
      const ctx = await setup({});
      seedBooks(ctx.db, 1, 25);
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/books',
        headers: { cookie: ctx.cookie },
      });
      const body = BookRequestsListResponseSchema.parse(res.json());
      expect(body.requests).toHaveLength(25);
      expect(body.hasMore).toBe(false);
    });
  });

  describe('seerr', () => {
    function seerrFetchWithTotal(total: number, urls: URL[], rawCount = 0): typeof fetch {
      return vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        urls.push(url);
        if (url.pathname === '/api/v1/user') {
          return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
        }
        if (url.pathname === '/api/v1/request') {
          return json({
            pageInfo: { results: total },
            results: Array.from({ length: rawCount }, (_, n) => ({ id: n + 1 })),
          });
        }
        return new Response('Not found', { status: 404 });
      });
    }

    it('computes hasMore from totalResults and skip', async () => {
      const urls: URL[] = [];
      const ctx = await setup({ seerrFetch: seerrFetchWithTotal(45, urls, 20) });

      const first = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/media/requests?take=20&skip=0',
        headers: { cookie: ctx.cookie },
      });
      const firstBody = SeerrRequestsListResponseSchema.parse(first.json());
      expect(firstBody.totalResults).toBe(45);
      expect(firstBody.hasMore).toBe(true);

      const upstream = urls.find((u) => u.pathname === '/api/v1/request');
      expect(upstream?.searchParams.get('take')).toBe('20');
      expect(upstream?.searchParams.get('skip')).toBe('0');
      expect(upstream?.searchParams.get('requestedBy')).toBe('7');
    });

    it('reports hasMore false once the total is covered', async () => {
      const ctx = await setup({ seerrFetch: seerrFetchWithTotal(0, []) });
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/media/requests?take=20&skip=0',
        headers: { cookie: ctx.cookie },
      });
      expect(SeerrRequestsListResponseSchema.parse(res.json()).hasMore).toBe(false);
    });

    it('computes hasMore from the raw upstream page when mapping drops items', async () => {
      const mkFetch = (total: number, rawCount: number): typeof fetch =>
        vi.fn<typeof fetch>(async (input) => {
          const url = new URL(String(input));
          if (url.pathname === '/api/v1/user') {
            return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
          }
          if (url.pathname === '/api/v1/request') {
            // Items without `media` are dropped by the mapper.
            const results = Array.from({ length: rawCount }, (_, n) => ({ id: n + 1 }));
            return json({ pageInfo: { results: total }, results });
          }
          return new Response('Not found', { status: 404 });
        });

      const covered = await setup({ seerrFetch: mkFetch(3, 3) });
      const coveredRes = await covered.app.inject({
        method: 'GET',
        url: '/api/requests/media/requests?take=20&skip=0',
        headers: { cookie: covered.cookie },
      });
      const coveredBody = SeerrRequestsListResponseSchema.parse(coveredRes.json());
      expect(coveredBody.requests).toHaveLength(0);
      expect(coveredBody.hasMore).toBe(false);
      await app?.close();
      db?.close();

      const more = await setup({ seerrFetch: mkFetch(45, 3) });
      const moreRes = await more.app.inject({
        method: 'GET',
        url: '/api/requests/media/requests?take=20&skip=0',
        headers: { cookie: more.cookie },
      });
      expect(SeerrRequestsListResponseSchema.parse(moreRes.json()).hasMore).toBe(true);
    });

    it('reports hasMore false for an empty raw page even when total is larger', async () => {
      const ctx = await setup({ seerrFetch: seerrFetchWithTotal(45, []) });
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/requests/media/requests?take=20&skip=40',
        headers: { cookie: ctx.cookie },
      });
      expect(SeerrRequestsListResponseSchema.parse(res.json()).hasMore).toBe(false);
    });
  });
});
