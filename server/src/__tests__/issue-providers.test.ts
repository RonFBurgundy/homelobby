import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser, IssueSummary } from '@homelobby/shared';
import { IssueListResponseSchema, IssueSummarySchema, isIssuePosterPath, isRenderableIssuePoster } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { coverUrlFor } from '../services/issues/sources/books.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import {
  createIssueProviderRegistry,
  IssueProviderError,
  listIssues,
  type IssueProvider,
} from '../services/issues/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'content-type': 'application/json' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function urlOf(input: Parameters<typeof fetch>[0]): URL {
  return new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
}

interface Actor {
  readonly id: number;
  readonly cookie: string;
  readonly csrf: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly alice: Actor;
  readonly bob: Actor;
  readonly admin: Actor;
  readonly db: Database.Database;
  readonly seerrFetch: ReturnType<typeof vi.fn<typeof fetch>>;
  readonly trackseerrFetch: ReturnType<typeof vi.fn<typeof fetch>>;
}

/** Seerr: alice (plex 55501) owns issue 101; bob (plex 55502) owns nothing. */
function makeSeerrFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
  const issue = {
    id: 101,
    issueType: 2,
    status: 1,
    message: 'Audio out of sync',
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: { id: 7, plexId: '55501' },
    media: { mediaType: 'movie', tmdbId: 603, title: 'The Matrix' },
    comments: [
      {
        id: 11,
        message: 'Still broken',
        createdAt: '2026-01-01T12:00:00.000Z',
        user: { id: 7, plexUsername: 'alice' },
      },
    ],
  };
  return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = urlOf(input);
    const method = init?.method ?? 'GET';
    if (url.pathname === '/api/v1/user') {
      return json({
        results: [
          { id: 7, plexId: '55501', plexUsername: 'alice' },
          { id: 8, plexId: '55502', plexUsername: 'bob' },
        ],
      });
    }
    if (url.pathname === '/api/v1/issue' && method === 'GET') {
      return json({ pageInfo: { pages: 1 }, results: [issue] });
    }
    if (url.pathname === '/api/v1/issue' && method === 'POST') {
      return json({ id: 202 });
    }
    const detail = /^\/api\/v1\/(?:movie|tv)\/(\d+)$/.exec(url.pathname);
    if (detail && method === 'GET') {
      // Seerr's internal media id differs from the TMDB id; TMDB 404404 is not in Seerr yet.
      const tmdbId = Number(detail[1]);
      return json({ id: tmdbId, title: 'T', ...(tmdbId === 404404 ? {} : { mediaInfo: { id: tmdbId === 550 ? 12 : tmdbId + 100 } }) });
    }
    if (url.pathname === '/api/v1/issue/101' && method === 'GET') {
      return json(issue);
    }
    if (url.pathname === '/api/v1/issue/101/comment' && method === 'POST') {
      const posted = JSON.parse(String(init?.body)) as { message: string };
      issue.comments.push({
        id: 13,
        message: posted.message,
        createdAt: '2026-01-03T00:00:00.000Z',
        user: { id: 7, plexUsername: 'alice' },
      });
      return json({});
    }
    if (/^\/api\/v1\/issue\/101\/(resolved|open)$/.test(url.pathname) && method === 'POST') {
      return json(issue);
    }
    return new Response('Not found', { status: 404 });
  });
}

/** TrackSeerr: one issue `iss-1`; the upstream scopes by the acting user header, not modelled here. */
function makeTrackseerrFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
  const item = {
    id: 'iss-1',
    issue_type: 'audio_quality',
    status: 'open',
    media_title: 'OK Computer',
    problem_details: 'Skips on track 3',
    artist: 'Radiohead',
    created_at: '2026-02-01T00:00:00Z',
    updated_at: '2026-02-02T00:00:00Z',
    comment_count: 2,
    unread: true,
  };
  return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = urlOf(input);
    const method = init?.method ?? 'GET';
    const actingPlexId = new Headers(init?.headers).get('x-api-user');
    const isOwner = actingPlexId === '55501';
    if (url.pathname.startsWith('/api/issues/iss-1') && !isOwner) {
      return json({ detail: 'not found' }, 404);
    }
    if (url.pathname === '/api/issues' && method === 'GET') {
      return json({ items: isOwner ? [item] : [] });
    }
    if (url.pathname === '/api/issues' && method === 'POST') {
      return json({ ...item, id: 'iss-2' });
    }
    if (url.pathname === '/api/issues/iss-1' && method === 'GET') {
      return json({ id: 'iss-1', status: 'open' });
    }
    if (url.pathname === '/api/issues/iss-1/comments' && method === 'GET') {
      return json([
        {
          id: 'c1',
          body: 'Looking',
          created_at: '2026-12-01T00:00:00Z',
          is_admin: true,
          username: 'alice',
          mine: false,
        },
      ]);
    }
    if (url.pathname === '/api/issues/iss-1/seen' && method === 'POST') {
      return json({});
    }
    return new Response('Not found', { status: 404 });
  });
}

/** Replaces wall-clock timestamps so snapshots of SQLite-backed responses are stable. */
function stable(body: string): string {
  return body.replace(/"(createdAt|updatedAt)":"\d{4}-\d{2}-\d{2}T[\d:.]+Z"/g, '"$1":"<ts>"');
}

describe('issue providers', () => {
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

  async function setup(
    extra: Partial<Parameters<typeof buildApp>[0]> = {},
  ): Promise<Harness> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
      TRACKSEERR_URL: 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: 'trackseerr-secret-key',
    });
    db = openDatabase(':memory:');
    const actor = (plexUserId: string, username: string, role: 'user' | 'admin'): Actor => {
      if (!db) throw new Error('db missing');
      const user = upsertUser(db, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role,
      });
      const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      return {
        id: user.id,
        cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
        csrf: session.csrfToken,
      };
    };
    const alice = actor('55501', 'alice', 'user');
    const bob = actor('55502', 'bob', 'user');
    const admin = actor('55503', 'adminuser', 'admin');
    const seerrFetch = makeSeerrFetch();
    const trackseerrFetch = makeTrackseerrFetch();
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: seerrFetch }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: trackseerrFetch }),
      logger: false,
      ...extra,
    });
    return { app, alice, bob, admin, db, seerrFetch, trackseerrFetch };
  }

  function mut(actor: Actor): Record<string, string> {
    return { cookie: actor.cookie, [CSRF_HEADER_NAME]: actor.csrf };
  }

  describe('legacy route responses (snapshot taken before the provider refactor)', () => {
    it('Seerr list, create, thread, comment, status', async () => {
      const h = await setup();
      const list = await h.app.inject({
        method: 'GET',
        url: '/api/requests/media/issues',
        headers: { cookie: h.alice.cookie },
      });
      expect(list.statusCode).toBe(200);
      expect(list.body).toMatchInlineSnapshot(`"{"configured":true,"issues":[{"id":101,"issueType":"audio","status":"open","message":"Audio out of sync","mediaType":"movie","mediaId":603,"mediaTitle":"The Matrix","posterUrl":null,"subtitle":null,"createdAt":"2026-01-01T00:00:00.000Z"}]}"`);

      const create = await h.app.inject({
        method: 'POST',
        url: '/api/requests/media/issues',
        headers: mut(h.alice),
        payload: { mediaDbId: 5, issueType: 'video', message: 'Black screen' },
      });
      expect(create.statusCode).toBe(201);
      expect(create.body).toMatchInlineSnapshot(`"{"ok":true,"issueId":202}"`);

      const thread = await h.app.inject({
        method: 'GET',
        url: '/api/requests/media/issues/101/comments',
        headers: { cookie: h.alice.cookie },
      });
      expect(thread.statusCode).toBe(200);
      expect(thread.body).toMatchInlineSnapshot(`"{"issueId":"101","status":"open","comments":[{"id":"11","body":"Still broken","authorName":"alice","isStaff":false,"mine":true,"createdAt":"2026-01-01T12:00:00.000Z"}],"canReopen":false,"canClose":true}"`);

      const comment = await h.app.inject({
        method: 'POST',
        url: '/api/requests/media/issues/101/comments',
        headers: mut(h.alice),
        payload: { body: 'More detail' },
      });
      expect(comment.statusCode).toBe(201);
      expect(stable(comment.body)).toMatchInlineSnapshot(`"{"id":"13","body":"More detail","authorName":"alice","isStaff":false,"mine":true,"createdAt":"<ts>"}"`);

      const status = await h.app.inject({
        method: 'POST',
        url: '/api/requests/media/issues/101/status',
        headers: mut(h.alice),
        payload: { status: 'resolved' },
      });
      expect(status.statusCode).toBe(200);
      expect(status.body).toMatchInlineSnapshot(`"{"issueId":"101","status":"open","comments":[{"id":"11","body":"Still broken","authorName":"alice","isStaff":false,"mine":true,"createdAt":"2026-01-01T12:00:00.000Z"},{"id":"13","body":"More detail","authorName":"alice","isStaff":false,"mine":true,"createdAt":"2026-01-03T00:00:00.000Z"}],"canReopen":false,"canClose":true}"`);

      const foreign = await h.app.inject({
        method: 'GET',
        url: '/api/requests/media/issues/101/comments',
        headers: { cookie: h.bob.cookie },
      });
      expect(foreign.statusCode).toBe(404);
      expect(foreign.body).toMatchInlineSnapshot(`"{"error":"Issue not found"}"`);
    });

    it('TrackSeerr list, create, thread, comment error mapping', async () => {
      const h = await setup();
      const list = await h.app.inject({
        method: 'GET',
        url: '/api/requests/music/issues',
        headers: { cookie: h.alice.cookie },
      });
      expect(list.statusCode).toBe(200);
      expect(list.body).toMatchInlineSnapshot(`"{"configured":true,"items":[{"id":"iss-1","issueType":"audio_quality","status":"open","title":"OK Computer","message":"Skips on track 3","artistName":"Radiohead","albumTitle":null,"createdAt":"2026-02-01T00:00:00Z","updatedAt":"2026-02-02T00:00:00Z","commentCount":2,"unread":true,"lastActivityAt":null,"reporterName":null,"itemType":null,"discoveryId":null,"requestId":null}]}"`);

      const create = await h.app.inject({
        method: 'POST',
        url: '/api/requests/music/issues',
        headers: mut(h.alice),
        payload: {
          issueType: 'audio_quality',
          message: 'Skips on track 3',
          mediaTitle: 'OK Computer',
          artist: 'Radiohead',
        },
      });
      expect(create.statusCode).toBe(201);
      expect(create.body).toMatchInlineSnapshot(`"{"id":"iss-2","issueType":"audio_quality","status":"open","title":"OK Computer","message":"Skips on track 3","artistName":"Radiohead","albumTitle":null,"createdAt":"2026-02-01T00:00:00Z","updatedAt":"2026-02-02T00:00:00Z","commentCount":2,"unread":true,"lastActivityAt":null,"reporterName":null,"itemType":null,"discoveryId":null,"requestId":null}"`);

      const thread = await h.app.inject({
        method: 'GET',
        url: '/api/requests/music/issues/iss-1/comments',
        headers: { cookie: h.alice.cookie },
      });
      expect(thread.statusCode).toBe(200);
      expect(thread.body).toMatchInlineSnapshot(`"{"issueId":"iss-1","status":"open","comments":[{"id":"c1","body":"Looking","authorName":"alice","isStaff":true,"mine":false,"createdAt":"2026-12-01T00:00:00Z"}],"canReopen":false,"canClose":true}"`);

      const missing = await h.app.inject({
        method: 'GET',
        url: '/api/requests/music/issues/nope/comments',
        headers: { cookie: h.alice.cookie },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.body).toMatchInlineSnapshot(`"{"error":"Issue not found"}"`);

      const badId = await h.app.inject({
        method: 'GET',
        url: '/api/requests/music/issues/bad%20id/comments',
        headers: { cookie: h.alice.cookie },
      });
      expect(badId.statusCode).toBe(400);
      expect(badId.body).toMatchInlineSnapshot(`"{"error":"Invalid issue id"}"`);
    });

    it('Books list, create, admin status update', async () => {
      const h = await setup();
      const create = await h.app.inject({
        method: 'POST',
        url: '/api/requests/books/issues',
        headers: mut(h.alice),
        payload: {
          domain: 'book',
          mediaId: 'calibre-42',
          title: 'Dune',
          author: 'Frank Herbert',
          issueType: 'corrupt_file',
          message: 'EPUB fails to open',
        },
      });
      expect(create.statusCode).toBe(201);
      expect(stable(create.body)).toMatchInlineSnapshot(`"{"issue":{"id":1,"userId":1,"username":"alice","domain":"book","mediaId":"calibre-42","title":"Dune","author":"Frank Herbert","issueType":"corrupt_file","message":"EPUB fails to open","status":"open","adminNote":null,"posterUrl":null,"createdAt":"<ts>","updatedAt":"<ts>"}}"`);

      const list = await h.app.inject({
        method: 'GET',
        url: '/api/requests/books/issues',
        headers: { cookie: h.alice.cookie },
      });
      expect(list.statusCode).toBe(200);
      expect(stable(list.body)).toMatchInlineSnapshot(`"{"issues":[{"id":1,"userId":1,"username":"alice","domain":"book","mediaId":"calibre-42","title":"Dune","author":"Frank Herbert","issueType":"corrupt_file","message":"EPUB fails to open","status":"open","adminNote":null,"posterUrl":null,"createdAt":"<ts>","updatedAt":"<ts>"}]}"`);

      const bobList = await h.app.inject({
        method: 'GET',
        url: '/api/requests/books/issues',
        headers: { cookie: h.bob.cookie },
      });
      expect(bobList.body).toMatchInlineSnapshot(`"{"issues":[]}"`);

      const patch = await h.app.inject({
        method: 'PATCH',
        url: '/api/admin/requests/books/issues/1',
        headers: mut(h.admin),
        payload: { status: 'resolved', adminNote: 'Re-uploaded' },
      });
      expect(patch.statusCode).toBe(200);
      expect(stable(patch.body)).toMatchInlineSnapshot(`"{"issue":{"id":1,"userId":1,"username":"alice","domain":"book","mediaId":"calibre-42","title":"Dune","author":"Frank Herbert","issueType":"corrupt_file","message":"EPUB fails to open","status":"resolved","adminNote":"Re-uploaded","posterUrl":null,"createdAt":"<ts>","updatedAt":"<ts>"}}"`);
    });
  });

  describe('registry', () => {
    function fake(id: string, domain = 'media'): IssueProvider {
      return {
        id,
        label: id,
        domain,
        maxMessageLength: 2000,
        capabilities: { create: false, threads: false, comment: false, setStatus: false, unread: false },
        issueTypes: [],
        isConfigured: () => true,
        isValidId: () => true,
        list: async () => [],
      };
    }

    it('rejects invalid slugs and duplicates, allows several providers per domain', () => {
      const registry = createIssueProviderRegistry();
      registry.register(fake('one'));
      registry.register(fake('two'));
      expect(() => registry.register(fake('one'))).toThrow(/already registered/);
      expect(() => registry.register(fake('Bad Slug'))).toThrow(/Invalid issue provider id/);
      expect(() => registry.register(fake('three', 'Bad Domain'))).toThrow(/Invalid issue provider domain/);
      expect(registry.forDomain('media').map((p) => p.id)).toEqual(['one', 'two']);
      expect(registry.get('two')?.id).toBe('two');
      expect(registry.get('missing')).toBeUndefined();
    });
  });

  describe('merged list', () => {
    const viewer: AuthUser = {
      id: 1,
      plexUserId: '1',
      authProvider: 'plex',
      subject: null,
      username: 'alice',
      email: null,
      thumb: null,
      role: 'user',
    };

    function summary(provider: string, id: string, createdAt: string): IssueSummary {
      return {
        provider,
        id,
        title: `t-${id}`,
        issueType: 'other',
        status: 'open',
        message: 'm',
        reportedBy: null,
        createdAt,
        updatedAt: null,
        commentCount: null,
        unread: null,
        target: null,
      };
    }

    function provider(id: string, list: IssueProvider['list'], configured = true): IssueProvider {
      return {
        id,
        label: id,
        domain: id,
        maxMessageLength: 2000,
        capabilities: { create: false, threads: false, comment: false, setStatus: false, unread: false },
        issueTypes: [],
        isConfigured: () => configured,
        isValidId: () => true,
        list,
      };
    }

    it('merges newest first, logs and skips a rejecting provider, hides unconfigured ones', async () => {
      const registry = createIssueProviderRegistry();
      registry.register(provider('aaa', async () => [summary('aaa', '1', '2026-01-01T00:00:00Z')]));
      registry.register(
        provider('bbb', async () => {
          throw new Error('upstream down');
        }),
      );
      registry.register(provider('ccc', async () => [summary('ccc', '2', '2026-03-01T00:00:00Z')]));
      registry.register(provider('ddd', async () => [summary('ddd', '3', '2026-05-01T00:00:00Z')], false));
      const warn = vi.fn();
      const result = await listIssues(registry, { viewer, allUsers: false, log: { warn } });
      expect(result.items.map((i) => `${i.provider}:${i.id}`)).toEqual(['ccc:2', 'aaa:1']);
      expect(result.providers.map((p) => p.id)).toEqual(['aaa', 'bbb', 'ccc']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatchObject({ provider: 'bbb', err: 'upstream down' });
    });
  });

  describe('generic routes over the built-in providers', () => {
    it('requires authentication', async () => {
      const h = await setup();
      for (const [method, url] of [
        ['GET', '/api/issues'],
        ['POST', '/api/issues/books'],
        ['GET', '/api/issues/seerr/101/thread'],
        ['POST', '/api/issues/seerr/101/comments'],
        ['POST', '/api/issues/seerr/101/status'],
      ] as const) {
        const res = await h.app.inject({ method, url });
        expect(res.statusCode, `${method} ${url}`).toBe(401);
      }
    });

    it('requires CSRF on every mutation', async () => {
      const h = await setup();
      const headers = { cookie: h.alice.cookie };
      for (const [url, payload] of [
        ['/api/issues/books', { target: { kind: 'book', id: 'x', title: 'Dune' }, issueType: 'other', message: 'broken' }],
        ['/api/issues/seerr/101/comments', { body: 'hi' }],
        ['/api/issues/seerr/101/status', { status: 'resolved' }],
        ['/api/issues/trackseerr/iss-1/comments', { body: 'hi' }],
      ] as const) {
        const res = await h.app.inject({ method: 'POST', url, headers, payload });
        expect(res.statusCode, url).toBe(403);
      }
    });

    it('lists every provider merged, with provider infos, scoped to the viewer', async () => {
      const h = await setup();
      await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'book', id: 'calibre-42', title: 'Dune', subtitle: 'Frank Herbert' },
          issueType: 'corrupt_file',
          message: 'EPUB fails to open',
        },
      });
      const alice = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
      expect(alice.statusCode).toBe(200);
      const body = IssueListResponseSchema.parse(alice.json());
      expect(body.providers.map((p) => p.id)).toEqual(['seerr', 'trackseerr', 'books']);
      expect(body.items.map((i) => i.provider).sort()).toEqual(['books', 'seerr', 'trackseerr']);
      const seerr = body.items.find((i) => i.provider === 'seerr');
      expect(seerr).toMatchObject({
        id: '101',
        title: 'The Matrix',
        issueType: 'audio',
        reportedBy: 'alice',
        target: { kind: 'movie', id: '603' },
      });
      const music = body.items.find((i) => i.provider === 'trackseerr');
      expect(music).toMatchObject({ id: 'iss-1', commentCount: 2, unread: true });

      const bob = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.bob.cookie } });
      const bobBody = IssueListResponseSchema.parse(bob.json());
      expect(bobBody.items.filter((i) => i.provider === 'books')).toEqual([]);
      expect(bobBody.items.filter((i) => i.provider === 'trackseerr')).toEqual([]);
    });

    it('points track issues at their request when the upstream row has one', async () => {
      const row = (id: string, extra: Record<string, unknown>): Record<string, unknown> => ({
        id,
        issue_type: 'audio_quality',
        status: 'open',
        media_title: `Song ${id}`,
        problem_details: 'Skips',
        artist: 'Radiohead',
        created_at: '2026-02-01T00:00:00Z',
        updated_at: '2026-02-02T00:00:00Z',
        comment_count: 0,
        unread: false,
        ...extra,
      });
      const items = [
        row('t-req', { item_type: 'track', discovery_id: 'disc-9', request_id: 77 }),
        row('t-only', { item_type: 'track', discovery_id: 'disc-9' }),
        row('a-req', { item_type: 'album', discovery_id: 'disc-1', request_id: 78 }),
      ];
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => json({ items }));
      const config = loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        TRACKSEERR_URL: 'http://192.168.1.10:5251',
        TRACKSEERR_API_KEY: 'trackseerr-secret-key',
      });
      const h = await setup({ trackseerr: createTrackseerrClient({ config, fetchImpl }) });
      const res = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
      const body = IssueListResponseSchema.parse(res.json());
      const target = (id: string) => body.items.find((i) => i.id === id)?.target;
      expect(target('t-req')).toEqual({ kind: 'request', id: '77' });
      expect(target('t-only')).toEqual({ kind: 'track', id: 'disc-9' });
      expect(target('a-req')).toEqual({ kind: 'album', id: 'disc-1' });
    });

    it('creates through each provider', async () => {
      const h = await setup();
      const seerr = await h.app.inject({
        method: 'POST',
        url: '/api/issues/seerr',
        headers: mut(h.alice),
        payload: { target: { kind: 'movie', id: '5', title: 'Heat' }, issueType: 'video', message: 'Black screen' },
      });
      expect(seerr.statusCode).toBe(201);
      expect(IssueSummarySchema.parse(seerr.json())).toMatchObject({
        provider: 'seerr',
        id: '202',
        title: 'Heat',
        target: { kind: 'movie', id: '5' },
      });

      const music = await h.app.inject({
        method: 'POST',
        url: '/api/issues/trackseerr',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'album', id: 'disc-1', title: 'OK Computer', subtitle: 'Radiohead' },
          issueType: 'audio_quality',
          message: 'Skips on track 3',
        },
      });
      expect(music.statusCode).toBe(201);
      expect(IssueSummarySchema.parse(music.json())).toMatchObject({
        provider: 'trackseerr',
        id: 'iss-2',
        target: { kind: 'album', id: 'disc-1' },
      });

      const books = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'audiobook', id: 'abs-1', title: 'Dune' },
          issueType: 'audio_quality',
          message: 'Crackling audio',
        },
      });
      expect(books.statusCode).toBe(201);
      expect(IssueSummarySchema.parse(books.json())).toMatchObject({
        provider: 'books',
        reportedBy: 'alice',
        posterUrl: '/api/audiobooks/abs-1/cover',
        target: { kind: 'audiobook', id: 'abs-1' },
      });
    });

    it('sets same-origin cover posterUrl for book, audiobook, comic, and podcast issues and null for music-library or malformed ids', async () => {
      const h = await setup();
      const cases = [
        { kind: 'book', id: '12', title: 'Dune', expectedPosterUrl: '/api/books/12/cover' },
        { kind: 'book', id: 'request:OL1W', title: 'Requested Dune', expectedPosterUrl: null },
        { kind: 'book', id: 'OL1W', title: 'Open Library Dune', expectedPosterUrl: null },
        { kind: 'audiobook', id: 'abs-2', title: 'Project Hail Mary', expectedPosterUrl: '/api/audiobooks/abs-2/cover' },
        { kind: 'comic', id: '3:42', title: 'Saga', expectedPosterUrl: '/api/comics/3/42/cover' },
        { kind: 'podcast', id: '7:99', title: 'Syntax', expectedPosterUrl: '/api/podcasts/7/99/cover' },
        { kind: 'music_library_item', id: 'track-5', title: 'Track 5', expectedPosterUrl: null },
        { kind: 'comic', id: '42', title: 'Malformed Comic', expectedPosterUrl: null },
      ] as const;

      for (const c of cases) {
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/issues/books',
          headers: mut(h.alice),
          payload: {
            target: { kind: c.kind, id: c.id, title: c.title },
            issueType: 'other',
            message: 'Cover check',
          },
        });
        expect(res.statusCode).toBe(201);
      }

      const listRes = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
      expect(listRes.statusCode).toBe(200);
      const body = IssueListResponseSchema.parse(listRes.json());
      const booksItems = body.items.filter((i) => i.provider === 'books');

      for (const c of cases) {
        const found = booksItems.find((i) => i.title === c.title);
        expect(found?.posterUrl).toBe(c.expectedPosterUrl);
      }
    });

    it('files a Seerr issue against the media id resolved from the TMDB id', async () => {
      const h = await setup();
      const post = (id: string) =>
        h.app.inject({
          method: 'POST',
          url: '/api/issues/seerr',
          headers: mut(h.alice),
          payload: { target: { kind: 'movie', id, title: 'Fight Club' }, issueType: 'video', message: 'Black screen' },
        });
      const upstreamPosts = () =>
        h.seerrFetch.mock.calls.filter(
          ([input, init]) => urlOf(input).pathname === '/api/v1/issue' && init?.method === 'POST',
        );

      const ok = await post('550');
      expect(ok.statusCode).toBe(201);
      expect(IssueSummarySchema.parse(ok.json()).target).toEqual({ kind: 'movie', id: '550' });
      expect(upstreamPosts()).toHaveLength(1);
      expect(JSON.parse(String(upstreamPosts()[0]?.[1]?.body))).toMatchObject({ mediaId: 12 });

      const missing = await post('404404');
      expect(missing.statusCode).toBe(409);
      expect(missing.json()).toEqual({ error: 'This title is not in Seerr yet, so an issue cannot be reported' });
      expect(upstreamPosts()).toHaveLength(1);
    });

    it('forwards TV season/episode details to Seerr and rejects unknown detail keys', async () => {
      const h = await setup();
      const ok = await h.app.inject({
        method: 'POST',
        url: '/api/issues/seerr',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'tv', id: '9', title: 'Severance' },
          issueType: 'subtitle',
          message: 'Subtitles missing',
          details: { problemSeason: 2, problemEpisode: 4 },
        },
      });
      expect(ok.statusCode).toBe(201);
      const post = h.seerrFetch.mock.calls.find(
        ([input, init]) => urlOf(input).pathname === '/api/v1/issue' && init?.method === 'POST',
      );
      expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ mediaId: 109, problemSeason: 2, problemEpisode: 4 });

      const before = h.seerrFetch.mock.calls.length;
      for (const [provider, target] of [
        ['seerr', { kind: 'tv', id: '9', title: 'Severance' }],
        ['books', { kind: 'book', id: 'x', title: 'Dune' }],
        ['trackseerr', { kind: 'album', id: 'd1', title: 'A', subtitle: 'B' }],
      ] as const) {
        const bad = await h.app.inject({
          method: 'POST',
          url: `/api/issues/${provider}`,
          headers: mut(h.alice),
          payload: { target, issueType: 'other', message: 'broken', details: { bogus: 1 } },
        });
        expect(bad.statusCode).toBe(400);
      }
      expect(h.seerrFetch.mock.calls.length).toBe(before);
    });

    it('accepts an unlinked TrackSeerr artist report', async () => {
      const h = await setup();
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/issues/trackseerr',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'artist', id: 'art-1', title: 'Radiohead', subtitle: 'Radiohead' },
          issueType: 'other',
          message: 'Wrong artist photo',
        },
      });
      expect(res.statusCode).toBe(201);
      const post = h.trackseerrFetch.mock.calls.find(
        ([input, init]) => urlOf(input).pathname === '/api/issues' && init?.method === 'POST',
      );
      const sent = JSON.parse(String(post?.[1]?.body)) as Record<string, unknown>;
      expect(sent).toMatchObject({ media_title: 'Radiohead', artist: 'Radiohead' });
      expect(sent).not.toHaveProperty('request_id');
      expect(sent).not.toHaveProperty('discovery_id');
    });

    describe('target hints', () => {
      const COVER = '/api/requests/music/cover?path=%2Fx.jpg';

      function fakeSource(listTarget: { kind: string; id: string }, createdId = 'f1'): IssueProvider {
        const summary = (id: string): IssueSummary => ({
          provider: 'fakesrc',
          id,
          title: 'Song',
          issueType: 'other',
          status: 'open',
          message: 'Skips',
          reportedBy: 'alice',
          createdAt: '2026-06-01T00:00:00Z',
          updatedAt: null,
          commentCount: null,
          unread: null,
          target: listTarget,
        });
        return {
          id: 'fakesrc',
          label: 'Fake',
          domain: 'music',
          maxMessageLength: 100,
          capabilities: { create: true, threads: false, comment: false, setStatus: false, unread: false },
          issueTypes: [{ id: 'other', label: 'Other' }],
          isConfigured: () => true,
          isValidId: () => true,
          list: async () => [summary('f1')],
          create: async () => summary(createdId),
        };
      }

      async function post(h: Harness, target: Record<string, unknown>) {
        return h.app.inject({
          method: 'POST',
          url: '/api/issues/fakesrc',
          headers: mut(h.alice),
          payload: { target, issueType: 'other', message: 'Skips' },
        });
      }

      async function listed(h: Harness) {
        const res = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
        return IssueListResponseSchema.parse(res.json()).items.find((i) => i.provider === 'fakesrc');
      }

      it('re-targets a listed issue to its parent, focusing the reported item, and restores the cover', async () => {
        const registry = createIssueProviderRegistry();
        registry.register(fakeSource({ kind: 'track', id: 't9' }));
        const h = await setup({ issueProviders: registry });
        const res = await post(h, {
          kind: 'track',
          id: 't9',
          title: 'Song',
          parent: { kind: 'album', id: 'a5' },
          posterUrl: COVER,
        });
        expect(res.statusCode).toBe(201);
        const item = await listed(h);
        expect(item?.target).toEqual({ kind: 'album', id: 'a5', focusId: 't9' });
        expect(item?.posterUrl).toBe(COVER);
      });

      it('leaves the target alone without a parent', async () => {
        const registry = createIssueProviderRegistry();
        registry.register(fakeSource({ kind: 'track', id: 't9' }));
        const h = await setup({ issueProviders: registry });
        expect((await post(h, { kind: 'track', id: 't9', title: 'Song' })).statusCode).toBe(201);
        const item = await listed(h);
        expect(item?.target).toEqual({ kind: 'track', id: 't9' });
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM issue_target_hints').get()).toEqual({ n: 0 });
      });

      it('stores nothing when the upstream returns no id', async () => {
        const registry = createIssueProviderRegistry();
        registry.register(fakeSource({ kind: 'track', id: 't9' }, ''));
        const h = await setup({ issueProviders: registry });
        const res = await post(h, { kind: 'track', id: 't9', title: 'Song', parent: { kind: 'album', id: 'a5' } });
        expect(res.statusCode).toBe(201);
        expect(h.db.prepare('SELECT COUNT(*) AS n FROM issue_target_hints').get()).toEqual({ n: 0 });
      });

      it('rejects an invalid parent', async () => {
        const registry = createIssueProviderRegistry();
        registry.register(fakeSource({ kind: 'track', id: 't9' }));
        const h = await setup({ issueProviders: registry });
        for (const parent of [{ kind: 'Album', id: 'a5' }, { kind: 'album', id: 'x'.repeat(201) }]) {
          const res = await post(h, { kind: 'track', id: 't9', title: 'Song', parent });
          expect(res.statusCode).toBe(400);
        }
      });

      it('opens the album for a TrackSeerr track issue even when the row carries a request id', async () => {
        const row = {
          id: 'iss-2',
          issue_type: 'audio_quality',
          status: 'open',
          media_title: 'Song',
          problem_details: 'Skips',
          artist: 'Band',
          item_type: 'track',
          discovery_id: 'disc-9',
          request_id: 77,
          created_at: '2026-02-01T00:00:00Z',
          updated_at: null,
          comment_count: 0,
          unread: false,
        };
        const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
          const url = urlOf(input);
          if (url.pathname === '/api/issues' && init?.method === 'POST') return json(row);
          return json({ items: [row] });
        });
        const config = loadConfig({
          NODE_ENV: 'test',
          COOKIE_SECURE: 'false',
          TRACKSEERR_URL: 'http://192.168.1.10:5251',
          TRACKSEERR_API_KEY: 'trackseerr-secret-key',
        });
        const h = await setup({ trackseerr: createTrackseerrClient({ config, fetchImpl }) });
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/issues/trackseerr',
          headers: mut(h.alice),
          payload: {
            target: { kind: 'track', id: 'disc-9', title: 'Song', subtitle: 'Band', parent: { kind: 'album', id: 'disc-1' } },
            issueType: 'audio_quality',
            message: 'Skips',
          },
        });
        expect(res.statusCode).toBe(201);
        const list = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
        const item = IssueListResponseSchema.parse(list.json()).items.find((i) => i.id === 'iss-2');
        expect(item?.target).toEqual({ kind: 'album', id: 'disc-1', focusId: 'disc-9' });
      });

      it('accepts the music cover route as a poster and rejects other music paths', () => {
        expect(isIssuePosterPath('/api/requests/music/cover?path=%2Fa.jpg')).toBe(true);
        expect(isIssuePosterPath('/api/requests/music/other')).toBe(false);
      });
    });

    it('carries subtitle and adminNote on summaries and advertises detail fields', async () => {
      const h = await setup();
      const created = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'book', id: 'calibre-42', title: 'Dune', subtitle: 'Frank Herbert' },
          issueType: 'metadata',
          message: 'Wrong cover',
        },
      });
      const bookId = IssueSummarySchema.parse(created.json()).id;
      h.db.prepare('UPDATE media_issues SET admin_note = ? WHERE id = ?').run('Fixing next scan', Number(bookId));
      const list = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
      const body = IssueListResponseSchema.parse(list.json());
      expect(body.items.find((i) => i.provider === 'books')).toMatchObject({
        subtitle: 'Frank Herbert',
        adminNote: 'Fixing next scan',
      });
      expect(body.items.find((i) => i.provider === 'trackseerr')).toMatchObject({ subtitle: 'Radiohead', adminNote: null });
      expect(body.items.find((i) => i.provider === 'seerr')).toMatchObject({ subtitle: null, adminNote: null });
      expect(body.providers.find((p) => p.id === 'seerr')?.detailFields).toEqual([
        { key: 'problemSeason', label: 'Season', type: 'season', appliesTo: ['tv'], min: 0 },
        {
          key: 'problemEpisode',
          label: 'Episode',
          type: 'episode',
          appliesTo: ['tv'],
          dependsOn: 'problemSeason',
          min: 0,
        },
      ]);
      expect(body.providers.find((p) => p.id === 'books')?.detailFields).toEqual([]);
    });

    it('enforces each provider message limit before any upstream call', async () => {
      const h = await setup();
      const before = h.seerrFetch.mock.calls.length;
      const long = await h.app.inject({
        method: 'POST',
        url: '/api/issues/seerr',
        headers: mut(h.alice),
        payload: { target: { kind: 'movie', id: '5', title: 'Heat' }, issueType: 'video', message: 'x'.repeat(501) },
      });
      expect(long.statusCode).toBe(400);
      expect(long.json()).toEqual({ error: 'Message must be 500 characters or fewer' });
      expect(h.seerrFetch.mock.calls.length).toBe(before);
      const exact = await h.app.inject({
        method: 'POST',
        url: '/api/issues/seerr',
        headers: mut(h.alice),
        payload: { target: { kind: 'movie', id: '5', title: 'Heat' }, issueType: 'video', message: 'x'.repeat(500) },
      });
      expect(exact.statusCode).toBe(201);
      const list = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
      const limits = Object.fromEntries(
        IssueListResponseSchema.parse(list.json()).providers.map((p) => [p.id, p.maxMessageLength]),
      );
      expect(limits).toEqual({ seerr: 500, trackseerr: 2000, books: 2000 });
    });

    it('rejects bad create payloads and unsupported targets with 400', async () => {
      const h = await setup();
      const badKind = await h.app.inject({
        method: 'POST',
        url: '/api/issues/seerr',
        headers: mut(h.alice),
        payload: { target: { kind: 'album', id: '5' }, issueType: 'video', message: 'Black screen' },
      });
      expect(badKind.statusCode).toBe(400);
      const noTitle = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: { target: { kind: 'book', id: 'x' }, issueType: 'other', message: 'broken' },
      });
      expect(noTitle.statusCode).toBe(400);
      const garbage = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: { nope: true },
      });
      expect(garbage.statusCode).toBe(400);
    });

    it('404s unknown providers; 400s capabilities a provider lacks (books has no threads)', async () => {
      const h = await setup();
      const unknown = await h.app.inject({
        method: 'GET',
        url: '/api/issues/nowhere/1/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(unknown.statusCode).toBe(404);
      const thread = await h.app.inject({
        method: 'GET',
        url: '/api/issues/books/1/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(thread.statusCode).toBe(400);
      expect(thread.json()).toEqual({ error: 'Provider does not support this action' });
      const comment = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books/1/comments',
        headers: mut(h.alice),
        payload: { body: 'hello' },
      });
      expect(comment.statusCode).toBe(400);
    });

    it('rejects malformed ids without reaching the upstream', async () => {
      const h = await setup();
      const seerr = await h.app.inject({
        method: 'GET',
        url: '/api/issues/seerr/abc/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(seerr.statusCode).toBe(400);
      const music = await h.app.inject({
        method: 'GET',
        url: '/api/issues/trackseerr/bad%20id/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(music.statusCode).toBe(400);
    });

    it('owner can read, comment and set status on Seerr and TrackSeerr threads', async () => {
      const h = await setup();
      const seerrThread = await h.app.inject({
        method: 'GET',
        url: '/api/issues/seerr/101/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(seerrThread.statusCode).toBe(200);
      expect(seerrThread.json()).toMatchObject({ issueId: '101', status: 'open' });
      const seerrComment = await h.app.inject({
        method: 'POST',
        url: '/api/issues/seerr/101/comments',
        headers: mut(h.alice),
        payload: { body: 'More detail' },
      });
      expect(seerrComment.statusCode).toBe(201);
      const musicThread = await h.app.inject({
        method: 'GET',
        url: '/api/issues/trackseerr/iss-1/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(musicThread.statusCode).toBe(200);
      expect(musicThread.json()).toMatchObject({ issueId: 'iss-1' });
    });

    it("user B cannot read, comment on or change the status of user A's issue (every provider)", async () => {
      const h = await setup();
      // Seerr: ownership enforced by the client (creator id / plex id must match).
      for (const [method, url, payload] of [
        ['GET', '/api/issues/seerr/101/thread', undefined],
        ['POST', '/api/issues/seerr/101/comments', { body: 'hi' }],
        ['POST', '/api/issues/seerr/101/status', { status: 'resolved' }],
        // TrackSeerr: upstream scopes to the acting user (the mock 404s non-owners).
        ['GET', '/api/issues/trackseerr/iss-1/thread', undefined],
        ['POST', '/api/issues/trackseerr/iss-1/comments', { body: 'hi' }],
        ['POST', '/api/issues/trackseerr/iss-1/status', { status: 'resolved' }],
      ] as const) {
        const res = await h.app.inject({
          method,
          url,
          headers: method === 'GET' ? { cookie: h.bob.cookie } : mut(h.bob),
          ...(payload ? { payload } : {}),
        });
        expect(res.statusCode, `${method} ${url}`).toBe(404);
        expect(res.json()).toEqual({ error: 'Issue not found' });
      }

      // Books: status is admin-only, so a regular user is refused whatever the issue.
      const created = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: { target: { kind: 'book', id: 'x', title: 'Dune' }, issueType: 'other', message: 'broken' },
      });
      const bookId = IssueSummarySchema.parse(created.json()).id;
      for (const actor of [h.alice, h.bob]) {
        const res = await h.app.inject({
          method: 'POST',
          url: `/api/issues/books/${bookId}/status`,
          headers: mut(actor),
          payload: { status: 'resolved' },
        });
        expect(res.statusCode).toBe(403);
      }
      const row = h.db.prepare('SELECT status FROM media_issues WHERE id = ?').get(Number(bookId)) as {
        status: string;
      };
      expect(row.status).toBe('open');

      const admin = await h.app.inject({
        method: 'POST',
        url: `/api/issues/books/${bookId}/status`,
        headers: mut(h.admin),
        payload: { status: 'resolved' },
      });
      expect(admin.statusCode).toBe(200);
      expect(admin.json()).toMatchObject({ issueId: bookId, status: 'resolved', canReopen: true, canClose: false });
      const missing = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books/9999/status',
        headers: mut(h.admin),
        payload: { status: 'resolved' },
      });
      expect(missing.statusCode).toBe(404);
    });

    it('supports comic, podcast, and music_library_item on the local fallback provider, rejects unknown kinds with 400, and gates per-kind feature access', async () => {
      const h = await setup();

      const samples = [
        { kind: 'comic', id: 'komga-10', title: 'Saga #1', subtitle: 'Brian K. Vaughan', issueType: 'corrupt_file' },
        { kind: 'podcast', id: 'abs-pod-5', title: 'Darknet Diaries', subtitle: 'Jack Rhysider', issueType: 'missing_chapters' },
        { kind: 'music_library_item', id: 'nd-alb-9', title: 'Discovery', subtitle: 'Daft Punk', issueType: 'audio_quality' },
      ] as const;

      const createdIds: string[] = [];
      for (const sample of samples) {
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/issues/books',
          headers: mut(h.alice),
          payload: {
            target: { kind: sample.kind, id: sample.id, title: sample.title, subtitle: sample.subtitle },
            issueType: sample.issueType,
            message: `Broken ${sample.kind}`,
          },
        });
        expect(res.statusCode, sample.kind).toBe(201);
        const parsed = IssueSummarySchema.parse(res.json());
        expect(parsed).toMatchObject({
          provider: 'books',
          title: sample.title,
          subtitle: sample.subtitle,
          reportedBy: 'alice',
          target: { kind: sample.kind, id: sample.id },
        });
        createdIds.push(parsed.id);

        // Fallback provider has no threads (400), and status is admin-only (403 for user, 200 for admin).
        const threadRes = await h.app.inject({
          method: 'GET',
          url: `/api/issues/books/${parsed.id}/thread`,
          headers: { cookie: h.alice.cookie },
        });
        expect(threadRes.statusCode).toBe(400);

        const userStatus = await h.app.inject({
          method: 'POST',
          url: `/api/issues/books/${parsed.id}/status`,
          headers: mut(h.alice),
          payload: { status: 'resolved' },
        });
        expect(userStatus.statusCode).toBe(403);

        const adminStatus = await h.app.inject({
          method: 'POST',
          url: `/api/issues/books/${parsed.id}/status`,
          headers: mut(h.admin),
          payload: { status: 'resolved' },
        });
        expect(adminStatus.statusCode).toBe(200);
        expect(adminStatus.json()).toMatchObject({ issueId: parsed.id, status: 'resolved' });
      }

      // Provider info keeps domain='books' for backward compatibility and advertises kindDomains.
      const aliceList = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
      expect(aliceList.statusCode).toBe(200);
      const aliceBody = IssueListResponseSchema.parse(aliceList.json());
      expect(aliceBody.providers.find((p) => p.id === 'books')).toMatchObject({
        id: 'books',
        domain: 'books',
        kindDomains: {
          book: 'books',
          audiobook: 'audiobooks',
          comic: 'comics',
          podcast: 'podcasts',
          music_library_item: 'music_library',
        },
        detailFields: [],
      });
      expect(
        aliceBody.items
          .filter((i) => i.provider === 'books')
          .map((i) => i.target?.kind)
          .sort(),
      ).toEqual(['comic', 'music_library_item', 'podcast']);

      // Bob cannot see Alice's issues; admin sees all.
      const bobList = IssueListResponseSchema.parse(
        (await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.bob.cookie } })).json(),
      );
      expect(bobList.items.filter((i) => i.provider === 'books')).toEqual([]);

      const adminList = IssueListResponseSchema.parse(
        (await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.admin.cookie } })).json(),
      );
      expect(adminList.items.filter((i) => i.provider === 'books')).toHaveLength(3);

      // Unknown kind returns 400.
      const unknownKind = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'movie', id: 'm1', title: 'Matrix' },
          issueType: 'other',
          message: 'Wrong kind',
        },
      });
      expect(unknownKind.statusCode).toBe(400);

      // Feature-denied user: deny 'comics' and 'music_library' for alice.
      const denyRes = await h.app.inject({
        method: 'PUT',
        url: '/api/admin/feature-access/plex:55501',
        headers: mut(h.admin),
        payload: { deniedFeatureIds: ['comics', 'music_library'] },
      });
      expect(denyRes.statusCode).toBe(200);

      for (const deniedKind of ['comic', 'music_library_item'] as const) {
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/issues/books',
          headers: mut(h.alice),
          payload: {
            target: { kind: deniedKind, id: 'x1', title: 'Denied' },
            issueType: 'other',
            message: 'Should be forbidden',
          },
        });
        expect(res.statusCode, deniedKind).toBe(403);
      }

      // Allowed kind (podcast) still works, and unknown kind still returns 400.
      const allowedPodcast = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'podcast', id: 'abs-pod-6', title: 'Allowed Pod' },
          issueType: 'other',
          message: 'Still allowed',
        },
      });
      expect(allowedPodcast.statusCode).toBe(201);

      const unknownWhileDenied = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'bogus', id: 'x1', title: 'Unknown' },
          issueType: 'other',
          message: 'Still 400',
        },
      });
      expect(unknownWhileDenied.statusCode).toBe(400);

      // Denied kinds are filtered out of Alice's /api/issues list and kindDomains.
      const filteredList = IssueListResponseSchema.parse(
        (await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } })).json(),
      );
      expect(filteredList.providers.find((p) => p.id === 'books')?.kindDomains).toEqual({
        book: 'books',
        audiobook: 'audiobooks',
        podcast: 'podcasts',
      });
      expect(
        filteredList.items
          .filter((i) => i.provider === 'books')
          .map((i) => i.target?.kind),
      ).toEqual(['podcast', 'podcast']);

      // When ALL fallback features are denied, the provider is hidden and create returns 403.
      const denyAll = await h.app.inject({
        method: 'PUT',
        url: '/api/admin/feature-access/plex:55501',
        headers: mut(h.admin),
        payload: { deniedFeatureIds: ['books', 'audiobooks', 'comics', 'podcasts', 'music_library'] },
      });
      expect(denyAll.statusCode).toBe(200);

      const hiddenList = IssueListResponseSchema.parse(
        (await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } })).json(),
      );
      expect(hiddenList.providers.map((p) => p.id)).not.toContain('books');
      expect(hiddenList.items.filter((i) => i.provider === 'books')).toEqual([]);

      const deniedCreate = await h.app.inject({
        method: 'POST',
        url: '/api/issues/books',
        headers: mut(h.alice),
        payload: {
          target: { kind: 'podcast', id: 'abs-pod-7', title: 'Denied Now' },
          issueType: 'other',
          message: 'All denied',
        },
      });
      expect(deniedCreate.statusCode).toBe(403);
    });
  });

  describe('a fake provider registered with no core edits', () => {
    it('fakeflix works end to end: list, create, thread, comment, status', async () => {
      const store: { id: string; owner: number; message: string; comments: string[]; status: 'open' | 'resolved' }[] = [];
      const fakeflix: IssueProvider = {
        id: 'fakeflix',
        label: 'Fakeflix',
        domain: 'media',
        maxMessageLength: 50,
        capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
        issueTypes: [{ id: 'buffering', label: 'Buffering' }],
        isConfigured: () => true,
        isValidId: (id) => /^ff-\d+$/.test(id),
        async list(viewer) {
          return store
            .filter((i) => i.owner === viewer.id)
            .map((i) => ({
              provider: 'fakeflix',
              id: i.id,
              title: 'Fake Show',
              issueType: 'buffering',
              status: i.status,
              message: i.message,
              reportedBy: viewer.username,
              createdAt: '2026-06-01T00:00:00Z',
              updatedAt: null,
              commentCount: i.comments.length,
              unread: null,
              target: null,
            }));
        },
        async create(viewer, input) {
          const id = `ff-${store.length + 1}`;
          store.push({ id, owner: viewer.id, message: input.message, comments: [], status: 'open' });
          return {
            provider: 'fakeflix',
            id,
            title: input.target.title ?? '',
            issueType: input.issueType,
            status: 'open',
            message: input.message,
            reportedBy: viewer.username,
            createdAt: '2026-06-01T00:00:00Z',
            updatedAt: null,
            commentCount: 0,
            unread: null,
            target: { kind: input.target.kind, id: input.target.id },
          };
        },
        async thread(viewer, id) {
          const issue = store.find((i) => i.id === id && i.owner === viewer.id);
          if (!issue) throw Object.assign(new Error('nope'), { status: 404 });
          return {
            issueId: issue.id,
            status: issue.status,
            comments: issue.comments.map((body, n) => ({
              id: String(n),
              body,
              authorName: viewer.username,
              isStaff: false,
              mine: true,
              createdAt: '2026-06-01T00:00:00Z',
            })),
            canReopen: issue.status === 'resolved',
            canClose: issue.status === 'open',
          };
        },
        async comment(viewer, id, body) {
          const issue = store.find((i) => i.id === id && i.owner === viewer.id);
          if (!issue) throw Object.assign(new Error('nope'), { status: 404 });
          issue.comments.push(body);
          return {
            id: String(issue.comments.length - 1),
            body,
            authorName: viewer.username,
            isStaff: false,
            mine: true,
            createdAt: '2026-06-01T00:00:00Z',
          };
        },
        async setStatus(viewer, id, status) {
          const issue = store.find((i) => i.id === id && i.owner === viewer.id);
          if (!issue) throw Object.assign(new Error('nope'), { status: 404 });
          issue.status = status;
          return {
            issueId: issue.id,
            status: issue.status,
            comments: [],
            canReopen: status === 'resolved',
            canClose: status === 'open',
          };
        },
      };
      const registry = createIssueProviderRegistry();
      registry.register(fakeflix);
      const h = await setup({ issueProviders: registry });

      const created = await h.app.inject({
        method: 'POST',
        url: '/api/issues/fakeflix',
        headers: mut(h.alice),
        payload: { target: { kind: 'episode', id: 'e1', title: 'Pilot' }, issueType: 'buffering', message: 'Stalls' },
      });
      expect(created.statusCode).toBe(201);
      expect(IssueSummarySchema.parse(created.json()).id).toBe('ff-1');

      const tooLong = await h.app.inject({
        method: 'POST',
        url: '/api/issues/fakeflix',
        headers: mut(h.alice),
        payload: { target: { kind: 'episode', id: 'e1', title: 'Pilot' }, issueType: 'buffering', message: 'y'.repeat(51) },
      });
      expect(tooLong.statusCode).toBe(400);
      expect(tooLong.json()).toEqual({ error: 'Message must be 50 characters or fewer' });

      const list = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: h.alice.cookie } });
      const body = IssueListResponseSchema.parse(list.json());
      expect(body.providers).toEqual([
        {
          id: 'fakeflix',
          label: 'Fakeflix',
          domain: 'media',
          capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
          issueTypes: [{ id: 'buffering', label: 'Buffering' }],
          detailFields: [],
          maxMessageLength: 50,
        },
      ]);
      expect(body.items.map((i) => i.id)).toEqual(['ff-1']);

      const comment = await h.app.inject({
        method: 'POST',
        url: '/api/issues/fakeflix/ff-1/comments',
        headers: mut(h.alice),
        payload: { body: 'Still stalling' },
      });
      expect(comment.statusCode).toBe(201);
      const thread = await h.app.inject({
        method: 'GET',
        url: '/api/issues/fakeflix/ff-1/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(thread.json()).toMatchObject({ issueId: 'ff-1', comments: [{ body: 'Still stalling' }] });
      const status = await h.app.inject({
        method: 'POST',
        url: '/api/issues/fakeflix/ff-1/status',
        headers: mut(h.alice),
        payload: { status: 'resolved' },
      });
      expect(status.json()).toMatchObject({ status: 'resolved' });

      const foreign = await h.app.inject({
        method: 'GET',
        url: '/api/issues/fakeflix/ff-1/thread',
        headers: { cookie: h.bob.cookie },
      });
      expect(foreign.statusCode).toBe(404);
      const badId = await h.app.inject({
        method: 'GET',
        url: '/api/issues/fakeflix/zzz/thread',
        headers: { cookie: h.alice.cookie },
      });
      expect(badId.statusCode).toBe(400);
    });

    it('passes posterUrl and subtitle through GET /api/issues from any registered provider', async () => {
      const customProvider: IssueProvider = {
        id: 'customsrc',
        label: 'Custom Source',
        domain: 'media',
        featureIds: [],
        capabilities: { create: false, threads: false, comment: false, setStatus: false, unread: false },
        issueTypes: [{ id: 'other', label: 'Other' }],
        detailFields: [],
        maxMessageLength: 500,
        isConfigured: () => true,
        isValidId: () => true,
        async list(): Promise<IssueSummary[]> {
          return [
            {
              provider: 'customsrc',
              id: 'cs-1',
              title: 'Severance',
              issueType: 'other',
              status: 'open',
              message: 'Missing audio',
              reportedBy: 'alice',
              createdAt: '2026-02-10T00:00:00.000Z',
              updatedAt: null,
              commentCount: null,
              unread: null,
              subtitle: '2022 · Season 2, Episode 4',
              adminNote: null,
              posterUrl: 'https://image.tmdb.org/t/p/w500/severance.jpg',
              target: { kind: 'tv', id: '95396' },
            },
          ];
        },
        async create() {
          throw new IssueProviderError(400, 'unsupported');
        },
        async thread() {
          throw new IssueProviderError(400, 'unsupported');
        },
        async comment() {
          throw new IssueProviderError(400, 'unsupported');
        },
        async setStatus() {
          throw new IssueProviderError(400, 'unsupported');
        },
      };

      const registry = createIssueProviderRegistry();
      registry.register(customProvider);
      const h = await setup({ issueProviders: registry });

      const res = await h.app.inject({
        method: 'GET',
        url: '/api/issues',
        headers: { cookie: h.admin.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = IssueListResponseSchema.parse(res.json());
      expect(body.items).toEqual([
        expect.objectContaining({
          provider: 'customsrc',
          id: 'cs-1',
          title: 'Severance',
          subtitle: '2022 · Season 2, Episode 4',
          posterUrl: 'https://image.tmdb.org/t/p/w500/severance.jpg',
        }),
      ]);
    });

    it('maps TrackSeerr reporterName, itemType/discoveryId, requestId, and track subtitle', async () => {
      const rows = [
        {
          id: 'ts-track',
          issue_type: 'audio_quality',
          status: 'open',
          media_title: 'Track One',
          problem_details: 'Clips',
          artist: 'Artist A',
          album_title: 'Album A',
          username: 'kenhanson853',
          item_type: 'track',
          discovery_id: 'd1',
          created_at: '2026-02-01T00:00:00Z',
          updated_at: '2026-02-02T00:00:00Z',
          comment_count: 0,
          unread: false,
        },
        {
          id: 'ts-req',
          issue_type: 'request_stuck',
          status: 'open',
          media_title: 'Album B',
          problem_details: 'Stuck',
          artist: 'Artist B',
          request_id: 77,
          username: 'bob',
          created_at: '2026-02-01T00:00:00Z',
          updated_at: '2026-02-02T00:00:00Z',
          comment_count: 0,
          unread: false,
        },
        {
          id: 'ts-plain',
          issue_type: 'other',
          status: 'open',
          media_title: 'Plain',
          problem_details: 'Something',
          artist: 'Artist C',
          created_at: '2026-02-01T00:00:00Z',
          updated_at: '2026-02-02T00:00:00Z',
          comment_count: 0,
          unread: false,
        },
      ];
      const customTrackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = urlOf(input);
        if (url.pathname === '/api/issues') {
          return json({ items: rows });
        }
        return new Response('Not found', { status: 404 });
      });
      const h = await setup({
        trackseerr: createTrackseerrClient({
          config: loadConfig({
            NODE_ENV: 'test',
            COOKIE_SECURE: 'false',
            TRACKSEERR_URL: 'http://192.168.1.10:5251',
            TRACKSEERR_API_KEY: 'trackseerr-secret-key',
          }),
          fetchImpl: customTrackseerrFetch,
        }),
      });
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/issues',
        headers: { cookie: h.alice.cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = IssueListResponseSchema.parse(res.json());
      const tsItems = body.items.filter((i) => i.provider === 'trackseerr');
      expect(tsItems.find((i) => i.id === 'ts-track')).toMatchObject({
        reportedBy: 'kenhanson853',
        target: { kind: 'track', id: 'd1' },
        subtitle: 'Artist A · Album A',
      });
      expect(tsItems.find((i) => i.id === 'ts-req')).toMatchObject({
        reportedBy: 'bob',
        target: { kind: 'request', id: '77' },
        subtitle: 'Artist B',
      });
      expect(tsItems.find((i) => i.id === 'ts-plain')).toMatchObject({
        reportedBy: 'alice',
        target: null,
        subtitle: 'Artist C',
      });
    });

    it('validates posterUrl on POST /api/issues/:provider before calling the source', async () => {
      const createSpy = vi.fn<NonNullable<IssueProvider['create']>>(async (viewer, input) => ({
        provider: 'customposter',
        id: 'cp-1',
        title: input.target.title ?? 'Untitled',
        issueType: input.issueType,
        status: 'open',
        message: input.message,
        reportedBy: viewer.username,
        createdAt: '2026-02-10T00:00:00.000Z',
        updatedAt: null,
        commentCount: null,
        unread: null,
        subtitle: input.target.subtitle ?? null,
        adminNote: null,
        posterUrl: input.target.posterUrl ?? null,
        target: { kind: input.target.kind, id: input.target.id },
      }));
      const customProvider: IssueProvider = {
        id: 'customposter',
        label: 'Custom Poster',
        domain: 'media',
        featureIds: [],
        capabilities: { create: true, threads: false, comment: false, setStatus: false, unread: false },
        issueTypes: [{ id: 'other', label: 'Other' }],
        detailFields: [],
        maxMessageLength: 500,
        isConfigured: () => true,
        isValidId: () => true,
        async list() {
          return [];
        },
        create: createSpy,
        async thread() {
          throw new IssueProviderError(400, 'unsupported');
        },
        async comment() {
          throw new IssueProviderError(400, 'unsupported');
        },
        async setStatus() {
          throw new IssueProviderError(400, 'unsupported');
        },
      };
      const registry = createIssueProviderRegistry();
      registry.register(customProvider);
      const h = await setup({ issueProviders: registry });

      const okRes = await h.app.inject({
        method: 'POST',
        url: '/api/issues/customposter',
        headers: mut(h.alice),
        payload: {
          target: {
            kind: 'album',
            id: 'a1',
            title: 'Discovery',
            posterUrl: '/api/music-library/navidrome/cover/a1',
          },
          issueType: 'other',
          message: 'Cover check',
        },
      });
      expect(okRes.statusCode).toBe(201);
      expect(IssueSummarySchema.parse(okRes.json())).toMatchObject({
        posterUrl: '/api/music-library/navidrome/cover/a1',
      });
      expect(createSpy).toHaveBeenCalledTimes(1);

      for (const badPoster of [
        '/api/%2e%2e/admin',
        '/api/%2E%2E/x',
        '/api/audiobooks/1/download',
        '/api/./x',
      ]) {
        const res = await h.app.inject({
          method: 'POST',
          url: '/api/issues/customposter',
          headers: mut(h.alice),
          payload: {
            target: { kind: 'album', id: 'a1', title: 'Discovery', posterUrl: badPoster },
            issueType: 'other',
            message: 'Cover check',
          },
        });
        expect(res.statusCode).toBe(400);
      }
      expect(createSpy).toHaveBeenCalledTimes(1);

      const badRes = await h.app.inject({
        method: 'POST',
        url: '/api/issues/customposter',
        headers: mut(h.alice),
        payload: {
          target: {
            kind: 'album',
            id: 'a1',
            title: 'Discovery',
            posterUrl: 'https://evil.example/x.png',
          },
          issueType: 'other',
          message: 'Cover check',
        },
      });
      expect(badRes.statusCode).toBe(400);
      expect(createSpy).toHaveBeenCalledTimes(1);
    });
  });
});

describe('issue poster and cover helpers', () => {
  it('isRenderableIssuePoster accepts TMDB images and cover routes but not look-alike hosts or other routes', () => {
    expect(isRenderableIssuePoster('https://image.tmdb.org/t/p/w342/abc.jpg')).toBe(true);
    expect(isRenderableIssuePoster('/api/books/12/cover')).toBe(true);
    expect(isRenderableIssuePoster('https://image.tmdb.org.evil.com/x.jpg')).toBe(false);
    expect(isRenderableIssuePoster('/api/audiobooks/1/download')).toBe(false);
  });

  it('coverUrlFor derives a library cover only for numeric book ids and never for request-sourced ids', () => {
    expect(coverUrlFor('book', 'request:OL1W')).toBeNull();
    expect(coverUrlFor('book', 'OL1W')).toBeNull();
    expect(coverUrlFor('book', '42')).toBe('/api/books/42/cover');
    expect(coverUrlFor('audiobook', 'request:abs-1')).toBeNull();
  });
});
