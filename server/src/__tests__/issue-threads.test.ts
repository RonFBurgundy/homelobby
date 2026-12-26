import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { IssueCommentSchema, IssueThreadResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

const JSON_HEADERS = { 'content-type': 'application/json' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function urlOf(input: Parameters<typeof fetch>[0]): URL {
  return new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

describe('Issue comment threads (Seerr + TrackSeerr)', () => {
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
    readonly trackseerrFetch?: typeof fetch;
    readonly role?: 'user' | 'admin';
    readonly plexUserId?: string;
    readonly username?: string;
  }): Promise<{ app: FastifyInstance; cookie: string; csrf: string }> {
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
      plexUserId: opts.plexUserId ?? '55501',
      username: opts.username ?? 'alice',
      email: `${opts.username ?? 'alice'}@example.com`,
      thumb: null,
      role: opts.role ?? 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({ config, fetchImpl: opts.seerrFetch }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      logger: false,
    });
    return {
      app,
      cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrf: session.csrfToken,
    };
  }

  function seerrIssue(creator: { id: number; plexId: string }, status = 1): Record<string, unknown> {
    return {
      id: 101,
      issueType: 2,
      status,
      message: 'Audio out of sync',
      createdAt: '2026-01-01T00:00:00.000Z',
      createdBy: creator,
      comments: [
        {
          id: 12,
          message: 'We are looking into it',
          createdAt: '2026-01-02T00:00:00.000Z',
          user: { id: 1, displayName: 'Admin Ann' },
        },
        {
          id: 11,
          message: 'Still broken',
          createdAt: '2026-01-01T12:00:00.000Z',
          user: { id: 7, plexUsername: 'alice' },
        },
      ],
    };
  }

  function makeSeerrFetch(
    issue: Record<string, unknown>,
    persistComments = true,
  ): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = urlOf(input);
      const method = init?.method ?? 'GET';
      if (url.pathname === '/api/v1/user') {
        return json({ results: [{ id: 7, plexId: '55501', plexUsername: 'alice' }] });
      }
      if (url.pathname === '/api/v1/issue/101' && method === 'GET') {
        return json(issue);
      }
      if (url.pathname === '/api/v1/issue/101/comment' && method === 'POST') {
        if (persistComments) {
          const posted = JSON.parse(String(init?.body)) as { message: string };
          (issue['comments'] as Record<string, unknown>[]).push({
            id: 13,
            message: posted.message,
            createdAt: '2026-01-03T00:00:00.000Z',
            user: { id: 7, plexUsername: 'alice' },
          });
        }
        return json({});
      }
      if (/^\/api\/v1\/issue\/101\/(resolved|open)$/.test(url.pathname) && method === 'POST') {
        return json(issue);
      }
      return new Response('Not found', { status: 404 });
    });
  }

  function mutations(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>): string[] {
    return fetchMock.mock.calls
      .filter(([, init]) => (init?.method ?? 'GET') === 'POST')
      .map(([input]) => urlOf(input).pathname);
  }

  it('Seerr: thread GET maps own vs staff comments oldest-first and acts as the user', async () => {
    const seerrFetch = makeSeerrFetch(seerrIssue({ id: 7, plexId: '55501' }));
    const ctx = await setupApp({ seerrFetch });

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/issues/101/comments',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const thread = IssueThreadResponseSchema.parse(res.json());
    expect(thread).toMatchObject({
      issueId: '101',
      status: 'open',
      canClose: true,
      canReopen: false,
    });
    expect(thread.comments).toEqual([
      {
        id: '11',
        body: 'Still broken',
        authorName: 'alice',
        isStaff: false,
        mine: true,
        createdAt: '2026-01-01T12:00:00.000Z',
      },
      {
        id: '12',
        body: 'We are looking into it',
        authorName: 'Admin Ann',
        isStaff: true,
        mine: false,
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ]);
    const issueCall = seerrFetch.mock.calls.find(
      ([input]) => urlOf(input).pathname === '/api/v1/issue/101',
    );
    expect(headerOf(issueCall?.[1], 'X-API-User')).toBe('7');
  });

  it('Seerr: admin viewing another user issue marks reporter comment as non-staff and own comment as staff + mine', async () => {
    const issue = seerrIssue({ id: 7, plexId: '55501' });
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.pathname === '/api/v1/user') {
        return json({
          results: [
            { id: 1, plexId: '11111', plexUsername: 'admin' },
            { id: 7, plexId: '55501', plexUsername: 'alice' },
          ],
        });
      }
      if (url.pathname === '/api/v1/issue/101') {
        return json(issue);
      }
      return new Response('Not found', { status: 404 });
    });
    const ctx = await setupApp({
      seerrFetch,
      role: 'admin',
      plexUserId: '11111',
      username: 'admin',
    });

    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/issues/101/comments',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const thread = IssueThreadResponseSchema.parse(res.json());
    expect(thread.comments).toEqual([
      {
        id: '11',
        body: 'Still broken',
        authorName: 'alice',
        isStaff: false,
        mine: false,
        createdAt: '2026-01-01T12:00:00.000Z',
      },
      {
        id: '12',
        body: 'We are looking into it',
        authorName: 'Admin Ann',
        isStaff: true,
        mine: true,
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ]);
  });

  it('Seerr: another user\'s issue is a 404 and nothing is ever posted upstream', async () => {
    const seerrFetch = makeSeerrFetch(seerrIssue({ id: 9, plexId: '99999' }));
    const ctx = await setupApp({ seerrFetch });
    const headers = { cookie: ctx.cookie, [CSRF_HEADER_NAME]: ctx.csrf };

    const get = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/issues/101/comments',
      headers,
    });
    const comment = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues/101/comments',
      headers,
      payload: { body: 'hello' },
    });
    const status = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues/101/status',
      headers,
      payload: { status: 'resolved' },
    });
    expect([get.statusCode, comment.statusCode, status.statusCode]).toEqual([404, 404, 404]);
    expect(get.json()).toEqual({ error: 'Issue not found' });
    expect(mutations(seerrFetch)).toEqual([]);
  });

  it('Seerr: comment and status POST require CSRF, send X-API-User, hit the right paths', async () => {
    const seerrFetch = makeSeerrFetch(seerrIssue({ id: 7, plexId: '55501' }));
    const ctx = await setupApp({ seerrFetch });

    const noCsrfComment = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues/101/comments',
      headers: { cookie: ctx.cookie },
      payload: { body: 'hi' },
    });
    const noCsrfStatus = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues/101/status',
      headers: { cookie: ctx.cookie },
      payload: { status: 'resolved' },
    });
    expect(noCsrfComment.statusCode).toBe(403);
    expect(noCsrfStatus.statusCode).toBe(403);
    expect(mutations(seerrFetch)).toEqual([]);

    const headers = { cookie: ctx.cookie, [CSRF_HEADER_NAME]: ctx.csrf };
    const commentRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues/101/comments',
      headers,
      payload: { body: '  Thanks  ' },
    });
    expect(commentRes.statusCode).toBe(201);
    expect(IssueCommentSchema.parse(commentRes.json())).toMatchObject({
      id: '13',
      body: 'Thanks',
      mine: true,
    });

    const statusRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues/101/status',
      headers,
      payload: { status: 'resolved' },
    });
    expect(statusRes.statusCode).toBe(200);
    IssueThreadResponseSchema.parse(statusRes.json());

    expect(mutations(seerrFetch)).toEqual([
      '/api/v1/issue/101/comment',
      '/api/v1/issue/101/resolved',
    ]);
    const posts = seerrFetch.mock.calls.filter(([, init]) => init?.method === 'POST');
    for (const [, init] of posts) {
      expect(headerOf(init, 'X-API-User')).toBe('7');
    }
    expect(JSON.parse(String(posts[0]?.[1]?.body))).toEqual({ message: 'Thanks' });

    const badId = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/media/issues/abc/comments',
      headers: { cookie: ctx.cookie },
    });
    expect(badId.statusCode).toBe(400);
  });

  it('Seerr: comment POST returns 502 when the follow-up GET lacks the new comment', async () => {
    const seerrFetch = makeSeerrFetch(seerrIssue({ id: 7, plexId: '55501' }), false);
    const ctx = await setupApp({ seerrFetch });
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/media/issues/101/comments',
      headers: { cookie: ctx.cookie, [CSRF_HEADER_NAME]: ctx.csrf },
      payload: { body: 'Never stored' },
    });
    expect(res.statusCode).toBe(502);
  });

  function makeTrackseerrFetch(overrides: {
    readonly seen?: Response;
    readonly commentPost?: Response;
    readonly issue?: Response;
  } = {}): ReturnType<typeof vi.fn<typeof fetch>> {
    return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = urlOf(input);
      const method = init?.method ?? 'GET';
      if (url.pathname === '/api/issues/iss-1' && method === 'GET') {
        return overrides.issue ?? json({ id: 'iss-1', status: 'resolved' });
      }
      if (url.pathname === '/api/issues/iss-1/comments' && method === 'GET') {
        return json([
          {
            id: 'c1',
            issue_id: 'iss-1',
            body: 'Fixed it',
            created_at: '2026-12-01T00:00:00Z',
            is_admin: true,
            username: 'alice',
            mine: false,
          },
          {
            id: 'c2',
            issue_id: 'iss-1',
            body: 'Thanks',
            created_at: '2026-12-02T00:00:00Z',
            is_admin: false,
            username: 'alice',
            mine: true,
          },
        ]);
      }
      if (url.pathname === '/api/issues/iss-1/seen' && method === 'POST') {
        return overrides.seen ?? json({ id: 'iss-1', unread: false });
      }
      if (url.pathname === '/api/issues/iss-1/comments' && method === 'POST') {
        return (
          overrides.commentPost ??
          json(
            {
              id: 'c3',
              issue_id: 'iss-1',
              body: 'Hello',
              created_at: '2026-12-03T00:00:00Z',
              is_admin: false,
              username: 'alice',
              mine: true,
            },
            201,
          )
        );
      }
      if (url.pathname === '/api/issues/iss-1/status' && method === 'POST') {
        return json({ id: 'iss-1', status: 'open' });
      }
      return json({ detail: 'Media issue not found' }, 404);
    });
  }

  it('TrackSeerr: thread GET reads issue, comments, then marks seen; failing /seen still 200', async () => {
    const trackseerrFetch = makeTrackseerrFetch({ seen: json({ detail: 'boom' }, 500) });
    const ctx = await setupApp({ trackseerrFetch });
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/music/issues/iss-1/comments',
      headers: { cookie: ctx.cookie },
    });
    expect(res.statusCode).toBe(200);
    const thread = IssueThreadResponseSchema.parse(res.json());
    expect(thread).toMatchObject({ issueId: 'iss-1', status: 'resolved', canReopen: true, canClose: false });
    expect(thread.comments.map((c) => [c.id, c.isStaff, c.mine, c.authorName])).toEqual([
      ['c1', true, false, 'alice'],
      ['c2', false, true, 'alice'],
    ]);
    const paths = trackseerrFetch.mock.calls.map(([input]) => urlOf(input).pathname);
    const issueIdx = paths.indexOf('/api/issues/iss-1');
    const commentsIdx = paths.indexOf('/api/issues/iss-1/comments');
    const seenIdx = paths.indexOf('/api/issues/iss-1/seen');
    expect(issueIdx).toBeGreaterThanOrEqual(0);
    expect(commentsIdx).toBeGreaterThanOrEqual(0);
    expect(seenIdx).toBeGreaterThan(Math.max(issueIdx, commentsIdx));
  });

  it('TrackSeerr: comment POST and status POST work with CSRF and refetch the thread', async () => {
    const trackseerrFetch = makeTrackseerrFetch();
    const ctx = await setupApp({ trackseerrFetch });
    const headers = { cookie: ctx.cookie, [CSRF_HEADER_NAME]: ctx.csrf };

    const noCsrf = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/music/issues/iss-1/comments',
      headers: { cookie: ctx.cookie },
      payload: { body: 'Hello' },
    });
    expect(noCsrf.statusCode).toBe(403);

    const commentRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/music/issues/iss-1/comments',
      headers,
      payload: { body: 'Hello' },
    });
    expect(commentRes.statusCode).toBe(201);
    expect(IssueCommentSchema.parse(commentRes.json())).toMatchObject({ id: 'c3', mine: true, isStaff: false });

    const statusRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/music/issues/iss-1/status',
      headers,
      payload: { status: 'open' },
    });
    expect(statusRes.statusCode).toBe(200);
    IssueThreadResponseSchema.parse(statusRes.json());
    const statusCall = trackseerrFetch.mock.calls.find(
      ([input, init]) => urlOf(input).pathname === '/api/issues/iss-1/status' && init?.method === 'POST',
    );
    expect(JSON.parse(String(statusCall?.[1]?.body))).toEqual({ status: 'open' });
  });

  it('TrackSeerr: upstream 404 -> 404, comment 429 -> 429, bad id/body -> 400 without upstream call', async () => {
    const trackseerrFetch = makeTrackseerrFetch({
      issue: json({ detail: 'Media issue iss-1 not found' }, 404),
      commentPost: json({ detail: 'This issue already has 200 comments' }, 429),
    });
    const ctx = await setupApp({ trackseerrFetch });
    const headers = { cookie: ctx.cookie, [CSRF_HEADER_NAME]: ctx.csrf };

    const notFound = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/music/issues/iss-1/comments',
      headers: { cookie: ctx.cookie },
    });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.json()).toEqual({ error: 'Issue not found' });

    const limited = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/music/issues/iss-1/comments',
      headers,
      payload: { body: 'one more' },
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toEqual({ error: 'Comment limit reached' });

    const callsBefore = trackseerrFetch.mock.calls.length;
    const badId = await ctx.app.inject({
      method: 'GET',
      url: '/api/requests/music/issues/..%2Fx/comments',
      headers: { cookie: ctx.cookie },
    });
    const dotId = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/music/issues/a.b/status',
      headers,
      payload: { status: 'open' },
    });
    const emptyBody = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/music/issues/iss-1/comments',
      headers,
      payload: { body: '   ' },
    });
    const badStatus = await ctx.app.inject({
      method: 'POST',
      url: '/api/requests/music/issues/iss-1/status',
      headers,
      payload: { status: 'wont_fix' },
    });
    expect(badId.statusCode).toBe(400);
    expect(dotId.statusCode).toBe(400);
    expect(emptyBody.statusCode).toBe(400);
    expect(badStatus.statusCode).toBe(400);
    expect(trackseerrFetch.mock.calls.length).toBe(callsBefore);
  });
});
