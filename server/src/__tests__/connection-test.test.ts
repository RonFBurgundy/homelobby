import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  ConnectionsResponseSchema,
  ConnectionTestResponseSchema,
  type ConnectionItem,
  type ConnectionTestResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createDefaultIntegrationRegistry, type IntegrationDescriptor } from '../integrations/index.js';
import {
  createSession,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../security/sessions.js';

const REAL_KEY = 'key-seerr-real-91ab33';
const TYPED_KEY = 'typed-seerr-key-5e77aa';
const TYPED_HOST = 'typed-host-4f2.example.test';

const SEERR_ENV: Record<string, string> = {
  SEERR_URL: 'http://configured-seerr.example.test',
  SEERR_API_KEY: REAL_KEY,
};

const fakeDescriptor: IntegrationDescriptor = {
  slug: 'fake',
  name: 'Fake',
  description: 'A second integration registered by a test.',
  categories: ['utilities'],
  icon: 'server',
  blueprint: {
    healthProbePath: '/health',
    visibility: 'admin_only',
    sortOrder: 99,
    actionLabel: 'Open',
    getUrl: (_config, env) => env.get('FAKE_URL'),
  },
  envKeys: ['FAKE_URL', 'FAKE_TOKEN'],
  optionalEnvKeys: ['FAKE_NOTE', 'FAKE_LABEL'],
  envKinds: { FAKE_NOTE: 'secret' },
  testConnection: async ({ baseUrl, values, fetchImpl, timeoutMs }) => {
    const res = await fetchImpl(`${baseUrl}/whoami`, {
      headers: { 'X-Fake': values['FAKE_TOKEN'] ?? '' },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401) return 'auth_failed';
    return res.status === 200 ? 'ok' : 'unexpected_response';
  },
  capabilities: [],
  create: () => ({}),
};

interface Harness {
  readonly server: FastifyInstance;
  readonly adminCookie: string;
  readonly userCookie: string;
  readonly csrf: string;
  readonly logs: string[];
}

describe('POST /api/admin/connections/:slug/test', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function setup(
    env: Record<string, string>,
    fetchMock: typeof fetch,
    extra: readonly IntegrationDescriptor[] = [],
  ): Promise<Harness> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
    const db = openDatabase(':memory:');
    const sessions = new Map<string, { cookie: string; csrf: string }>();
    for (const [id, role] of [['admin-1', 'admin'], ['user-1', 'user']] as const) {
      const u = upsertUser(db, {
        plexUserId: id,
        username: id,
        email: `${id}@example.com`,
        thumb: null,
        role,
      });
      const s = createSession(db, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      sessions.set(id, { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken });
    }
    const integrations = createDefaultIntegrationRegistry();
    for (const d of extra) integrations.register(d);
    const logs: string[] = [];
    const server = await buildApp({
      config,
      db,
      integrations,
      connectionFetch: fetchMock,
      logger: true,
      logStream: { write: (line) => logs.push(line) },
    });
    app = server;
    const admin = sessions.get('admin-1');
    const user = sessions.get('user-1');
    if (!admin || !user) throw new Error('sessions not created');
    return { server, adminCookie: admin.cookie, userCookie: user.cookie, csrf: admin.csrf, logs };
  }

  function post(
    h: Harness,
    slug: string,
    values: Record<string, string>,
    headers: Record<string, string> = { cookie: h.adminCookie, [CSRF_HEADER_NAME]: h.csrf },
  ) {
    return h.server.inject({
      method: 'POST',
      url: `/api/admin/connections/${slug}/test`,
      headers,
      payload: { values },
    });
  }

  async function verdict(h: Harness, slug: string, values: Record<string, string>): Promise<ConnectionTestResponse> {
    const res = await post(h, slug, values);
    expect(res.statusCode).toBe(200);
    return ConnectionTestResponseSchema.parse(res.json());
  }

  const typedSeerr = { SEERR_URL: `http://${TYPED_HOST}/`, SEERR_API_KEY: TYPED_KEY };

  it('is refused for a non-admin and without a CSRF token', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const h = await setup({}, fetchMock);
    const nonAdmin = await post(h, 'seerr', typedSeerr, { cookie: h.userCookie, [CSRF_HEADER_NAME]: h.csrf });
    expect(nonAdmin.statusCode).toBe(403);
    expect((await post(h, 'seerr', typedSeerr, { cookie: h.adminCookie })).statusCode).toBe(403);
    expect((await post(h, 'seerr', typedSeerr, {})).statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rate limits the 11th call in a minute', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const h = await setup({}, fetchMock);
    const codes: number[] = [];
    for (let i = 0; i < 11; i += 1) codes.push((await post(h, 'seerr', {})).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('answers 404 for an unknown slug and for an integration with no address to test', async () => {
    const h = await setup({}, vi.fn<typeof fetch>());
    expect((await post(h, 'nope', {})).statusCode).toBe(404);
    expect((await post(h, 'homelobby', {})).statusCode).toBe(404);
    expect((await post(h, 'apprise', { APPRISE_URL: 'http://a.example.test' })).statusCode).toBe(404);
  });

  it('answers 400 for a malformed body without echoing values', async () => {
    const h = await setup({}, vi.fn<typeof fetch>());
    const res = await h.server.inject({
      method: 'POST',
      url: '/api/admin/connections/seerr/test',
      headers: { cookie: h.adminCookie, [CSRF_HEADER_NAME]: h.csrf },
      payload: { values: { SEERR_API_KEY: 5 } },
    });
    expect(res.statusCode).toBe(400);
    const tooMany = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`K${i}`, 'v']));
    expect((await post(h, 'seerr', tooMany)).statusCode).toBe(400);
  });

  it('reports incomplete when a required value is missing or blank', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const h = await setup({}, fetchMock);
    expect((await verdict(h, 'seerr', { SEERR_URL: 'http://x.example.test' })).result).toBe('incomplete');
    expect((await verdict(h, 'seerr', { ...typedSeerr, SEERR_API_KEY: '   ' })).result).toBe('incomplete');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks the cloud metadata address and other unsafe URLs without fetching', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const h = await setup({}, fetchMock);
    for (const url of ['http://169.254.169.254', 'file:///etc/passwd', 'http://u:p@host.example.test']) {
      expect((await verdict(h, 'seerr', { SEERR_URL: url, SEERR_API_KEY: TYPED_KEY })).result).toBe('blocked');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never uses configured values: a missing typed key is incomplete and nothing is fetched', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const h = await setup(SEERR_ENV, fetchMock);
    const res = await verdict(h, 'seerr', { SEERR_URL: `http://${TYPED_HOST}` });
    expect(res.result).toBe('incomplete');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends only typed values to the typed host and drops unknown keys', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ results: [] }));
    const h = await setup(SEERR_ENV, fetchMock);
    const res = await verdict(h, 'seerr', { ...typedSeerr, SESSION_SECRET: 'leak-me', EXTRA: 'x' });
    expect(res.result).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toMatch(new RegExp(`^http://${TYPED_HOST}/api/v1/user`));
    const sent = JSON.stringify([url, init?.headers]);
    expect(sent).toContain(TYPED_KEY);
    expect(sent).not.toContain(REAL_KEY);
    expect(sent).not.toContain('leak-me');
    expect(sent).not.toContain('configured-seerr');
  });

  it.each([
    ['401', () => new Response('nope', { status: 401 }), 'auth_failed'],
    ['403', () => new Response('nope', { status: 403 }), 'auth_failed'],
    ['200 with the expected shape', () => Response.json({ results: [] }), 'ok'],
    ['200 with another shape', () => Response.json({ hello: 'world' }), 'unexpected_response'],
    ['200 that is not JSON', () => new Response('<html>', { status: 200 }), 'unexpected_response'],
    ['302', () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }), 'unexpected_response'],
    ['500', () => new Response('boom', { status: 500 }), 'unexpected_response'],
  ] as const)('maps an adapter answer of %s to %s', async (_label, answer, expected) => {
    const h = await setup({}, vi.fn<typeof fetch>(async () => answer()));
    const res = await verdict(h, 'seerr', typedSeerr);
    expect(res.result).toBe(expected);
    expect(res.message.length).toBeGreaterThan(0);
  });

  it('maps a thrown fetch to unreachable', async () => {
    const h = await setup({}, vi.fn<typeof fetch>(async () => {
      throw new TypeError('fetch failed');
    }));
    expect((await verdict(h, 'seerr', typedSeerr)).result).toBe('unreachable');
  });

  it('falls back to reachability for an integration without an adapter', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 200 }));
    const h = await setup({}, fetchMock);
    const res = await verdict(h, 'shelfmark', { SHELFMARK_URL: `http://${TYPED_HOST}` });
    expect(res.result).toBe('reachable');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`http://${TYPED_HOST}/api/health`);
    const down = await setup({}, vi.fn<typeof fetch>(async () => {
      throw new TypeError('fetch failed');
    }));
    expect((await verdict(down, 'shelfmark', { SHELFMARK_URL: `http://${TYPED_HOST}` })).result).toBe('unreachable');
  });

  it('checks Plex by its identity endpoint and the token at plex.tv', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) =>
      String(input).startsWith('https://plex.tv/') ? new Response('', { status: 401 }) : Response.json({}),
    );
    const h = await setup({}, fetchMock);
    const res = await verdict(h, 'plex', { PLEX_SERVER_URL: `http://${TYPED_HOST}:32400`, PLEX_SERVER_TOKEN: 't0k' });
    expect(res.result).toBe('auth_failed');
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      `http://${TYPED_HOST}:32400/identity`,
      'https://plex.tv/api/v2/user',
    ]);
  });

  it('logs neither the typed host nor any typed value, only slug and error code', async () => {
    const h = await setup({}, vi.fn<typeof fetch>(async () => {
      throw Object.assign(new TypeError(`connect ECONNREFUSED ${TYPED_HOST} key=${TYPED_KEY}`), { code: 'ECONNREFUSED' });
    }));
    expect((await verdict(h, 'seerr', typedSeerr)).result).toBe('unreachable');
    await verdict(h, 'shelfmark', { SHELFMARK_URL: `http://${TYPED_HOST}` });
    const all = h.logs.join('\n');
    expect(all).toContain('Connection test failed');
    expect(all).toContain('ECONNREFUSED');
    expect(all).not.toContain(TYPED_HOST);
    expect(all).not.toContain(TYPED_KEY);
  });

  it('never puts upstream text or typed values in the response', async () => {
    const h = await setup({}, vi.fn<typeof fetch>(async () => new Response(`secret upstream ${TYPED_KEY}`, { status: 500 })));
    const res = await post(h, 'seerr', typedSeerr);
    expect(res.body).not.toContain('upstream');
    expect(res.body).not.toContain(TYPED_KEY);
    expect(res.body).not.toContain(TYPED_HOST);
  });

  describe('a second integration registered by a test (invariant 7)', () => {
    it('shows its kinds and testability in the list and tests end to end', async () => {
      const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
        const header = new Headers(init?.headers).get('X-Fake');
        return new Response('', { status: header === 'good' ? 200 : 401 });
      });
      const h = await setup({}, fetchMock, [fakeDescriptor]);
      const list = await h.server.inject({ method: 'GET', url: '/api/admin/connections', headers: { cookie: h.adminCookie } });
      const items: ConnectionItem[] = ConnectionsResponseSchema.parse(list.json()).connections;
      const fake = items.find((i) => i.slug === 'fake');
      expect(fake?.testable).toBe(true);
      expect(fake?.env.map((e) => [e.name, e.kind])).toEqual([
        ['FAKE_URL', 'url'],
        ['FAKE_TOKEN', 'secret'],
        ['FAKE_NOTE', 'secret'],
        ['FAKE_LABEL', 'text'],
      ]);
      expect(items.find((i) => i.slug === 'homelobby')).toBeUndefined();
      expect(items.find((i) => i.slug === 'apprise')?.testable).toBe(false);
      expect(items.find((i) => i.slug === 'seerr')?.testable).toBe(true);

      const good = await verdict(h, 'fake', { FAKE_URL: `http://${TYPED_HOST}`, FAKE_TOKEN: 'good', FAKE_NOTE: 'n' });
      expect(good.result).toBe('ok');
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`http://${TYPED_HOST}/whoami`);
      const bad = await verdict(h, 'fake', { FAKE_URL: `http://${TYPED_HOST}`, FAKE_TOKEN: 'bad' });
      expect(bad.result).toBe('auth_failed');
      expect((await verdict(h, 'fake', { FAKE_URL: `http://${TYPED_HOST}` })).result).toBe('incomplete');
    });
  });

  describe('READ_ONLY copy', () => {
    it('allows the test POST but still refuses another admin POST', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ results: [] }));
      const h = await setup({ READ_ONLY: 'true' }, fetchMock);
      expect((await verdict(h, 'seerr', typedSeerr)).result).toBe('ok');
      const other = await h.server.inject({
        method: 'POST',
        url: '/api/admin/connections/seerr/other',
        headers: { cookie: h.adminCookie, [CSRF_HEADER_NAME]: h.csrf },
        payload: {},
      });
      expect(other.statusCode).toBe(403);
    });
  });
});
