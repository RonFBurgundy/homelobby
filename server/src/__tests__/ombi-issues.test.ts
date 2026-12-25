import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { createOmbiClient, type OmbiClient } from '../providers/ombi.js';
import { createOmbiIssueProvider } from '../services/issues/sources/ombi.js';
import { createSeerrIssueProvider } from '../services/issues/sources/seerr.js';
import { createIssueProviderRegistry } from '../services/issues/registry.js';
import { IssueProviderError } from '../services/issues/types.js';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const USERS: ReadonlyArray<Record<string, unknown>> = [
  { id: 'u-admin', userName: 'Admin', userType: 2, providerUserId: '777', claims: [{ value: 'Admin', enabled: true }] },
  { id: 'u-alice', userName: 'alice', userType: 2, providerUserId: '1234', claims: [] },
  { id: 'u-carol', userName: 'carol', userType: 2, providerUserId: '5555', claims: [] },
];

const CATEGORIES = [
  { id: 1, value: 'Video' },
  { id: 2, value: 'Audio' },
  { id: 3, value: 'Other' },
];

const row = (id: number, by: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `Title ${id}`,
  requestType: 1,
  providerId: '603',
  subject: 'Video',
  description: `Broken ${id}`,
  issueCategoryId: 1,
  issueCategory: { id: 1, value: 'Video', secretPath: '/mnt/media' },
  status: 0,
  createdDate: `2026-12-0${id}T10:00:00Z`,
  userReportedId: by,
  internalPath: '/mnt/media/movie.mkv',
  ...extra,
});

function user(id: number, plexId: string, role: 'user' | 'admin' = 'user'): AuthUser {
  return {
    id,
    plexUserId: plexId,
    username: `user${id}`,
    email: `u${id}@example.com`,
    thumb: null,
    role,
    authProvider: 'plex',
  } as unknown as AuthUser;
}
const alice = user(2, '1234');
const admin = user(1, '777', 'admin');
const stranger = user(9, '9999');

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

function setup(
  overrides: {
    issues?: unknown[];
    users?: ReadonlyArray<Record<string, unknown>>;
    comments?: ReadonlyArray<Record<string, unknown>>;
    failOn?: (path: string, method: string) => Response | null;
  } = {},
) {
  const seen: Seen[] = [];
  const issues = overrides.issues ?? [row(1, 'u-alice'), row(2, 'u-carol'), row(3, 'u-alice', { status: 2 })];
  const users = overrides.users ?? USERS;
  const comments = overrides.comments ?? [
    { id: 10, comment: 'Which scene?', date: '2026-12-02T10:00:00Z', username: 'Admin', adminComment: true, userId: 'x' },
    { id: 11, comment: 'The ending', date: '2026-12-03T10:00:00Z', username: 'alice', adminComment: false },
  ];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const path = url.pathname;
    seen.push({
      method,
      path,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    });
    const forced = overrides.failOn?.(path, method);
    if (forced) return forced;
    if (path === '/api/v1/Identity/Users') return json(users);
    if (path === '/api/v1/Issues/categories') return json(CATEGORIES);
    if (path === '/api/v1/Issues' && method === 'GET') return json(issues);
    if (path === '/api/v1/Issues' && method === 'POST') return json(42);
    const one = /^\/api\/v1\/Issues\/(\d+)$/.exec(path);
    if (one && method === 'GET') {
      const found = issues.find((i) => (i as { id: number }).id === Number(one[1]));
      return found ? json(found) : new Response(null, { status: 204 });
    }
    if (/\/comments$/.test(path) && method === 'GET') {
      return json(comments);
    }
    if (path === '/api/v1/Issues/comments') return json({ id: 12, comment: 'hello', date: '2026-12-04T10:00:00Z' });
    if (path === '/api/v1/Issues/status') return json(true);
    return new Response('nope', { status: 500 });
  });
  const client = createOmbiClient({ baseUrl: 'http://192.168.1.30:3579', apiKey: 'k'.repeat(20), fetchImpl });
  let active = true;
  const provider = createOmbiIssueProvider({ ombi: client, isActive: () => active });
  return { client, provider, seen, setActive: (v: boolean) => (active = v) };
}

describe('Ombi issues', () => {
  it('lists only the viewer own issues, and all of them for an admin', async () => {
    const { provider } = setup();
    const mine = await provider.list(alice, { allUsers: false });
    expect(mine.map((i) => i.id)).toEqual(['3', '1']);
    expect(mine[0]).toMatchObject({ provider: 'ombi', status: 'resolved', issueType: 'video', reportedBy: 'alice' });
    expect(mine[1]?.target).toEqual({ kind: 'movie', id: '603' });
    expect((await provider.list(admin, { allUsers: true })).map((i) => i.id)).toEqual(['3', '2', '1']);
    expect((await provider.list(admin, { allUsers: false })).length).toBe(0);
    // A non-admin cannot widen the list; an unlinked user sees nothing.
    expect((await provider.list(alice, { allUsers: true })).length).toBe(2);
    expect(await provider.list(stranger, { allUsers: false })).toEqual([]);
  });

  it('exposes only whitelisted fields', async () => {
    const { provider } = setup();
    const text = JSON.stringify(await provider.list(admin, { allUsers: true }));
    expect(text).not.toContain('/mnt/media');
    expect(text).not.toContain('secretPath');
  });

  it('creates an issue as the linked user with Ombi enum values and a matching category', async () => {
    const { provider, seen } = setup();
    const created = await provider.create(alice, {
      target: { kind: 'tv', id: '1399', title: 'Show' },
      issueType: 'audio',
      message: 'No sound',
    });
    expect(created).toMatchObject({ provider: 'ombi', id: '42', status: 'open', title: 'Show' });
    const post = seen.find((s) => s.method === 'POST' && s.path === '/api/v1/Issues');
    expect(post?.headers['UserName']).toBe('alice');
    expect(post?.body).toMatchObject({
      requestType: 0,
      providerId: '1399',
      issueCategoryId: 2,
      description: 'No sound',
    });
  });

  it('rejects bad create payloads and unlinked users', async () => {
    const { provider } = setup();
    const base = { issueType: 'video', message: 'x' };
    await expect(provider.create(alice, { ...base, target: { kind: 'media', id: '1' } })).rejects.toMatchObject({ code: 400 });
    await expect(provider.create(alice, { ...base, target: { kind: 'movie', id: 'abc' } })).rejects.toMatchObject({ code: 400 });
    await expect(
      provider.create(alice, { ...base, target: { kind: 'movie', id: '1' }, details: { problemSeason: 1 } }),
    ).rejects.toBeInstanceOf(IssueProviderError);
    await expect(
      provider.create(stranger, { ...base, target: { kind: 'movie', id: '1', title: 'M' } }),
    ).rejects.toMatchObject({ code: 403 });
  });

  it('reads a thread with staff and own-comment flags', async () => {
    const { provider } = setup();
    const thread = await provider.thread(alice, '1');
    expect(thread).toMatchObject({ issueId: '1', status: 'open', canClose: true, canReopen: false });
    expect(thread.comments.map((c) => [c.body, c.isStaff, c.mine])).toEqual([
      ['Which scene?', true, false],
      ['The ending', false, true],
    ]);
  });

  it('marks own comments by userId when Ombi sends it', async () => {
    const { provider } = setup({
      comments: [
        { id: 10, comment: 'From alice id', date: '2026-12-02T10:00:00Z', username: 'Somebody', userId: 'u-alice', adminComment: false },
        { id: 11, comment: 'Spoofed name', date: '2026-12-03T10:00:00Z', username: 'alice', userId: 'u-carol', adminComment: false },
      ],
    });
    const thread = await provider.thread(alice, '1');
    expect(thread.comments.map((c) => [c.body, c.mine])).toEqual([
      ['From alice id', true],
      ['Spoofed name', false],
    ]);
  });

  it('matches by alias when no userId', async () => {
    const { provider } = setup({
      users: [
        USERS[0]!,
        { ...USERS[1], alias: 'Ally' },
        USERS[2]!,
      ],
      comments: [
        { id: 10, comment: 'By alias', date: '2026-12-02T10:00:00Z', username: 'Ally', adminComment: false },
        { id: 11, comment: 'By raw username', date: '2026-12-03T10:00:00Z', username: 'alice', adminComment: false },
      ],
    });
    const thread = await provider.thread(alice, '1');
    expect(thread.comments.map((c) => [c.body, c.mine])).toEqual([
      ['By alias', true],
      ['By raw username', false],
    ]);
  });

  it('refuses an ambiguous alias', async () => {
    const carol = user(3, '5555');
    const { provider } = setup({
      users: [
        USERS[0]!,
        { ...USERS[1], alias: 'Sam' },
        { ...USERS[2], alias: 'Sam' },
      ],
      issues: [row(1, 'u-alice'), row(2, 'u-carol')],
      comments: [
        { id: 10, comment: 'Ambiguous', date: '2026-12-02T10:00:00Z', username: 'Sam', adminComment: false },
      ],
    });
    expect((await provider.thread(alice, '1')).comments[0]?.mine).toBe(false);
    expect((await provider.thread(carol, '2')).comments[0]?.mine).toBe(false);
  });

  it('hides other users issues and missing ones as not found', async () => {
    const { provider } = setup();
    await expect(provider.thread(alice, '2')).rejects.toMatchObject({ code: 404 });
    await expect(provider.thread(alice, '99')).rejects.toMatchObject({ code: 404 });
    await expect(provider.comment(alice, '2', 'hi')).rejects.toMatchObject({ code: 404 });
    await expect(provider.setStatus(alice, '2', 'resolved')).rejects.toMatchObject({ code: 404 });
    await expect(provider.thread(alice, 'abc')).rejects.toMatchObject({ code: 400 });
    await expect(provider.thread(stranger, '1')).rejects.toMatchObject({ code: 403 });
    await expect(provider.thread(admin, '2')).resolves.toMatchObject({ issueId: '2' });
  });

  it('comments as the viewer', async () => {
    const { provider, seen } = setup();
    const c = await provider.comment(alice, '1', 'hello');
    expect(c).toMatchObject({ id: '12', body: 'hello', authorName: 'alice', mine: true, isStaff: false });
    const post = seen.find((s) => s.path === '/api/v1/Issues/comments');
    expect(post?.body).toEqual({ issueId: 1, comment: 'hello' });
    expect(post?.headers['UserName']).toBe('alice');
  });

  it('comments as the viewer with alias set', async () => {
    const { provider, seen } = setup({
      users: [
        USERS[0]!,
        { ...USERS[1], alias: 'Ally' },
        USERS[2]!,
      ],
    });
    const c = await provider.comment(alice, '1', 'hello');
    expect(c).toMatchObject({ id: '12', body: 'hello', authorName: 'Ally', mine: true, isStaff: false });
    const post = seen.find((s) => s.path === '/api/v1/Issues/comments');
    expect(post?.headers['UserName']).toBe('alice');
  });

  it('resolves and reopens', async () => {
    const { provider, seen } = setup();
    const resolved = await provider.setStatus(alice, '1', 'resolved');
    expect(resolved).toMatchObject({ status: 'resolved', canReopen: true, canClose: false });
    expect(seen.find((s) => s.path === '/api/v1/Issues/status')?.body).toEqual({ issueId: 1, status: 2 });
    await provider.setStatus(alice, '3', 'open');
    expect(seen.filter((s) => s.path === '/api/v1/Issues/status')[1]?.body).toEqual({ issueId: 3, status: 0 });
  });

  it('lets upstream failures surface without leaking the URL or key', async () => {
    const { provider } = setup({ failOn: (p) => (p === '/api/v1/Issues' ? new Response('boom', { status: 500 }) : null) });
    const err = await provider.list(admin, { allUsers: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).toBe('Ombi returned HTTP 500');
    expect((err as { status?: number }).status).toBe(500);
  });

  it('is offered only while Ombi is the active backend, never beside Seerr', () => {
    const { provider, setActive } = setup();
    const seerr = createSeerrIssueProvider({
      seerr: { isConfigured: true } as never,
      isActive: () => false,
    });
    expect(provider.isConfigured()).toBe(true);
    expect(seerr.isConfigured()).toBe(false);
    setActive(false);
    expect(provider.isConfigured()).toBe(false);
    const registry = createIssueProviderRegistry();
    registry.register(provider);
    registry.register(seerr);
    expect(registry.forDomain('media').filter((p) => p.isConfigured())).toEqual([]);
  });

  it('is a client the interface covers', () => {
    const { client } = setup();
    const c: OmbiClient = client;
    expect(typeof c.listIssues).toBe('function');
  });
});
