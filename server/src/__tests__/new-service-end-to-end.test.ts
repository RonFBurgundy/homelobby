import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  AdminFeaturesResponseSchema,
  ConnectionsResponseSchema,
  FeaturesResponseSchema,
  IssueListResponseSchema,
  OnboardingCardsResponseSchema,
  RecentRequestsResponseSchema,
  ServicesListResponseSchema,
  UserStatsFooterResponseSchema,
  AccountSummaryResponseSchema,
  AdminQuotasResponseSchema,
  AdminNotificationDefaultsSchema,
  LocalNotificationSourcesResponseSchema,
  type AccountSummaryResponse,
  type AdminQuotaIntegration,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultAvailabilityCheckerRegistry,
  createDefaultIntegrationRegistry,
} from '../integrations/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createTestShared } from './helpers/capabilityShared.js';
import { createPanelarrDescriptor, PanelarrAccountDataSchema } from './fixtures/panelarr/index.js';

/**
 * One invented service, Panelarr (comics), added with one descriptor module and nothing else.
 * Everything below goes through `buildApp({ integrations })` and `loadConfig`, with an injected
 * fetch, so a failure here means a new service needs a core edit.
 */

const PANELARR_HOST = 'panelarr-host-4e8.example.test';
const PANELARR_URL = `http://${PANELARR_HOST}:8080`;
const PANELARR_KEY = 'key-panelarr-5f3c91';
const UPSTREAM_ONLY_SECRET = 'upstream-token-leak-77d2';
const CONFIGURED_ENV = {
  PANELARR_URL,
  PANELARR_API_KEY: PANELARR_KEY,
  PANELARR_REGION: 'EU',
} as const;

type UpstreamMode = 'ok' | 'down' | 'error' | 'junk' | 'wrong-shape';

interface UpstreamRequest {
  readonly method: string;
  readonly path: string;
}

/** A fake Panelarr server behind an injected fetch. Nothing here opens a socket. */
interface Upstream {
  readonly fetchImpl: typeof fetch;
  readonly requests: UpstreamRequest[];
  mode: UpstreamMode;
}

function createUpstream(): Upstream {
  const requests: UpstreamRequest[] = [];
  const requestRows: Array<Record<string, unknown>> = [
    { id: 1, title: 'Saga', status: 'queued', requestedBy: 'alice', createdAt: '2026-03-02T00:00:00.000Z' },
    { id: 2, title: 'Monstress', status: 'done', requestedBy: 'bob', createdAt: '2026-03-01T00:00:00.000Z' },
  ];
  const state: { mode: UpstreamMode } = { mode: 'ok' };
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.host !== `${PANELARR_HOST}:8080`) {
      throw new Error(`Unexpected host in a test: ${url.host}`);
    }
    const method = init?.method ?? 'GET';
    requests.push({ method, path: `${url.pathname}${url.search}` });
    if (state.mode === 'down') throw new TypeError('fetch failed');
    if (state.mode === 'error') return json({ error: `boom ${PANELARR_KEY}` }, 500);
    if (state.mode === 'junk') return new Response(`<html>${PANELARR_KEY}</html>`, { status: 200 });
    if (state.mode === 'wrong-shape') return json({ requests: 'nope', issues: 7, results: null, unread: 'x' });

    if (url.pathname === '/api/health') return json({ ok: true });
    if (url.pathname === '/api/search') return json({ results: [{ id: 'c1', title: 'Saga' }] });
    if (url.pathname === '/api/requests' && method === 'POST') {
      const body = JSON.parse(String(init?.body)) as { title: string; requestedBy: string };
      requestRows.push({
        id: requestRows.length + 1,
        title: body.title,
        status: 'queued',
        requestedBy: body.requestedBy,
        createdAt: '2026-03-03T00:00:00.000Z',
      });
      return json({ id: requestRows.length });
    }
    if (url.pathname === '/api/requests') return json({ requests: requestRows });
    if (url.pathname === '/api/issues' && method === 'POST') return json({ id: 90 });
    if (url.pathname === '/api/issues') {
      return json({
        issues: [
          { id: 5, seriesId: '12', seriesTitle: 'Saga', kind: 'missing_pages', message: 'Page 4 missing', open: true, reportedBy: 'alice', createdAt: '2026-03-02T00:00:00.000Z' },
          { id: 6, seriesId: '13', seriesTitle: 'Monstress', kind: 'wrong_series', message: 'Wrong', open: true, reportedBy: 'bob', createdAt: '2026-03-01T00:00:00.000Z' },
        ],
      });
    }
    if (url.pathname.endsWith('/stats')) return json({ unread: 3, owned: 12 });
    if (url.pathname.endsWith('/account')) return json({ unread: 4, apiToken: UPSTREAM_ONLY_SECRET });
    return json({ error: 'not found' }, 404);
  };
  return {
    fetchImpl,
    requests,
    get mode() {
      return state.mode;
    },
    set mode(next: UpstreamMode) {
      state.mode = next;
    },
  };
}

interface Who {
  readonly cookie: string;
  readonly csrf: string;
}

interface Harness {
  readonly app: FastifyInstance;
  readonly upstream: Upstream;
  readonly alice: Who;
  readonly bob: Who;
  readonly admin: Who;
  get(url: string, who?: Who): Promise<{ status: number; body: string; json: unknown }>;
  send(method: 'POST' | 'PUT' | 'DELETE', url: string, who: Who, payload: unknown, csrf?: boolean): Promise<{ status: number; body: string; json: unknown }>;
}

const open: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of open.splice(0)) await app.close();
});

async function boot(
  env: Record<string, string>,
  options: { quotaEnv?: Record<string, string>; mode?: UpstreamMode } = {},
): Promise<Harness> {
  const upstream = createUpstream();
  upstream.mode = options.mode ?? 'ok';
  const integrations = createDefaultIntegrationRegistry();
  integrations.register(createPanelarrDescriptor({ fetchImpl: upstream.fetchImpl }));
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
  const db = openDatabase(':memory:');
  const session = (name: string, role: 'admin' | 'user'): Who => {
    const user = upsertUser(db, {
      plexUserId: `${name}-plex`,
      username: name,
      email: `${name}@example.com`,
      thumb: null,
      role,
    });
    const s = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    return { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
  };
  const app = await buildApp({
    config,
    db,
    logger: false,
    integrations,
    connectionFetch: upstream.fetchImpl,
    quotaEnv: options.quotaEnv ?? {},
    startBackgroundWorkers: false,
  });
  open.push(app);
  return {
    app,
    upstream,
    alice: session('alice', 'user'),
    bob: session('bob', 'user'),
    admin: session('root', 'admin'),
    async get(url, who) {
      const res = await app.inject({ method: 'GET', url, ...(who ? { headers: { cookie: who.cookie } } : {}) });
      return { status: res.statusCode, body: res.body, json: res.body.startsWith('{') ? res.json() : null };
    },
    async send(method, url, who, payload, csrf = true) {
      const res = await app.inject({
        method,
        url,
        headers: { cookie: who.cookie, ...(csrf ? { [CSRF_HEADER_NAME]: who.csrf } : {}) },
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
      return { status: res.statusCode, body: res.body, json: res.body.startsWith('{') ? res.json() : null };
    },
  };
}

/** Every user-facing list a new service may contribute to, read as one user. */
async function readSharedLists(h: Harness, who: Who): Promise<{
  recent: ReturnType<typeof RecentRequestsResponseSchema.parse>;
  issues: ReturnType<typeof IssueListResponseSchema.parse>;
  footerIds: string[];
  cardIds: string[];
  account: AccountSummaryResponse;
  notificationSources: string[];
  bodies: string[];
}> {
  const recent = await h.get('/api/requests/recent', who);
  const issues = await h.get('/api/issues', who);
  const footer = await h.get('/api/stats/footer', who);
  const cards = await h.get('/api/onboarding/cards?placement=discover', who);
  const account = await h.get('/api/account/summary', who);
  const sources = await h.get('/api/account/notifications/sources', who);
  for (const res of [recent, issues, footer, cards, account, sources]) expect(res.status).toBe(200);
  return {
    recent: RecentRequestsResponseSchema.parse(recent.json),
    issues: IssueListResponseSchema.parse(issues.json),
    footerIds: UserStatsFooterResponseSchema.parse(footer.json).stats.map((s) => s.id),
    cardIds: OnboardingCardsResponseSchema.parse(cards.json).cards.map((c) => c.id),
    account: AccountSummaryResponseSchema.parse(account.json),
    notificationSources: LocalNotificationSourcesResponseSchema.parse(sources.json).sources.map((s) => s.source),
    bodies: [
      recent.body,
      // HomeLobby's built-in `books` fallback provider advertises `comic: 'comics'` in kindDomains.
      issues.body.replace(/"kindDomains":\{[^}]*\},?/, ''),
      footer.body,
      cards.body,
      account.body,
      sources.body,
    ],
  };
}

async function featureAvailable(h: Harness): Promise<boolean | undefined> {
  const res = await h.get('/api/features', h.alice);
  return FeaturesResponseSchema.parse(res.json).features.find((f) => f.id === 'panelarr')?.available;
}

describe('a new service that is not set up', () => {
  it('is unavailable, named in Connections, absent from every user list and sends nothing', async () => {
    const h = await boot({});

    expect(await featureAvailable(h)).toBe(false);

    const connections = ConnectionsResponseSchema.parse((await h.get('/api/admin/connections', h.admin)).json).connections;
    const panelarr = connections.find((c) => c.slug === 'panelarr');
    expect(panelarr).toMatchObject({ name: 'Panelarr', state: 'not_configured', features: ['panelarr'], checkedAt: null });
    expect(panelarr?.env).toEqual([
      { name: 'PANELARR_URL', required: true, set: false, kind: 'url' },
      { name: 'PANELARR_API_KEY', required: true, set: false, kind: 'secret' },
      { name: 'PANELARR_REGION', required: false, set: false, kind: 'text' },
    ]);

    const services = ServicesListResponseSchema.parse((await h.get('/api/services', h.alice)).json).services;
    expect(services.map((s) => s.slug)).not.toContain('panelarr');

    const lists = await readSharedLists(h, h.alice);
    expect(lists.recent.items).toEqual([]);
    expect(lists.issues.providers.map((p) => p.id)).not.toContain('comics');
    expect(lists.footerIds.filter((id) => id.startsWith('comics:'))).toEqual([]);
    expect(lists.cardIds).not.toContain('panelarr.start');
    expect(lists.account.integrations).not.toHaveProperty('panelarr');
    expect(lists.account.quotas.map((q) => q.integration)).not.toContain('comics');
    expect(lists.notificationSources).not.toContain('comics');
    for (const body of lists.bodies) expect(body.toLowerCase()).not.toMatch(/panelarr|comics/);

    const search = await h.get('/api/requests/comics/search?q=saga', h.alice);
    expect(search.status).toBe(503);
    const create = await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga' });
    expect(create.status).toBe(503);

    expect(h.upstream.requests).toEqual([]);
  });

  it('names the missing variable when only one of the two required ones is set', async () => {
    const h = await boot({ PANELARR_URL });
    const connections = ConnectionsResponseSchema.parse((await h.get('/api/admin/connections', h.admin)).json).connections;
    const panelarr = connections.find((c) => c.slug === 'panelarr');
    expect(panelarr?.state).toBe('incomplete');
    expect(panelarr?.env.filter((v) => v.required && !v.set).map((v) => v.name)).toEqual(['PANELARR_API_KEY']);
    expect(await featureAvailable(h)).toBe(false);
  });
});

describe('a new service that is set up', () => {
  it('shows in Connections, the launchpad and the feature list', async () => {
    const h = await boot(CONFIGURED_ENV);
    expect(await featureAvailable(h)).toBe(true);

    const connections = ConnectionsResponseSchema.parse((await h.get('/api/admin/connections', h.admin)).json).connections;
    expect(connections.find((c) => c.slug === 'panelarr')).toMatchObject({
      state: 'reachable',
      env: [
        { name: 'PANELARR_URL', required: true, set: true, kind: 'url' },
        { name: 'PANELARR_API_KEY', required: true, set: true, kind: 'secret' },
        { name: 'PANELARR_REGION', required: false, set: true, kind: 'text' },
      ],
    });

    const services = ServicesListResponseSchema.parse((await h.get('/api/services', h.alice)).json).services;
    expect(services.find((s) => s.slug === 'panelarr')).toMatchObject({
      name: 'Panelarr',
      actionLabel: 'Read',
      launchUrl: PANELARR_URL,
      icon: 'book',
    });

    const admin = AdminFeaturesResponseSchema.parse((await h.get('/api/admin/features', h.admin)).json).features;
    expect(admin.find((f) => f.id === 'panelarr')).toEqual({
      id: 'panelarr',
      label: 'Comics',
      description: 'Search, request and track comics.',
      configured: true,
      enabled: true,
    });
  });

  it('answers its routes for a signed-in user and 401 otherwise', async () => {
    const h = await boot(CONFIGURED_ENV);
    expect((await h.get('/api/requests/comics/search?q=saga')).status).toBe(401);
    const anonymousPost = await h.app.inject({ method: 'POST', url: '/api/requests/comics', payload: { externalId: 'c1', title: 'Saga' } });
    expect(anonymousPost.statusCode).toBe(401);

    const search = await h.get('/api/requests/comics/search?q=saga', h.alice);
    expect(search).toMatchObject({ status: 200, json: { results: [{ id: 'c1', title: 'Saga' }] } });
    expect((await h.get('/api/requests/comics/search?q=s', h.alice)).status).toBe(400);

    const noCsrf = await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga' }, false);
    expect(noCsrf.status).toBe(403);
    const created = await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga Deluxe' });
    expect(created).toMatchObject({ status: 201, json: { id: '3' } });
    expect((await h.send('POST', '/api/requests/comics', h.alice, { title: '' })).status).toBe(400);
  });

  it('appears in recent requests, issues, footer stats, onboarding, account data, quotas and notification sources', async () => {
    const h = await boot(CONFIGURED_ENV, { quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '5' } });
    const lists = await readSharedLists(h, h.alice);

    expect(lists.recent.items).toEqual([
      expect.objectContaining({ id: 'comics-1', sourceId: 'comics', domain: 'comics', mediaType: 'comic', title: 'Saga', status: 'pending', requestedBy: 'alice' }),
    ]);
    expect(lists.issues.items.map((i) => [i.provider, i.id, i.title])).toEqual([['comics', '5', 'Saga']]);
    expect(lists.issues.providers.map((p) => p.id)).toContain('comics');
    expect(lists.footerIds).toEqual(expect.arrayContaining(['comics:unread', 'comics:owned']));
    expect(lists.cardIds).toContain('panelarr.start');
    expect(lists.notificationSources).toContain('comics');

    // The upstream also sent an apiToken; the account data schema dropped it.
    expect(lists.account.integrations['panelarr']).toEqual({ unread: 4, region: 'EU' });
    expect(PanelarrAccountDataSchema.parse(lists.account.integrations['panelarr'])).toEqual({ unread: 4, region: 'EU' });
    expect(lists.account.quotas.find((q) => q.integration === 'comics')).toMatchObject({
      label: 'Comics',
      source: 'local',
      icon: 'book',
      buckets: [{ kind: 'comic', label: 'Comic requests', bucket: { limit: 5, used: 0, remaining: 5, restricted: false } }],
    });

    // Admins see everyone's requests; a user sees only their own.
    const adminRecent = RecentRequestsResponseSchema.parse((await h.get('/api/requests/recent', h.admin)).json);
    expect(adminRecent.items.map((i) => i.id).sort()).toEqual(['comics-1', 'comics-2']);
    const bobIssues = IssueListResponseSchema.parse((await h.get('/api/issues', h.bob)).json);
    expect(bobIssues.items.map((i) => i.id)).toEqual(['6']);
  });

  it('reports a new issue through the shared issue routes', async () => {
    const h = await boot(CONFIGURED_ENV);
    const created = await h.send('POST', '/api/issues/comics', h.alice, {
      target: { kind: 'comic', id: '12', title: 'Saga' },
      issueType: 'missing_pages',
      message: 'Page 9 is blank',
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ provider: 'comics', id: '90', title: 'Saga', status: 'open' });
    const wrongKind = await h.send('POST', '/api/issues/comics', h.alice, {
      target: { kind: 'book', id: '12' },
      issueType: 'missing_pages',
      message: 'x',
    });
    expect(wrongKind.status).toBe(400);
    const tooLong = await h.send('POST', '/api/issues/comics', h.alice, {
      target: { kind: 'comic', id: '12' },
      issueType: 'missing_pages',
      message: 'x'.repeat(501),
    });
    expect(tooLong.status).toBe(400);
  });

  it('registers an availability checker for its own request kind', async () => {
    const checkersFor = (env: Record<string, string>): ReturnType<typeof createDefaultAvailabilityCheckerRegistry> => {
      const descriptor = createPanelarrDescriptor({ fetchImpl: createUpstream().fetchImpl });
      const integrations = createDefaultIntegrationRegistry();
      integrations.register(descriptor);
      const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
      const { core } = createTestShared({ descriptors: [descriptor], core: { config } });
      const { clients } = integrations.instantiate({ config, overrides: {} });
      return createDefaultAvailabilityCheckerRegistry({ clients, core }, [descriptor]);
    };

    const configured = checkersFor(CONFIGURED_ENV);
    const [checker, ...rest] = configured.forKind('comic');
    expect(rest).toEqual([]);
    expect(checker?.id).toBe('panelarr');
    expect(await checker?.search('saga')).toEqual([{ title: 'Saga', authors: [] }]);
    expect(configured.forKind('ebook')).toEqual([]);

    // Registered but not asked for while the service is not set up.
    const unconfigured = checkersFor({});
    expect(unconfigured.list().map((c) => c.id)).toEqual(['panelarr']);
    expect(unconfigured.forKind('comic')).toEqual([]);
  });
});

describe('re-seeding the launchpad from the environment', () => {
  async function deleteCardThenSync(h: Harness): Promise<{ created: string[] }> {
    const list = ServicesListResponseSchema.parse((await h.get('/api/admin/services', h.admin)).json).services;
    const card = list.find((s) => s.slug === 'panelarr');
    expect(card).toBeDefined();
    const removed = await h.send('DELETE', `/api/admin/services/${String(card?.id)}`, h.admin, undefined);
    expect(removed.status).toBe(200);
    const synced = await h.send('POST', '/api/admin/services/sync-env', h.admin, {});
    expect(synced.status).toBe(200);
    return { created: (synced.json as { created: Array<{ slug: string }> }).created.map((c) => c.slug) };
  }

  it('brings back a deleted card when an admin runs "sync from environment"', async () => {
    const h = await boot(CONFIGURED_ENV);
    expect((await deleteCardThenSync(h)).created).toContain('panelarr');
  });

});

describe('request quota for a new service', () => {
  it('enforces the limit from REQUEST_LIMIT_COMICS_COMIC and exempts admins', async () => {
    const h = await boot(CONFIGURED_ENV, { quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '2' } });
    const body = { externalId: 'c1', title: 'Saga' };
    expect((await h.send('POST', '/api/requests/comics', h.alice, body)).status).toBe(201);
    expect((await h.send('POST', '/api/requests/comics', h.alice, body)).status).toBe(201);

    const postsBefore = h.upstream.requests.filter((r) => r.method === 'POST').length;
    const blocked = await h.send('POST', '/api/requests/comics', h.alice, body);
    expect(blocked.status).toBe(429);
    expect(blocked.json).toMatchObject({ error: expect.stringContaining('Request limit reached: 2 comic requests') });
    expect(h.upstream.requests.filter((r) => r.method === 'POST')).toHaveLength(postsBefore);

    const summary = AccountSummaryResponseSchema.parse((await h.get('/api/account/summary', h.alice)).json);
    expect(summary.quotas.find((q) => q.integration === 'comics')?.buckets[0]?.bucket).toMatchObject({
      limit: 2,
      used: 2,
      remaining: 0,
      restricted: true,
    });

    // Another user has their own count.
    expect((await h.send('POST', '/api/requests/comics', h.bob, body)).status).toBe(201);
    // An admin is never limited.
    for (let i = 0; i < 4; i += 1) {
      expect((await h.send('POST', '/api/requests/comics', h.admin, body)).status).toBe(201);
    }
    const adminSummary = AccountSummaryResponseSchema.parse((await h.get('/api/account/summary', h.admin)).json);
    expect(adminSummary.quotas.find((q) => q.integration === 'comics')?.buckets[0]?.bucket).toMatchObject({
      limit: null,
      restricted: false,
    });
  });

  it('treats a limit of 0 as disabled and no variable as unlimited', async () => {
    const off = await boot(CONFIGURED_ENV, { quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '0' } });
    const refused = await off.send('POST', '/api/requests/comics', off.alice, { externalId: 'c1', title: 'Saga' });
    expect(refused).toMatchObject({ status: 429, json: { error: 'Comic requests requests are currently disabled' } });

    const unlimited = await boot(CONFIGURED_ENV);
    for (let i = 0; i < 3; i += 1) {
      expect((await unlimited.send('POST', '/api/requests/comics', unlimited.alice, { externalId: 'c1', title: 'Saga' })).status).toBe(201);
    }
  });

  it('lists the service for admins, enforces an admin override, and drops it while its feature is off', async () => {
    const h = await boot(CONFIGURED_ENV, { quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '5' } });
    const listed = async (): Promise<AdminQuotaIntegration | undefined> =>
      AdminQuotasResponseSchema.parse((await h.get('/api/admin/quotas', h.admin)).json).integrations.find(
        (i) => i.integration === 'comics',
      );
    expect((await listed())?.kinds).toEqual([
      expect.objectContaining({ kind: 'comic', limit: 5, fallback: 5, overridden: false }),
    ]);

    const put = await h.send('PUT', '/api/admin/quotas/comics', h.admin, {
      limits: { comic: { source: 'custom', value: 0 } },
    });
    expect(put.status).toBe(200);
    expect((await listed())?.kinds[0]).toMatchObject({ limit: 0, fallback: 5, overridden: true });

    const postsBefore = h.upstream.requests.filter((r) => r.method === 'POST').length;
    const refused = await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga' });
    expect(refused).toMatchObject({ status: 429, json: { error: 'Comic requests requests are currently disabled' } });
    expect(h.upstream.requests.filter((r) => r.method === 'POST')).toHaveLength(postsBefore);

    expect((await h.send('PUT', '/api/admin/features/panelarr', h.admin, { enabled: false })).status).toBe(200);
    expect(await listed()).toBeUndefined();
    expect((await h.send('PUT', '/api/admin/features/panelarr', h.admin, { enabled: true })).status).toBe(200);
    expect((await listed())?.kinds[0]).toMatchObject({ limit: 0, overridden: true });
  });
});

describe('email defaults for a new service', () => {
  it('lists the source for admins, can be overridden, and drops it while its feature is off', async () => {
    const h = await boot(CONFIGURED_ENV);
    const listed = async () =>
      AdminNotificationDefaultsSchema.parse((await h.get('/api/admin/notifications/defaults', h.admin)).json).sources.find(
        (s) => s.source === 'comics',
      );
    expect(await listed()).toEqual({ source: 'comics', label: 'Comics', email: false, fallback: false, overridden: false });

    const put = await h.send('PUT', '/api/admin/notifications/defaults/comics', h.admin, { email: true });
    expect(put.status).toBe(200);
    expect(await listed()).toMatchObject({ email: true, fallback: false, overridden: true });
    const account = LocalNotificationSourcesResponseSchema.parse((await h.get('/api/account/notifications/sources', h.alice)).json);
    expect(account.sources.find((s) => s.source === 'comics')).toMatchObject({ emailDefault: true, emailEnabled: true });

    expect((await h.send('PUT', '/api/admin/features/panelarr', h.admin, { enabled: false })).status).toBe(200);
    expect(await listed()).toBeUndefined();
    expect((await h.send('PUT', '/api/admin/features/panelarr', h.admin, { enabled: true })).status).toBe(200);
    expect(await listed()).toMatchObject({ email: true, overridden: true });
  });
});

describe('an admin switching a new service off', () => {
  async function switchComics(h: Harness, enabled: boolean): Promise<void> {
    const res = await h.send('PUT', '/api/admin/features/panelarr', h.admin, { enabled });
    expect(res.status).toBe(200);
  }

  it('removes it from every list, refuses its routes and never calls its client; switching on restores it', async () => {
    const h = await boot(CONFIGURED_ENV, { quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '5' } });
    const onLists = await readSharedLists(h, h.alice);
    expect(onLists.recent.items).toHaveLength(1);
    expect(onLists.footerIds).toContain('comics:unread');

    await switchComics(h, false);
    expect(await featureAvailable(h)).toBe(false);
    const callsBefore = h.upstream.requests.length;

    const off = await readSharedLists(h, h.alice);
    expect(off.recent.items).toEqual([]);
    expect(off.issues.providers.map((p) => p.id)).not.toContain('comics');
    expect(off.issues.items).toEqual([]);
    expect(off.footerIds.filter((id) => id.startsWith('comics:'))).toEqual([]);
    expect(off.cardIds).not.toContain('panelarr.start');
    expect(off.account.integrations).not.toHaveProperty('panelarr');
    expect(off.notificationSources).not.toContain('comics');
    for (const body of off.bodies.filter((_, i) => i !== 4)) expect(body.toLowerCase()).not.toMatch(/panelarr|comics/);

    const refusals = [
      await h.get('/api/requests/comics/search?q=saga', h.alice),
      await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga' }),
      await h.send('POST', '/api/issues/comics', h.alice, {
        target: { kind: 'comic', id: '12', title: 'Saga' },
        issueType: 'missing_pages',
        message: 'Page 9 is blank',
      }),
    ];
    for (const refusal of refusals) {
      expect(refusal).toMatchObject({ status: 403, json: { code: 'feature_disabled' } });
    }
    // Signed-out callers still learn nothing about the switch.
    expect((await h.get('/api/requests/comics/search?q=saga')).status).toBe(401);

    expect(h.upstream.requests).toHaveLength(callsBefore);

    await switchComics(h, true);
    expect(await featureAvailable(h)).toBe(true);
    const back = await readSharedLists(h, h.alice);
    expect(back.recent.items).toHaveLength(1);
    expect(back.issues.providers.map((p) => p.id)).toContain('comics');
    expect(back.footerIds).toEqual(expect.arrayContaining(['comics:unread', 'comics:owned']));
    expect(back.cardIds).toContain('panelarr.start');
    expect(back.account.integrations['panelarr']).toEqual({ unread: 4, region: 'EU' });
    expect(back.notificationSources).toContain('comics');
    expect((await h.get('/api/requests/comics/search?q=saga', h.alice)).status).toBe(200);
  });

  it('removes its quota group from the Account page while switched off', async () => {
    const h = await boot(CONFIGURED_ENV, { quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '5' } });
    await switchComics(h, false);
    const off = await readSharedLists(h, h.alice);
    expect(off.account.quotas.map((q) => q.integration)).not.toContain('comics');
  });


  it('leaves the launchpad card alone: it is an admin-managed link, not a feature', async () => {
    const h = await boot(CONFIGURED_ENV);
    await switchComics(h, false);
    const services = ServicesListResponseSchema.parse((await h.get('/api/services', h.alice)).json).services;
    expect(services.map((s) => s.slug)).toContain('panelarr');
  });
});

describe('a new service whose upstream fails', () => {
  const MODES: readonly UpstreamMode[] = ['down', 'error', 'junk', 'wrong-shape'];

  it.each(MODES)('keeps every shared endpoint at 200 without its part (%s)', async (mode) => {
    const h = await boot(CONFIGURED_ENV, { mode, quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '5' } });
    for (const who of [h.alice, h.admin]) {
      const lists = await readSharedLists(h, who);
      expect(lists.recent.items).toEqual([]);
      expect(lists.issues.items).toEqual([]);
      expect(lists.footerIds.filter((id) => id.startsWith('comics:'))).toEqual([]);
      expect(lists.account.integrations).not.toHaveProperty('panelarr');
      // Everything that needs no upstream still shows.
      expect(lists.cardIds).toContain('panelarr.start');
      expect(lists.notificationSources).toContain('comics');
      expect(lists.account.quotas.map((q) => q.integration)).toContain('comics');
    }
    expect(h.upstream.requests.length).toBeGreaterThan(0);

    const features = await h.get('/api/features', h.alice);
    expect(features.status).toBe(200);
    const services = await h.get('/api/services', h.alice);
    expect(services.status).toBe(200);
  });

  it.each(MODES)('answers its own routes with 502 and does not count the request (%s)', async (mode) => {
    const h = await boot(CONFIGURED_ENV, { mode, quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '1' } });
    const search = await h.get('/api/requests/comics/search?q=saga', h.alice);
    expect(search).toMatchObject({ status: 502, json: { error: 'Unable to search comics' } });
    const create = await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga' });
    expect(create).toMatchObject({ status: 502, json: { error: 'Unable to submit the comic request' } });
    // The failed request did not use up the single allowed request.
    h.upstream.mode = 'ok';
    expect((await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga' })).status).toBe(201);
  });

  it('reports Connections as unreachable when the host does not answer', async () => {
    const h = await boot(CONFIGURED_ENV, { mode: 'down' });
    const connections = ConnectionsResponseSchema.parse((await h.get('/api/admin/connections', h.admin)).json).connections;
    expect(connections.find((c) => c.slug === 'panelarr')?.state).toBe('unreachable');
  });
});

describe('a new service keeps its secrets out of responses', () => {
  const MODES: readonly UpstreamMode[] = ['ok', 'down', 'error', 'junk', 'wrong-shape'];

  it.each(MODES)('never sends the key, URL, host or an upstream-only field (%s)', async (mode) => {
    const h = await boot(CONFIGURED_ENV, { mode, quotaEnv: { REQUEST_LIMIT_COMICS_COMIC: '5' } });
    const forbidden = [PANELARR_KEY, PANELARR_URL, PANELARR_HOST, UPSTREAM_ONLY_SECRET];
    const bodies: string[] = [];
    for (const who of [h.alice, h.admin]) {
      bodies.push(...(await readSharedLists(h, who)).bodies);
    }
    for (const url of ['/api/features', '/api/admin/features', '/api/admin/connections', '/api/admin/services']) {
      bodies.push((await h.get(url, h.admin)).body);
    }
    bodies.push((await h.get('/api/requests/comics/search?q=saga', h.alice)).body);
    bodies.push((await h.send('POST', '/api/requests/comics', h.alice, { externalId: 'c1', title: 'Saga' })).body);
    bodies.push((await h.send('POST', '/api/requests/comics', h.alice, { title: '' })).body);
    for (const body of bodies) {
      for (const secret of forbidden) {
        // The admin service list is the one place the host may appear, as the card's launch address.
        if (secret !== PANELARR_KEY && secret !== UPSTREAM_ONLY_SECRET && body.includes('"launchUrl"')) continue;
        expect(body).not.toContain(secret);
      }
    }
    // The key is never part of any response, launch address or not.
    expect(bodies.join('\n')).not.toContain(PANELARR_KEY);
  });
});
