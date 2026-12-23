import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { BannersResponseSchema, type Banner } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createBannerRegistry,
  createUptimeKumaBannerSource,
  parseStatusPageBanners,
  type BannerSource,
} from '../services/banners/index.js';

interface Who {
  readonly cookie: string;
  readonly csrf: string;
}

let apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
});

function who(db: Database.Database, secret: string, id: string, role: 'admin' | 'user'): Who {
  const user = upsertUser(db, { plexUserId: id, username: id, email: `${id}@example.com`, thumb: null, role });
  const session = createSession(db, { userId: user.id, ttlDays: 7 }, secret);
  return { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
}

async function setup(extra: Partial<Parameters<typeof buildApp>[0]> = {}, env: Record<string, string> = {}) {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
  const db = openDatabase(':memory:');
  const alice = who(db, config.sessionSecret, 'alice', 'user');
  const bob = who(db, config.sessionSecret, 'bob', 'user');
  const admin = who(db, config.sessionSecret, 'root', 'admin');
  const app = await buildApp({ config, db, logger: false, startBackgroundWorkers: false, ...extra });
  apps.push(app);
  return { app, db, alice, bob, admin };
}

type H = Awaited<ReturnType<typeof setup>>;

function call(h: H, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, w?: Who, payload?: object, csrf = true) {
  return h.app.inject({
    method,
    url,
    headers: { ...(w ? { cookie: w.cookie } : {}), ...(w && csrf ? { [CSRF_HEADER_NAME]: w.csrf } : {}) },
    ...(payload ? { payload } : {}),
  });
}

const valid = { severity: 'warning', title: 'Planned work', body: 'Back soon', dismissible: true };

async function banners(h: H, w: Who): Promise<Banner[]> {
  const res = await call(h, 'GET', '/api/banners', w);
  expect(res.statusCode).toBe(200);
  return BannersResponseSchema.parse(res.json()).banners;
}

describe('announcement admin routes', () => {
  it('requires a session, admin role and CSRF', async () => {
    const h = await setup();
    expect((await call(h, 'GET', '/api/admin/announcements')).statusCode).toBe(401);
    expect((await call(h, 'GET', '/api/admin/announcements', h.alice)).statusCode).toBe(403);
    expect((await call(h, 'POST', '/api/admin/announcements', h.alice, valid)).statusCode).toBe(403);
    expect((await call(h, 'POST', '/api/admin/announcements', h.admin, valid, false)).statusCode).toBe(403);
    expect((await call(h, 'GET', '/api/admin/announcements', h.admin)).json()).toEqual({ announcements: [] });
  });

  it('creates, lists, updates and deletes', async () => {
    const h = await setup();
    const created = await call(h, 'POST', '/api/admin/announcements', h.admin, valid);
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: number }).id;
    const list = (await call(h, 'GET', '/api/admin/announcements', h.admin)).json() as {
      announcements: Array<{ id: number; title: string }>;
    };
    expect(list.announcements.map((a) => a.title)).toEqual(['Planned work']);

    const updated = await call(h, 'PUT', `/api/admin/announcements/${id}`, h.admin, {
      ...valid,
      title: 'Edited',
      severity: 'critical',
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ title: 'Edited', severity: 'critical' });
    expect((await call(h, 'PUT', '/api/admin/announcements/9999', h.admin, valid)).statusCode).toBe(404);

    expect((await call(h, 'DELETE', `/api/admin/announcements/${id}`, h.admin)).statusCode).toBe(204);
    expect((await call(h, 'DELETE', `/api/admin/announcements/${id}`, h.admin)).statusCode).toBe(404);
  });

  it('rejects bad input: empty title, oversize body, bad severity, inverted window, unknown keys', async () => {
    const h = await setup();
    const bad: object[] = [
      { ...valid, title: '  ' },
      { ...valid, body: 'x'.repeat(1001) },
      { ...valid, severity: 'fatal' },
      { ...valid, startsAt: '2030-01-02T00:00:00Z', endsAt: '2030-01-01T00:00:00Z' },
      { ...valid, startsAt: 'not a date' },
      { ...valid, html: '<b>x</b>' },
    ];
    for (const payload of bad) {
      expect((await call(h, 'POST', '/api/admin/announcements', h.admin, payload)).statusCode).toBe(400);
    }
  });

  it('stores markup as plain text, unchanged', async () => {
    const h = await setup();
    await call(h, 'POST', '/api/admin/announcements', h.admin, { ...valid, title: '<img src=x onerror=1>' });
    const [b] = await banners(h, h.alice);
    expect(b?.title).toBe('<img src=x onerror=1>');
  });
});

describe('GET /api/banners', () => {
  it('requires a session', async () => {
    const h = await setup();
    expect((await call(h, 'GET', '/api/banners')).statusCode).toBe(401);
  });

  it('applies the time window and sorts by severity', async () => {
    const h = await setup();
    const past = '2020-01-01T00:00:00Z';
    const future = '2999-01-01T00:00:00Z';
    const post = (p: object) => call(h, 'POST', '/api/admin/announcements', h.admin, { ...valid, ...p });
    await post({ title: 'info-now', severity: 'info' });
    await post({ title: 'critical-now', severity: 'critical', startsAt: past, endsAt: future });
    await post({ title: 'not-yet', startsAt: future });
    await post({ title: 'expired', startsAt: '2019-01-01T00:00:00Z', endsAt: past });
    await post({ title: 'warning-now', severity: 'warning' });
    expect((await banners(h, h.alice)).map((b) => b.title)).toEqual(['critical-now', 'warning-now', 'info-now']);
  });

  it('dismissal is per user and idempotent; non-dismissible refuses', async () => {
    const h = await setup();
    const a = (await call(h, 'POST', '/api/admin/announcements', h.admin, valid)).json() as { id: number };
    const sticky = (
      await call(h, 'POST', '/api/admin/announcements', h.admin, { ...valid, title: 'Sticky', dismissible: false })
    ).json() as { id: number };

    const url = (id: number) => `/api/banners/${encodeURIComponent(`announcement:${id}`)}/dismiss`;
    expect((await call(h, 'POST', url(a.id))).statusCode).toBe(401);
    expect((await call(h, 'POST', url(a.id), h.alice, undefined, false)).statusCode).toBe(403);
    expect((await call(h, 'POST', url(a.id), h.alice)).statusCode).toBe(204);
    expect((await call(h, 'POST', url(a.id), h.alice)).statusCode).toBe(204);
    expect((await call(h, 'POST', url(sticky.id), h.alice)).statusCode).toBe(409);
    expect((await call(h, 'POST', url(9999), h.alice)).statusCode).toBe(404);
    expect((await call(h, 'POST', '/api/banners/uptime-kuma:incident/dismiss', h.alice)).statusCode).toBe(404);

    expect((await banners(h, h.alice)).map((b) => b.title)).toEqual(['Sticky']);
    expect((await banners(h, h.bob)).map((b) => b.title).sort()).toEqual(['Planned work', 'Sticky']);
  });

  it('serves a fake third banner source end to end', async () => {
    const fake: BannerSource = {
      id: 'fakeflix',
      isConfigured: () => true,
      list: async (user) => [
        {
          id: `fakeflix:${user.username}`,
          sourceId: 'fakeflix',
          severity: 'critical',
          title: `Hello ${user.username}`,
          body: '',
          startsAt: null,
          endsAt: null,
          dismissible: false,
          persistentDismiss: false,
        },
      ],
    };
    const h = await setup({ extraBannerSources: [fake] });
    await call(h, 'POST', '/api/admin/announcements', h.admin, { ...valid, severity: 'info' });
    const list = await banners(h, h.alice);
    expect(list.map((b) => b.sourceId)).toEqual(['fakeflix', 'announcement']);
    expect(list[0]?.title).toBe('Hello alice');
  });
});

describe('banner registry', () => {
  it('rejects duplicate ids and skips a failing source with a warning', async () => {
    const warn = vi.fn();
    const registry = createBannerRegistry({ warn });
    const broken: BannerSource = {
      id: 'broken',
      isConfigured: () => true,
      list: async () => {
        throw new Error('boom');
      },
    };
    registry.register(broken);
    expect(() => registry.register(broken)).toThrow(/already registered/);
    registry.register({ id: 'off', isConfigured: () => false, list: async () => { throw new Error('never'); } });
    const user = { id: 1 } as Parameters<BannerSource['list']>[0];
    expect(await registry.listActive(user)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'broken', err: 'boom' }), expect.any(String));
  });
});

describe('Uptime Kuma banner source', () => {
  const page = {
    incident: { id: 1, title: 'Plex down', content: 'Investigating', style: 'danger', createdDate: '2026-12-23 10:00:00' },
    maintenanceList: [
      {
        id: 7,
        title: 'Disk swap',
        description: 'Short outage',
        active: true,
        timeslotList: [{ startDate: '2020-12-23 11:00:00', endDate: '2999-12-23 12:00:00' }],
      },
      { id: 8, title: 'Paused', description: '', active: false, timeslotList: [] },
    ],
  };

  it('parses an incident and active maintenance', () => {
    const list = parseStatusPageBanners(page);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      id: 'uptime-kuma:incident',
      severity: 'critical',
      title: 'Plex down',
      persistentDismiss: false,
    });
    expect(list[1]).toMatchObject({
      id: 'uptime-kuma:maintenance:7',
      severity: 'info',
      startsAt: '2020-12-23T11:00:00.000Z',
      endsAt: '2999-12-23T12:00:00.000Z',
    });
    expect(parseStatusPageBanners({ incident: { title: 'x', style: 'warning' } })[0]?.severity).toBe('warning');
    expect(parseStatusPageBanners({ incident: null, maintenanceList: [] })).toEqual([]);
  });

  it('fetches, caches for 60 s, and refetches after', async () => {
    const fetchImpl = vi.fn(async (_url: string) => new Response(JSON.stringify(page), { status: 200 }));
    let clock = 1_000;
    const source = createUptimeKumaBannerSource({
      getUrl: () => 'http://kuma.local:3001',
      getSlug: () => 'main',
      timeoutMs: 1000,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => clock,
    });
    const user = { id: 1 } as Parameters<BannerSource['list']>[0];
    expect(source.isConfigured()).toBe(true);
    expect(await source.list(user)).toHaveLength(2);
    await source.list(user);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://kuma.local:3001/api/status-page/main');
    clock += 61_000;
    await source.list(user);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('returns nothing and logs a warning when unreachable, on HTTP errors, and for blocked URLs', async () => {
    const warn = vi.fn();
    const user = { id: 1 } as Parameters<BannerSource['list']>[0];
    const make = (url: string, fetchImpl: typeof fetch) =>
      createUptimeKumaBannerSource({
        getUrl: () => url,
        getSlug: () => 'main',
        timeoutMs: 1000,
        fetchImpl,
        logger: { warn },
      });

    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await make('http://kuma.local', down as unknown as typeof fetch).list(user)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);

    const http500 = vi.fn(async () => new Response('no', { status: 500 }));
    expect(await make('http://kuma.local', http500 as unknown as typeof fetch).list(user)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);

    const never = vi.fn();
    expect(await make('http://169.254.169.254', never as unknown as typeof fetch).list(user)).toEqual([]);
    expect(never).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('is not configured without a URL or slug and appears in /api/banners when configured', async () => {
    const off = createUptimeKumaBannerSource({ getUrl: () => '', getSlug: () => 'x', timeoutMs: 1 });
    expect(off.isConfigured()).toBe(false);

    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(page), { status: 200 }));
    const h = await setup(
      { bannerFetch: fetchImpl as unknown as typeof fetch },
      { UPTIME_KUMA_URL: 'http://kuma.local:3001', UPTIME_KUMA_SLUG: 'main' },
    );
    const list = await banners(h, h.alice);
    expect(list.map((b) => b.id)).toEqual(['uptime-kuma:incident', 'uptime-kuma:maintenance:7']);
  });
});
