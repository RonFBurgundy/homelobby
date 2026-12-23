import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createBookRequest, getBookRequestById } from '../db/bookRequests.js';
import { resetCorruptValueWarnings } from '../db/corruptData.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/seerr.js';
import { PLEX_PIN_COOKIE_NAME } from '../routes/auth.js';
import type { PlexAuthClient } from '../services/plexAuth.js';
import {
  createOnboardingRegistry,
  createOnboardingService,
  DEFAULT_ONBOARDING_LINK_HOSTS,
  type OnboardingTemplate,
} from '../services/onboarding/index.js';
import { createSeerrIssueProvider } from '../services/issues/sources/seerr.js';

afterEach(() => {
  vi.restoreAllMocks();
  resetCorruptValueWarnings();
});

function newUser(db: ReturnType<typeof openDatabase>, name: string, plexId: string, role: 'admin' | 'user'): AuthUser {
  return upsertUser(db, { plexUserId: plexId, username: name, email: `${name}@example.com`, thumb: null, role });
}

describe('corrupt stored values are logged (finding 12)', () => {
  it('warns once with table/column/row id for an unknown kind/status, keeping the safe default', () => {
    const db = openDatabase(':memory:');
    const user = newUser(db, 'alice', '1', 'user');
    const created = createBookRequest(db, user, {
      kind: 'ebook',
      title: 'Title',
      authors: ['A'],
      note: '',
    } as Parameters<typeof createBookRequest>[2]);
    db.pragma('ignore_check_constraints = ON');
    db.prepare("UPDATE book_requests SET kind = 'weird', status = 'odd', authors = '{not json' WHERE id = ?").run(
      created.id,
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const first = getBookRequestById(db, created.id);
    expect(first).toMatchObject({ kind: 'ebook', status: 'pending', authors: [] });
    getBookRequestById(db, created.id);

    const lines = warn.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
    expect(lines).toHaveLength(3);
    expect(lines.map((l) => l['column']).sort()).toEqual(['authors', 'kind', 'status']);
    for (const l of lines) {
      expect(l).toMatchObject({ table: 'book_requests', rowId: created.id });
    }
    expect(JSON.stringify(lines)).not.toContain('not json');
    db.close();
  });
});

describe('seerr issue list scoping and cache (finding 13)', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    SEERR_URL: 'http://192.168.1.10:5055',
    SEERR_API_KEY: 'seerr-secret-key',
  });
  const json = (body: unknown): Response =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const mk = (id: string, name: string, role: 'admin' | 'user', n: number): AuthUser => ({
    id: n,
    plexUserId: id,
    authProvider: 'plex',
    subject: null,
    username: name,
    email: null,
    thumb: null,
    role,
  });
  const alice = mk('55501', 'alice', 'user', 1);
  const admin = mk('55509', 'root', 'admin', 2);
  const issue = (id: number, creator: number, plex: string, name: string): Record<string, unknown> => ({
    id,
    issueType: 1,
    status: 1,
    message: `m${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: { id: creator, plexId: plex, plexUsername: name },
    media: { tmdbId: id, mediaType: 'movie', title: `M${id}` },
  });

  function setup() {
    let issueCalls = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/v1/issue') && (init?.method ?? 'GET') === 'GET') {
        issueCalls += 1;
        return json({ pageInfo: { pages: 1 }, results: [issue(1, 7, '55501', 'alice'), issue(2, 9, '99999', 'bob')] });
      }
      if (url.includes('/api/v1/issue')) {
        return json({ id: 303 });
      }
      return json({
        results: [
          { id: 7, plexId: '55501', plexUsername: 'alice' },
          { id: 1, plexId: '55509', plexUsername: 'root' },
        ],
      });
    });
    const seerr = createSeerrClient({ config, fetchImpl });
    return { seerr, provider: createSeerrIssueProvider({ seerr }), calls: () => issueCalls };
  }

  it('admin with allUsers sees every issue with its reporter; a user only their own', async () => {
    const { provider } = setup();
    const all = await provider.list(admin, { allUsers: true });
    expect(all.map((i) => [i.id, i.reportedBy])).toEqual([
      ['1', 'alice'],
      ['2', 'bob'],
    ]);
    const own = await provider.list(alice, { allUsers: false });
    expect(own.map((i) => i.id)).toEqual(['1']);
  });

  it('a non-admin cannot widen scope with allUsers', async () => {
    const { provider } = setup();
    const own = await provider.list(alice, { allUsers: true });
    expect(own.map((i) => i.id)).toEqual(['1']);
  });

  it('caches the paged list per scope for 30s and drops it on a write', async () => {
    const { seerr, provider, calls } = setup();
    await provider.list(alice, { allUsers: false });
    await provider.list(alice, { allUsers: false });
    expect(calls()).toBe(1);
    await provider.list(admin, { allUsers: true });
    expect(calls()).toBe(2);
    await provider.list(admin, { allUsers: true });
    expect(calls()).toBe(2);
    await seerr.createIssue(alice, { mediaDbId: 5, issueType: 'video', message: 'broken stream' });
    await provider.list(alice, { allUsers: false });
    expect(calls()).toBe(3);
  });
});

describe('onboarding check cache and cancellation (finding 15)', () => {
  const hosts = DEFAULT_ONBOARDING_LINK_HOSTS;
  const tpl = (over: Partial<OnboardingTemplate> & { id: string }): OnboardingTemplate => ({
    serviceSlug: 'fakeflix',
    placements: ['music'],
    defaultTitle: 't',
    defaultBody: 'b',
    actionLabel: 'Go',
    action: { type: 'route', route: '#/account' },
    enabledByDefault: true,
    ...over,
  });

  it('serves repeat checks from a 60s per-user cache and invalidates on dismiss', async () => {
    const db = openDatabase(':memory:');
    const user = newUser(db, 'u', '1', 'user');
    const isComplete = vi.fn(async () => false);
    const registry = createOnboardingRegistry({ linkHosts: hosts });
    registry.register(tpl({ id: 'a.card', isComplete }));
    registry.register(tpl({ id: 'b.card' }));
    let clock = 1_000;
    const service = createOnboardingService({ registry, db, providers: {}, log: { warn: vi.fn() }, now: () => clock });
    await service.cardsFor(user, 'music');
    await service.cardsFor(user, 'music');
    expect(isComplete).toHaveBeenCalledTimes(1);
    clock += 61_000;
    await service.cardsFor(user, 'music');
    expect(isComplete).toHaveBeenCalledTimes(2);
    await service.dismiss(user, 'b.card');
    await service.cardsFor(user, 'music');
    expect(isComplete).toHaveBeenCalledTimes(3);
    db.close();
  });

  it('aborts the check signal when the budget elapses and does not cache the failure', async () => {
    const db = openDatabase(':memory:');
    const user = newUser(db, 'u', '1', 'user');
    let aborted = false;
    const isComplete = vi.fn(
      (ctx: { readonly signal?: AbortSignal }) =>
        new Promise<boolean>(() => {
          ctx.signal?.addEventListener('abort', () => {
            aborted = true;
          });
        }),
    );
    const registry = createOnboardingRegistry({ linkHosts: hosts });
    registry.register(tpl({ id: 'slow.card', isComplete }));
    const service = createOnboardingService({
      registry,
      db,
      providers: {},
      log: { warn: vi.fn() },
      checkBudgetMs: 20,
    });
    const cards = await service.cardsFor(user, 'music');
    expect(cards.map((c) => c.id)).toEqual(['slow.card']);
    expect(aborted).toBe(true);
    await service.cardsFor(user, 'music');
    expect(isComplete).toHaveBeenCalledTimes(2);
    db.close();
  });
});

describe('plex sign-in identity source (finding 16)', () => {
  it('writes source signin on sign-in', async () => {
    const db = openDatabase(':memory:');
    const plexAuth: PlexAuthClient = {
      createPin: async () => ({ pinId: 777, code: 'WXYZ', authUrl: 'https://app.plex.tv/x' }),
      checkPin: async () => ({ authToken: 'tok' }),
      getPlexUser: async () => ({ plexUserId: '1001', authProvider: 'plex', username: 'alice', email: 'alice@example.com', thumb: null }),
      verifyServerAccess: async () => ({ allowed: true, role: 'admin' }),
      listDirectoryUsers: async () => [],
    };
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', PLEX_SERVER_URL: 'http://plex.local:32400', PLEX_SERVER_TOKEN: 'server-token' }),
      db,
      plexAuth,
      logger: false,
    });
    const pin = await app.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    const pinCookie = pin.cookies.find((c) => c.name === PLEX_PIN_COOKIE_NAME)?.value ?? '';
    const poll = await app.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      payload: { pinId: 777 },
      cookies: { [PLEX_PIN_COOKIE_NAME]: pinCookie },
    });
    expect(poll.statusCode).toBe(200);
    const row = db
      .prepare<[], { source: string }>("SELECT source FROM external_identities WHERE integration = 'plex'")
      .get();
    expect(row?.source).toBe('signin');
    await app.close();
    db.close();
  });
});

describe('admins can open and comment on any Seerr issue thread', () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    SEERR_URL: 'http://192.168.1.10:5055',
    SEERR_API_KEY: 'seerr-secret-key',
  });
  const mk = (plex: string, name: string, role: 'admin' | 'user', id: number): AuthUser => ({
    id,
    plexUserId: plex,
    authProvider: 'plex',
    subject: null,
    username: name,
    email: null,
    thumb: null,
    role,
  });
  const admin = mk('55509', 'root', 'admin', 2);
  const bob = mk('55502', 'bob', 'user', 3);

  function setup() {
    const comments: Array<Record<string, unknown>> = [];
    const posted: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const method = init?.method ?? 'GET';
      const res = (b: unknown): Response =>
        new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.pathname === '/api/v1/user') {
        return res({
          results: [
            { id: 1, plexId: '55509', plexUsername: 'root' },
            { id: 8, plexId: '55502', plexUsername: 'bob' },
            { id: 7, plexId: '55501', plexUsername: 'alice' },
          ],
        });
      }
      if (url.pathname === '/api/v1/issue/101/comment' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { message: string };
        posted.push(body.message);
        comments.push({ id: 5, message: body.message, createdAt: '2026-01-02T00:00:00.000Z', user: { id: 1 } });
        return res({});
      }
      if (url.pathname === '/api/v1/issue/101') {
        return res({
          id: 101,
          status: 1,
          createdBy: { id: 7, plexId: '55501' },
          comments,
        });
      }
      return res({});
    });
    return { seerr: createSeerrClient({ config, fetchImpl }), posted };
  }

  it('admin reads and comments on another user issue', async () => {
    const { seerr, posted } = setup();
    const thread = await seerr.getIssueThread(admin, 101);
    expect(thread.issueId).toBe('101');
    const comment = await seerr.addIssueComment(admin, 101, 'looking into it');
    expect(comment).toMatchObject({ body: 'looking into it', mine: true });
    expect(posted).toEqual(['looking into it']);
  });

  it('non-admin still gets 404 for someone else issue and cannot comment', async () => {
    const { seerr, posted } = setup();
    await expect(seerr.getIssueThread(bob, 101)).rejects.toMatchObject({ status: 404 });
    await expect(seerr.addIssueComment(bob, 101, 'hi')).rejects.toMatchObject({ status: 404 });
    expect(posted).toEqual([]);
  });

  it('admin status changes on another user issue stay refused', async () => {
    const { seerr } = setup();
    await expect(seerr.setIssueStatus(admin, 101, 'resolved')).rejects.toMatchObject({ status: 404 });
  });
});
