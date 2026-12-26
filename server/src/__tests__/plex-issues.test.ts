import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { IssueListResponseSchema, type IssueSummary } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { insertPlexReport, listPlexReports } from '../db/plexReports.js';
import { createPlexReportsClient, PLEX_COMMUNITY_API } from '../providers/plexReports.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createIssueProviderRegistry, type IssueProvider } from '../services/issues/index.js';
import { createPlexIssueProvider } from '../services/issues/sources/plex.js';
import { createPlexReportsWatcher } from '../services/notifications/plex.js';
import type { NotificationInput } from '../services/notifications/types.js';
import type { MediaBackendRegistry } from '../services/mediaBackends/types.js';

const TOKEN = 'plex-owner-token-SECRET';
const MACHINE = 'machine-ours';
const POSTER = 'https://image.tmdb.org/t/p/w342/abc123.jpg';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

interface RawReport {
  id: string;
  url: string;
  message: string;
  userId: string;
  username: string;
}

function report(id: string, url: string, userId = '55501', username = 'alice'): RawReport {
  return { id, url, message: `msg ${id}`, userId, username };
}

const ours = (key: number): string => `server://${MACHINE}/com.plexapp.plugins.library/library/metadata/${key}`;

interface World {
  reports: RawReport[];
  graphqlErrors: boolean;
  /** Rating keys whose PMS lookup answers HTTP 500. */
  failKeys?: Set<string>;
}

function makeFetch(world: World): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.href === PLEX_COMMUNITY_API) {
      if (world.graphqlErrors) return json({ errors: [{ message: 'boom' }] });
      return json({
        data: {
          reports: {
            nodes: world.reports.map((r) => ({
              id: r.id,
              date: '2026-12-20T10:00:00Z',
              url: r.url,
              message: r.message,
              user: { id: r.userId, username: r.username },
            })),
          },
        },
      });
    }
    const key = /\/library\/metadata\/(\d+)$/.exec(url.pathname)?.[1];
    const meta: Record<string, unknown> = {
      '100': { type: 'movie', title: 'Heat', year: 1995, Guid: [{ id: 'imdb://tt1' }, { id: 'tmdb://949' }] },
      '200': {
        type: 'episode',
        title: 'Pilot',
        grandparentTitle: 'Severance',
        grandparentRatingKey: '300',
        parentIndex: 2,
        index: 4,
        year: 2023,
      },
      '300': { type: 'show', title: 'Severance', year: 2022, Guid: [{ id: 'tmdb://95396' }] },
    };
    if (key && world.failKeys?.has(key)) return new Response('boom', { status: 500 });
    if (key && meta[key]) return json({ MediaContainer: { Metadata: [meta[key]] } });
    return new Response('Not found', { status: 404 });
  });
}

describe('plex reports', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) await app.close();
    if (db) db.close();
    app = undefined;
    db = undefined;
  });

  function watcherHarness(
    world: World,
    opts: { configured?: boolean; members?: Record<string, string> } = {},
  ): {
    db: Database.Database;
    notify: ReturnType<typeof vi.fn<(userId: number, input: NotificationInput) => Promise<boolean>>>;
    logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
    run: () => Promise<void>;
    getSummary: ReturnType<typeof vi.fn>;
    fetchMock: ReturnType<typeof makeFetch>;
  } {
    db = openDatabase(':memory:');
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const getSummary = vi.fn(async () => ({ posterUrl: POSTER }));
    const mediaBackends = {
      active: () => ({ getMediaSummary: getSummary }),
    } as unknown as MediaBackendRegistry;
    const admin1 = upsertUser(db, { plexUserId: 'a1', username: 'admin1', email: null, thumb: null, role: 'admin' });
    const admin2 = upsertUser(db, { plexUserId: 'a2', username: 'admin2', email: null, thumb: null, role: 'admin' });
    upsertUser(db, { plexUserId: 'u1', username: 'user1', email: null, thumb: null, role: 'user' });
    const adminIds = [admin1.id, admin2.id];
    const fetchMock = makeFetch(world);
    const client = createPlexReportsClient({
      serverUrl: 'http://192.168.1.20:32400',
      token: TOKEN,
      machineId: async () => MACHINE,
      fetchImpl: fetchMock,
      logger,
    });
    const notify = vi.fn<(userId: number, input: NotificationInput) => Promise<boolean>>(async () => true);
    const watcher = createPlexReportsWatcher({
      db,
      client,
      mediaBackends,
      listAdmins: () => adminIds.map((id) => ({ id })),
      isConfigured: () => opts.configured ?? true,
      resolveMember: async (name) => opts.members?.[name.toLowerCase()] ?? null,
      logger,
    });
    return { db, notify, logger, getSummary, fetchMock, run: () => watcher.run({ notify, logger }) };
  }

  it('stores only reports for this server, resolves titles, episodes and missing items', async () => {
    const world: World = {
      graphqlErrors: false,
      reports: [
        report('r1', ours(100)),
        report('r2', ours(200)),
        report('r3', ours(999)),
        report('r4', 'server://other-machine/com.plexapp.plugins.library/library/metadata/100'),
      ],
    };
    const h = watcherHarness(world);
    await h.run();
    const rows = listPlexReports(h.db);
    expect(rows.map((r) => r.reportId).sort()).toEqual(['r1', 'r2', 'r3']);
    const movie = rows.find((r) => r.reportId === 'r1');
    expect(movie).toMatchObject({ title: 'Heat', subtitle: '1995', mediaType: 'movie', tmdbId: 949, posterUrl: POSTER });
    const episode = rows.find((r) => r.reportId === 'r2');
    expect(episode).toMatchObject({
      title: 'Severance',
      subtitle: 'Season 2, Episode 4 · 2022',
      mediaType: 'tv',
      tmdbId: 95396,
    });
    const missing = rows.find((r) => r.reportId === 'r3');
    expect(missing).toMatchObject({ title: 'Item no longer in library', itemMissing: true, tmdbId: null });
  });

  it('imports the first sync silently, then notifies each admin once per new report', async () => {
    const world: World = { graphqlErrors: false, reports: [report('r1', ours(100))] };
    const h = watcherHarness(world);
    await h.run();
    expect(h.notify).not.toHaveBeenCalled();

    world.reports.push(report('r2', ours(200), '55502', 'bob'));
    await h.run();
    expect(h.notify).toHaveBeenCalledTimes(2);
    const first = h.notify.mock.calls[0]?.[1];
    expect(first).toMatchObject({
      source: 'plex',
      kind: 'report',
      title: 'New Plex report: Severance',
      body: 'bob: msg r2',
      link: '#/issues',
      dedupeKey: 'plex-report:r2',
    });

    await h.run();
    expect(h.notify).toHaveBeenCalledTimes(2);
  });

  it('survives a GraphQL error, keeps serving stored rows, and never logs the token', async () => {
    const world: World = { graphqlErrors: false, reports: [report('r1', ours(100))] };
    const h = watcherHarness(world);
    await h.run();
    world.graphqlErrors = true;
    await expect(h.run()).resolves.toBeUndefined();
    expect(h.logger.warn).toHaveBeenCalled();
    expect(listPlexReports(h.db)).toHaveLength(1);
    const logged = JSON.stringify([
      ...h.logger.warn.mock.calls,
      ...h.logger.info.mock.calls,
      ...h.logger.error.mock.calls,
    ]);
    expect(logged).not.toContain(TOKEN);
  });

  it('resolves the reporter to the numeric account id so they see their own report', async () => {
    const world: World = {
      graphqlErrors: false,
      reports: [
        report('r1', ours(100), 'abc123def4567890', 'KenHanson853'),
        report('r2', ours(100), 'zzz', 'Stranger'),
      ],
    };
    const h = watcherHarness(world, { members: { kenhanson853: '55501' } });
    await h.run();
    const rows = listPlexReports(h.db);
    expect(rows.find((r) => r.reportId === 'r1')).toMatchObject({
      reporterPlexId: '55501',
      reporterPlexGuid: 'abc123def4567890',
      reporterUsername: 'KenHanson853',
    });
    expect(rows.find((r) => r.reportId === 'r2')?.reporterPlexId).toBeNull();

    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const registry = createIssueProviderRegistry();
    registry.register(createPlexIssueProvider({ db: h.db, isConfigured: () => true }));
    app = await buildApp({ config, db: h.db, logger: false, issueProviders: registry });
    const asUser = async (plexUserId: string, username: string, role: 'user' | 'admin'): Promise<string[]> => {
      const user = upsertUser(h.db, { plexUserId, username, email: null, thumb: null, role });
      const session = createSession(h.db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      const res = await app!.inject({
        method: 'GET',
        url: '/api/issues',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
      });
      return IssueListResponseSchema.parse(res.json()).items.map((i) => i.id).sort();
    };
    expect(await asUser('55501', 'kenhanson853', 'user')).toEqual(['r1']);
    expect(await asUser('55999', 'rootadmin', 'admin')).toEqual(['r1', 'r2']);
  });

  it('does nothing and logs nothing when Plex is not configured', async () => {
    const world: World = { graphqlErrors: false, reports: [report('r1', ours(100))] };
    const h = watcherHarness(world, { configured: false });
    await h.run();
    expect(h.fetchMock).not.toHaveBeenCalled();
    expect(h.logger.warn).not.toHaveBeenCalled();
    expect(h.logger.error).not.toHaveBeenCalled();
    expect(listPlexReports(h.db)).toHaveLength(0);
  });

  it('stops looking items up after the first server failure and gives up after six failed sweeps', async () => {
    const world: World = {
      graphqlErrors: false,
      failKeys: new Set(['100']),
      reports: [report('r1', ours(100)), report('r2', ours(200)), report('r3', ours(200))],
    };
    const h = watcherHarness(world);
    await h.run();
    const pmsCalls = (): number =>
      h.fetchMock.mock.calls.filter(([input]) => String(input).includes('/library/metadata/')).length;
    expect(pmsCalls()).toBe(1);
    expect(listPlexReports(h.db)).toHaveLength(0);
    const warnings = h.logger.warn.mock.calls.map((c) => String(c[1]));
    expect(warnings.filter((m) => m.includes('lookups paused'))).toHaveLength(1);
    expect(h.logger.warn.mock.calls.find((c) => String(c[1]).includes('lookups paused'))?.[0]).toMatchObject({
      skipped: 2,
    });

    for (let i = 0; i < 5; i += 1) await h.run();
    const stored = listPlexReports(h.db).find((r) => r.reportId === 'r1');
    expect(stored).toMatchObject({ title: "Item couldn't be looked up", itemMissing: true });
    // The remaining reports wait their turn instead of being stored early.
    expect(listPlexReports(h.db).map((r) => r.reportId)).toEqual(['r1']);
    await h.run();
    expect(listPlexReports(h.db).map((r) => r.reportId).sort()).toEqual(['r1', 'r2', 'r3']);
  });

  it('keeps a report unnotified until every admin was told, then retries', async () => {
    const world: World = { graphqlErrors: false, reports: [report('r1', ours(100))] };
    const h = watcherHarness(world);
    await h.run();
    world.reports.push(report('r2', ours(200)));
    h.notify.mockRejectedValueOnce(new Error('inbox down'));
    await h.run();
    const unnotified = (): number =>
      h.db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM plex_reports WHERE notified = 0').get()?.n ?? -1;
    expect(unnotified()).toBe(1);
    h.notify.mockClear();
    await h.run();
    expect(h.notify).toHaveBeenCalledTimes(2);
    expect(h.notify.mock.calls[0]?.[1]).toMatchObject({ dedupeKey: 'plex-report:r2' });
    expect(unnotified()).toBe(0);
  });

  it('stays silent through a first sync that had a lookup failure, until a clean sweep', async () => {
    const world: World = {
      graphqlErrors: false,
      failKeys: new Set(['200']),
      reports: [report('r1', ours(100)), report('r2', ours(200))],
    };
    const h = watcherHarness(world);
    await h.run();
    expect(listPlexReports(h.db).map((r) => r.reportId)).toEqual(['r1']);
    world.failKeys = new Set();
    await h.run();
    expect(listPlexReports(h.db)).toHaveLength(2);
    expect(h.notify).not.toHaveBeenCalled();
    world.reports.push(report('r4', ours(100)));
    await h.run();
    expect(h.notify).toHaveBeenCalledTimes(2);
  });

  it('bounds stored message and username', async () => {
    const world: World = {
      graphqlErrors: false,
      reports: [{ ...report('r1', ours(100)), message: 'm'.repeat(5000), username: 'u'.repeat(300) }],
    };
    const h = watcherHarness(world);
    await h.run();
    const row = listPlexReports(h.db)[0];
    expect(row?.message).toHaveLength(2000);
    expect(row?.reporterUsername).toHaveLength(100);
  });

  describe('Issues API', () => {
    interface Actor {
      readonly cookie: string;
      readonly csrf: string;
    }

    async function setup(extra: IssueProvider[] = []): Promise<{
      app: FastifyInstance;
      db: Database.Database;
      alice: Actor;
      bob: Actor;
      admin: Actor;
    }> {
      const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
      db = openDatabase(':memory:');
      const actor = (plexUserId: string, username: string, role: 'user' | 'admin'): Actor => {
        if (!db) throw new Error('db missing');
        const user = upsertUser(db, { plexUserId, username, email: null, thumb: null, role });
        const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
        return { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
      };
      const alice = actor('55501', 'alice', 'user');
      const bob = actor('55502', 'bob', 'user');
      const admin = actor('55503', 'adminuser', 'admin');
      const registry = createIssueProviderRegistry();
      registry.register(createPlexIssueProvider({ db, isConfigured: () => true }));
      for (const p of extra) registry.register(p);
      app = await buildApp({ config, db, logger: false, issueProviders: registry });
      const base = {
        ratingKey: '100', message: 'Broken', reportedAt: '2026-12-20T10:00:00Z', subtitle: null,
        mediaType: 'movie' as const, tmdbId: 949, posterUrl: null, itemMissing: false,
      };
      insertPlexReport(db, { ...base, reportId: 'r1', reporterPlexId: '55501', reporterUsername: 'alice', title: 'Heat' });
      insertPlexReport(db, { ...base, reportId: 'r2', reporterPlexId: '55502', reporterUsername: 'bob', title: 'Severance' });
      return { app, db, alice, bob, admin };
    }

    const mut = (a: Actor): Record<string, string> => ({ cookie: a.cookie, [CSRF_HEADER_NAME]: a.csrf });

    async function list(h: { app: FastifyInstance }, a: Actor): Promise<{ items: IssueSummary[]; providers: { id: string }[] }> {
      const res = await h.app.inject({ method: 'GET', url: '/api/issues', headers: { cookie: a.cookie } });
      expect(res.statusCode).toBe(200);
      return IssueListResponseSchema.parse(res.json());
    }

    it('shows admins every row and each user only their own', async () => {
      const h = await setup();
      expect((await list(h, h.admin)).items.map((i) => i.id).sort()).toEqual(['r1', 'r2']);
      const alice = await list(h, h.alice);
      expect(alice.items.map((i) => i.id)).toEqual(['r1']);
      expect(alice.items[0]).toMatchObject({ provider: 'plex', title: 'Heat', target: { kind: 'movie', id: '949' } });
      expect((await list(h, h.bob)).items.map((i) => i.id)).toEqual(['r2']);
    });

    it('lets only admins change status, persists it, and rejects create', async () => {
      const h = await setup();
      const denied = await h.app.inject({
        method: 'POST', url: '/api/issues/plex/r1/status', headers: mut(h.alice), payload: { status: 'resolved' },
      });
      expect(denied.statusCode).toBe(403);
      const ok = await h.app.inject({
        method: 'POST', url: '/api/issues/plex/r1/status', headers: mut(h.admin), payload: { status: 'resolved' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({ issueId: 'r1', status: 'resolved', canReopen: true, canClose: false });
      expect(listPlexReports(h.db).find((r) => r.reportId === 'r1')?.status).toBe('resolved');
      const missing = await h.app.inject({
        method: 'POST', url: '/api/issues/plex/nope/status', headers: mut(h.admin), payload: { status: 'resolved' },
      });
      expect(missing.statusCode).toBe(404);

      const create = await h.app.inject({
        method: 'POST', url: '/api/issues/plex', headers: mut(h.alice),
        payload: { target: { kind: 'movie', id: '949', title: 'Heat' }, issueType: 'other', message: 'x' },
      });
      expect(create.statusCode).toBeGreaterThanOrEqual(400);
      expect(create.statusCode).toBeLessThan(500);
    });

    it('merges Plex rows with a second registered issue source', async () => {
      const fake: IssueProvider = {
        id: 'fakeflix',
        label: 'Fakeflix',
        domain: 'media',
        capabilities: { create: false, threads: false, comment: false, setStatus: false, unread: false },
        issueTypes: [{ id: 'other', label: 'Other' }],
        maxMessageLength: 100,
        isConfigured: () => true,
        isValidId: () => true,
        list: async (): Promise<IssueSummary[]> => [
          {
            provider: 'fakeflix', id: 'ff-1', title: 'Fake Show', issueType: 'other', status: 'open',
            message: 'Stalls', reportedBy: 'zed', createdAt: '2026-01-01T00:00:00Z', updatedAt: null,
            commentCount: null, unread: null, target: null,
          },
        ],
      };
      const h = await setup([fake]);
      const body = await list(h, h.admin);
      expect(new Set(body.items.map((i) => i.provider))).toEqual(new Set(['plex', 'fakeflix']));
      expect(body.providers.map((p) => p.id).sort()).toEqual(['fakeflix', 'plex']);
    });
  });
});
