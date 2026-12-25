import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ConnectionsResponseSchema, type ConnectionItem } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createConnectionService, CONNECTION_CACHE_TTL_MS } from '../services/connections.js';

const SECRET_VALUES: Record<string, string> = {
  PLEX_SERVER_URL: 'http://plex-host-9f1.example.test:32400',
  PLEX_SERVER_TOKEN: 'tok-plex-7c2d1e',
  PLEX_MACHINE_ID: 'machine-id-4b8a',
  SEERR_URL: 'http://seerr-host-3a7.example.test',
  SEERR_API_KEY: 'key-seerr-91ab33',
  TRACKSEERR_URL: 'http://track-host-5d2.example.test',
  TRACKSEERR_API_KEY: 'key-track-c0ffee',
  TRACKSEERR_INTERNAL_SECRET: 'secret-track-internal-11',
  CALIBRE_WEB_URL: 'http://calibre-host-8e4.example.test',
  CALIBRE_WEB_USERNAME: 'user-calibre-zed',
  CALIBRE_WEB_PASSWORD: 'pass-calibre-hunter2',
  AUDIOBOOKSHELF_URL: 'http://abs-host-2c6.example.test',
  AUDIOBOOKSHELF_API_KEY: 'key-abs-deadbeef',
  SHELFMARK_URL: 'http://shelf-host-6f0.example.test',
  SHELFMARK_API_KEY: 'key-shelf-0badf00d',
  HARDCOVER_API_TOKEN: 'tok-hardcover-abc999',
  TAUTULLI_URL: 'http://tautulli-host-1d9.example.test',
  TAUTULLI_API_KEY: 'key-tautulli-feed42',
  UPTIME_KUMA_URL: 'http://kuma-host-7b3.example.test',
  UPTIME_KUMA_SLUG: 'slug-kuma-public-page',
};

function okResponse(status = 200): Response {
  return new Response('{}', { status });
}

describe('GET /api/admin/connections', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function setup(
    env: Record<string, string>,
    fetchMock: typeof fetch,
    extra: readonly IntegrationDescriptor[] = [],
  ): Promise<{ server: FastifyInstance; admin: string; user: string }> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
    const db = openDatabase(':memory:');
    const mk = (plexId: string, role: 'admin' | 'user'): string => {
      const u = upsertUser(db, {
        plexUserId: plexId,
        username: plexId,
        email: `${plexId}@example.com`,
        thumb: null,
        role,
      });
      const s = createSession(db, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      return `${SESSION_COOKIE_NAME}=${s.rawToken}`;
    };
    const integrations = createDefaultIntegrationRegistry();
    for (const d of extra) integrations.register(d);
    const server = await buildApp({
      config,
      db,
      integrations,
      connectionFetch: fetchMock,
      logger: false,
    });
    app = server;
    return { server, admin: mk('admin-1', 'admin'), user: mk('user-1', 'user') };
  }

  async function fetchList(
    server: FastifyInstance,
    cookie: string,
  ): Promise<ConnectionItem[]> {
    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/connections',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return ConnectionsResponseSchema.parse(res.json()).connections;
  }

  it('is 401 without a session, 403 for a user, 200 for an admin', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, admin, user } = await setup({}, fetchMock);
    expect((await server.inject({ method: 'GET', url: '/api/admin/connections' })).statusCode).toBe(401);
    expect(
      (await server.inject({ method: 'GET', url: '/api/admin/connections', headers: { cookie: user } }))
        .statusCode,
    ).toBe(403);
    expect(
      (await server.inject({ method: 'GET', url: '/api/admin/connections', headers: { cookie: admin } }))
        .statusCode,
    ).toBe(200);
  });

  it('reports every integration with requirements as not_configured and fetches nothing', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, admin } = await setup({}, fetchMock);
    const items = await fetchList(server, admin);
    expect(items.map((i) => i.slug)).toEqual([
      'plex',
      'jellyfin',
      'emby',
      'seerr',
      'ombi',
      'trackseerr',
      'calibre-web',
      'audiobookshelf',
      'shelfmark',
      'audiobookrequest',
      'komga',
      'kavita',
      'navidrome',
      'tautulli',
      'jellystat',
      'uptime-kuma',
      'apprise',
    ]);
    expect(items.every((i) => i.state === 'not_configured' && i.checkedAt === null)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('marks a partly configured integration incomplete and names the missing variable', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, admin } = await setup(
      { PLEX_SERVER_URL: SECRET_VALUES.PLEX_SERVER_URL ?? '' },
      fetchMock,
    );
    const plex = (await fetchList(server, admin)).find((i) => i.slug === 'plex');
    expect(plex?.state).toBe('incomplete');
    expect(plex?.env).toEqual([
      { name: 'PLEX_SERVER_URL', required: true, set: true, kind: 'url' },
      { name: 'PLEX_SERVER_TOKEN', required: true, set: false, kind: 'secret' },
      { name: 'PLEX_MACHINE_ID', required: false, set: false, kind: 'text' },
    ]);
    expect(plex?.features).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats blank values as unset and uptime-kuma as incomplete without its slug', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const { server, admin } = await setup(
      { UPTIME_KUMA_URL: SECRET_VALUES.UPTIME_KUMA_URL ?? '', UPTIME_KUMA_SLUG: '   ' },
      fetchMock,
    );
    const kuma = (await fetchList(server, admin)).find((i) => i.slug === 'uptime-kuma');
    expect(kuma?.state).toBe('incomplete');
    expect(kuma?.env.find((v) => v.name === 'UPTIME_KUMA_SLUG')?.set).toBe(false);
  });

  it.each([200, 401, 500])('reports reachable when the service answers %i', async (status) => {
    const fetchMock = vi.fn<typeof fetch>(async () => okResponse(status));
    const { server, admin } = await setup(
      {
        SEERR_URL: SECRET_VALUES.SEERR_URL ?? '',
        SEERR_API_KEY: SECRET_VALUES.SEERR_API_KEY ?? '',
      },
      fetchMock,
    );
    const seerr = (await fetchList(server, admin)).find((i) => i.slug === 'seerr');
    expect(seerr?.state).toBe('reachable');
    expect(seerr?.checkedAt).not.toBeNull();
    expect(seerr?.features).toEqual(['movies_tv']);
  });

  it.each([
    ['network error', () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })],
    ['timeout', () => new DOMException('The operation timed out', 'TimeoutError')],
  ])('reports unreachable on %s', async (_label, makeError) => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw makeError();
    });
    const { server, admin } = await setup(
      {
        SEERR_URL: SECRET_VALUES.SEERR_URL ?? '',
        SEERR_API_KEY: SECRET_VALUES.SEERR_API_KEY ?? '',
      },
      fetchMock,
    );
    const seerr = (await fetchList(server, admin)).find((i) => i.slug === 'seerr');
    expect(seerr?.state).toBe('unreachable');
  });

  it('never lets optional variables make an integration incomplete', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okResponse());
    const { server, admin } = await setup(
      {
        CALIBRE_WEB_URL: SECRET_VALUES.CALIBRE_WEB_URL ?? '',
        SHELFMARK_URL: SECRET_VALUES.SHELFMARK_URL ?? '',
        PLEX_SERVER_URL: SECRET_VALUES.PLEX_SERVER_URL ?? '',
        PLEX_SERVER_TOKEN: SECRET_VALUES.PLEX_SERVER_TOKEN ?? '',
      },
      fetchMock,
    );
    const items = await fetchList(server, admin);
    for (const slug of ['calibre-web', 'shelfmark', 'plex']) {
      expect(items.find((i) => i.slug === slug)?.state).toBe('reachable');
    }
    const calibre = items.find((i) => i.slug === 'calibre-web');
    expect(calibre?.env.filter((v) => !v.required).every((v) => !v.set)).toBe(true);
  });

  it('only probes configured integrations, with no credentials anywhere in the request', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      calls.push({ url: String(input), init });
      return okResponse();
    });
    const { server, admin } = await setup(
      {
        ...SECRET_VALUES,
        // seerr incomplete, tautulli not configured at all
        SEERR_API_KEY: '',
        TAUTULLI_URL: '',
        TAUTULLI_API_KEY: '',
      },
      fetchMock,
    );
    await fetchList(server, admin);
    const urls = calls.map((c) => c.url);
    expect(urls.some((u) => u.includes('seerr-host'))).toBe(false);
    expect(urls.some((u) => u.includes('tautulli-host'))).toBe(false);
    expect(urls.some((u) => u.includes('plex-host'))).toBe(true);
    const sensitive = Object.entries(SECRET_VALUES)
      .filter(([k]) => /KEY|TOKEN|PASS|SECRET|USERNAME|SLUG|MACHINE/.test(k))
      .map(([, v]) => v);
    for (const call of calls) {
      expect(call.init?.headers).toBeUndefined();
      expect(call.init?.credentials).toBeUndefined();
      for (const value of sensitive) expect(call.url).not.toContain(value);
    }
  });

  it('shares one probe run between parallel calls and reprobes after 30 s', async () => {
    let nowMs = Date.parse('2026-01-01T00:00:00Z');
    const fetchMock = vi.fn<typeof fetch>(async () => okResponse());
    const config = loadConfig({
      NODE_ENV: 'test',
      SEERR_URL: SECRET_VALUES.SEERR_URL ?? '',
      SEERR_API_KEY: SECRET_VALUES.SEERR_API_KEY ?? '',
    });
    const service = createConnectionService({
      descriptors: createDefaultIntegrationRegistry().list(),
      config,
      fetchImpl: fetchMock,
      now: () => new Date(nowMs),
    });
    await Promise.all([service.list(), service.list()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    nowMs += CONNECTION_CACHE_TTL_MS - 1;
    await service.list();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    nowMs += 1;
    await service.list();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('exposes no URL, host, key, token or password in the body or the logs', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes('seerr-host')) {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: { code: 'ECONNREFUSED' },
          message: `connect failed ${String(input)}`,
        });
      }
      return okResponse();
    });
    const { server, admin } = await setup(SECRET_VALUES, fetchMock);
    const res = await server.inject({
      method: 'GET',
      url: '/api/admin/connections',
      headers: { cookie: admin },
    });
    expect(res.statusCode).toBe(200);
    const body = res.body;
    for (const value of Object.values(SECRET_VALUES)) expect(body).not.toContain(value);
    for (const host of ['plex-host', 'seerr-host', 'kuma-host', 'http://', 'https://']) {
      expect(body).not.toContain(host);
    }

    const logged: string[] = [];
    const service = createConnectionService({
      descriptors: createDefaultIntegrationRegistry().list(),
      config: loadConfig({ NODE_ENV: 'test', ...SECRET_VALUES }),
      fetchImpl: fetchMock,
      logger: { warn: (obj, msg) => logged.push(JSON.stringify({ obj, msg })) },
    });
    await service.list();
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).toContain('seerr');
    for (const value of Object.values(SECRET_VALUES)) expect(logged.join('\n')).not.toContain(value);
    expect(logged.join('\n')).not.toContain('seerr-host');
  });

  it('lists a registered fake integration with its own variables', async () => {
    const fake: IntegrationDescriptor = {
      slug: 'fakeflix',
      name: 'Fakeflix',
      description: 'Fake streaming',
      categories: ['media'],
      icon: 'film',
      envKeys: ['FAKEFLIX_URL', 'FAKEFLIX_KEY'],
      optionalEnvKeys: ['FAKEFLIX_REGION'],
      capabilities: [],
      features: [{ id: 'fakeflix', isConfigured: () => true }],
      create: () => ({}),
    };
    const fetchMock = vi.fn<typeof fetch>();
    const { server, admin } = await setup({}, fetchMock, [fake]);
    const item = (await fetchList(server, admin)).find((i) => i.slug === 'fakeflix');
    expect(item).toMatchObject({
      state: 'not_configured',
      features: ['fakeflix'],
      env: [
        { name: 'FAKEFLIX_URL', required: true, set: false },
        { name: 'FAKEFLIX_KEY', required: true, set: false },
        { name: 'FAKEFLIX_REGION', required: false, set: false },
      ],
    });

    // A descriptor with all required variables but no blueprint is `configured` without any fetch.
    const service = createConnectionService({
      descriptors: [fake],
      config: loadConfig({ NODE_ENV: 'test', FAKEFLIX_URL: 'http://fakeflix.test', FAKEFLIX_KEY: 'k' }),
      fetchImpl: fetchMock,
    });
    const [configured] = await service.list();
    expect(configured?.state).toBe('configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the Shelfmark scheduler line for a 1.9 health body and hides it for an older one', async () => {
    const bodyFor = (body: unknown): typeof fetch =>
      vi.fn<typeof fetch>(async (input) =>
        String(input).includes('shelf-host')
          ? new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
          : okResponse(),
      );
    const env = { SHELFMARK_URL: SECRET_VALUES['SHELFMARK_URL'] ?? '' };
    const stale = await setup(env, bodyFor({ status: 'ok', scheduler: { enabled: true, healthy: false, seconds_since_last_cycle: 90_000, secret: 'x' } }));
    const warn = (await fetchList(stale.server, stale.admin)).find((i) => i.slug === 'shelfmark');
    expect(warn?.details).toEqual([
      { label: 'Hardcover sync scheduler', value: 'Stale or failing (last cycle 25h ago)', tone: 'warn' },
    ]);
    expect(JSON.stringify(warn?.details)).not.toContain('secret');
    await app?.close();
    const old = await setup(env, bodyFor({ status: 'ok', coordinator: 'running' }));
    const plain = (await fetchList(old.server, old.admin)).find((i) => i.slug === 'shelfmark');
    expect(plain?.state).toBe('reachable');
    expect(plain?.details).toBeUndefined();
  });

  it('reads a registered fake integration health detail through its own describeHealth', async () => {
    const fake: IntegrationDescriptor = {
      slug: 'fakeflix',
      name: 'Fakeflix',
      description: 'Fake streaming',
      categories: ['media'],
      icon: 'film',
      blueprint: {
        healthProbePath: '/health',
        visibility: 'admin_only',
        sortOrder: 99,
        actionLabel: 'Open',
        getUrl: (config) => config.shelfmarkUrl,
        describeHealth: (body) =>
          typeof body === 'object' && body !== null && 'queue' in body
            ? [{ label: 'Queue', value: 'Backed up', tone: 'warn' }]
            : [],
      },
      envKeys: ['SHELFMARK_URL'],
      capabilities: [],
      create: () => ({}),
    };
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{"queue":9}', { status: 200 }));
    const service = createConnectionService({
      descriptors: [fake],
      config: loadConfig({ NODE_ENV: 'test', SHELFMARK_URL: 'http://fakeflix.example.test' }),
      fetchImpl: fetchMock,
    });
    const [item] = await service.list();
    expect(item?.details).toEqual([{ label: 'Queue', value: 'Backed up', tone: 'warn' }]);
  });

  it('adds a non-failing Calibre-Web thumbnail advisory only when thumbnailStatus() is disabled', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => okResponse());
    const config = loadConfig({
      NODE_ENV: 'test',
      CALIBRE_WEB_URL: SECRET_VALUES['CALIBRE_WEB_URL'] ?? '',
    });
    let status: 'enabled' | 'disabled' | 'unknown' = 'unknown';
    const service = createConnectionService({
      descriptors: createDefaultIntegrationRegistry().list(),
      config,
      fetchImpl: fetchMock,
      bookLibrary: { thumbnailStatus: () => status },
    });

    const unknownCalibre = (await service.list()).find((i) => i.slug === 'calibre-web');
    expect(unknownCalibre?.state).toBe('reachable');
    expect(unknownCalibre?.advisories).toBeUndefined();

    status = 'disabled';
    const disabledCalibre = (await service.list()).find((i) => i.slug === 'calibre-web');
    expect(disabledCalibre?.state).toBe('reachable');
    expect(disabledCalibre?.advisories).toEqual([
      'Cover thumbnails are off in Calibre-Web. Turn on thumbnail generation (Admin › Scheduled tasks) so book pages load faster.',
    ]);

    status = 'enabled';
    const enabledCalibre = (await service.list()).find((i) => i.slug === 'calibre-web');
    expect(enabledCalibre?.state).toBe('reachable');
    expect(enabledCalibre?.advisories).toBeUndefined();
  });
});
