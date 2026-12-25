import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { getUserPreferences, openDatabase, updateUserPreferences, upsertUser } from '../db/index.js';
import { createAppriseSetup, appriseDescriptor } from '../integrations/apprise.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import { createIntegrationEnv } from '../integrations/env.js';
import { createIntegrationRegistry } from '../integrations/registry.js';
import type { IntegrationDescriptor } from '../integrations/types.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  AppriseError,
  allowedAppriseTags,
  createAppriseChannel,
  createAppriseClient,
  createNotificationService,
  createNotificationSourceRegistry,
  parseAppriseTags,
  type NotificationChannel,
  type NotificationLogger,
  type NotificationService,
} from '../services/notifications/index.js';

const KEY = 'hl-secret-key';
const BASE = 'http://apprise.lan:8000';

type FetchMock = Mock<typeof fetch>;

function okFetch(status = 200): FetchMock {
  return vi.fn<typeof fetch>(async () => new Response('{}', { status }));
}

function bodyOf(fetchMock: FetchMock, call = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[call]?.[1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

describe('Apprise client', () => {
  it('posts to the keyed endpoint with title, body, type and a comma-joined tag list', async () => {
    const fetchImpl = okFetch();
    const client = createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl });
    await client.notify({ title: 'Hi', body: 'There', tags: ['discord', 'family'] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/notify/${KEY}`);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    expect(bodyOf(fetchImpl)).toEqual({
      title: 'Hi',
      body: 'There',
      type: 'info',
      format: 'text',
      tag: 'discord,family',
    });
  });

  it('never sends urls or attachment fields', async () => {
    const fetchImpl = okFetch();
    const client = createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl });
    await client.notify({ title: 't', body: 'b', tags: ['a'] });
    const raw = String(fetchImpl.mock.calls[0]?.[1]?.body);
    const body = bodyOf(fetchImpl);
    for (const forbidden of ['urls', 'url', 'attach', 'attachment', 'config']) {
      expect(body).not.toHaveProperty(forbidden);
    }
    expect(raw).not.toMatch(/"(urls|attach|attachment)"/);
  });

  it('sends HTTP Basic auth only when a username is set', async () => {
    const withAuth = okFetch();
    await createAppriseClient({
      baseUrl: BASE,
      configKey: KEY,
      username: 'hl',
      password: 'pw',
      fetchImpl: withAuth,
    }).notify({ title: 't', body: 'b', tags: ['a'] });
    const headers = withAuth.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from('hl:pw').toString('base64')}`);

    const without = okFetch();
    await createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl: without }).notify({
      title: 't',
      body: 'b',
      tags: ['a'],
    });
    expect(without.mock.calls[0]?.[1]?.headers as Record<string, string>).not.toHaveProperty('Authorization');
  });

  it('drops a tag that is not a plain tag and refuses to send with none left', async () => {
    const fetchImpl = okFetch();
    const client = createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl });
    await client.notify({ title: 't', body: 'b', tags: ['ok', 'a b', 'x,all', 'all urls'] });
    expect(bodyOf(fetchImpl).tag).toBe('ok');
    await expect(client.notify({ title: 't', body: 'b', tags: ['a b'] })).rejects.toBeInstanceOf(AppriseError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports failures without the key, the URL or credentials', async () => {
    const rejecting = vi.fn<typeof fetch>(async () => {
      throw new TypeError(`connect ECONNREFUSED ${BASE}/notify/${KEY}`);
    });
    const client = createAppriseClient({
      baseUrl: BASE,
      configKey: KEY,
      username: 'hl',
      password: 'pw-secret',
      fetchImpl: rejecting,
    });
    const error = await client.notify({ title: 't', body: 'b', tags: ['a'] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppriseError);
    const text = String((error as Error).message);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain('apprise.lan');
    expect(text).not.toContain('pw-secret');

    const status = createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl: okFetch(424) });
    await expect(status.notify({ title: 't', body: 'b', tags: ['a'] })).rejects.toMatchObject({
      httpStatus: 424,
    });
  });

  it('treats a redirect as a failure instead of following it', async () => {
    const client = createAppriseClient({
      baseUrl: BASE,
      configKey: KEY,
      fetchImpl: vi.fn<typeof fetch>(async () => new Response(null, { status: 302 })),
    });
    await expect(client.notify({ title: 't', body: 'b', tags: ['a'] })).rejects.toMatchObject({
      httpStatus: 302,
    });
  });

  it('is unconfigured without a URL or with an unusable key, and health uses /status', async () => {
    expect(createAppriseClient({ baseUrl: '', configKey: KEY }).isConfigured).toBe(false);
    expect(createAppriseClient({ baseUrl: BASE, configKey: 'a/b' }).isConfigured).toBe(false);
    expect(createAppriseClient({ baseUrl: BASE, configKey: '' }).isConfigured).toBe(false);

    const fetchImpl = okFetch();
    const client = createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl });
    expect(await client.health()).toBe(true);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`${BASE}/status`);
    const down = createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl: okFetch(503) });
    expect(await down.health()).toBe(false);
  });
});

describe('Apprise configuration', () => {
  const envOf = (vars: Record<string, string>) =>
    createIntegrationEnv(appriseDescriptor, loadConfig({ NODE_ENV: 'test', ...vars }));

  it('parses tags, dropping blanks, duplicates and anything with separators', () => {
    const onInvalid = vi.fn();
    expect(parseAppriseTags(' discord, ,telegram,discord,bad tag,x/y ', onInvalid)).toEqual([
      'discord',
      'telegram',
    ]);
    expect(onInvalid).toHaveBeenCalledWith(2);
  });

  it('keeps admin tags out of the user list', () => {
    const setup = createAppriseSetup(
      envOf({ APPRISE_URL: BASE, APPRISE_CONFIG_KEY: KEY, APPRISE_TAGS: 'family,ops', APPRISE_ADMIN_TAGS: 'ops' }),
    );
    expect(setup.policy).toEqual({ userTags: ['family'], adminTags: ['ops'] });
    expect(allowedAppriseTags(setup.policy, 'user')).toEqual(['family']);
    expect(allowedAppriseTags(setup.policy, 'admin')).toEqual(['family', 'ops']);
  });

  it('refuses a metadata-service URL: unconfigured, nothing is sent, and the warning has no value', async () => {
    const warn = vi.fn();
    const fetchImpl = okFetch();
    const setup = createAppriseSetup(
      envOf({ APPRISE_URL: 'http://169.254.169.254', APPRISE_CONFIG_KEY: KEY, APPRISE_TAGS: 'a' }),
      { logger: { warn }, fetchImpl },
    );
    expect(setup.client.isConfigured).toBe(false);
    await expect(setup.client.notify({ title: 't', body: 'b', tags: ['a'] })).rejects.toBeInstanceOf(AppriseError);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('169.254');
  });

  it('is unconfigured when nothing is set', () => {
    expect(createAppriseSetup(envOf({})).client.isConfigured).toBe(false);
  });

  it('never logs the config key or credentials when the key is invalid', () => {
    const warn = vi.fn();
    createAppriseSetup(
      envOf({ APPRISE_URL: BASE, APPRISE_CONFIG_KEY: 'bad key!', APPRISE_USERNAME: 'u', APPRISE_PASSWORD: 'p-secret' }),
      { logger: { warn } },
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('bad key');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('p-secret');
  });
});

describe('Apprise channel delivery', () => {
  const logger: NotificationLogger & { warn: Mock } = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const policy = { userTags: ['family', 'discord'], adminTags: ['ops'] };
  let db: Database.Database;

  afterEach(() => {
    db?.close();
    vi.clearAllMocks();
  });

  function newUser(n: number, role: 'admin' | 'user' = 'user'): AuthUser {
    return upsertUser(db, {
      plexUserId: `9${n}00`,
      username: `apprise${n}`,
      email: `a${n}@example.com`,
      thumb: null,
      role,
    });
  }

  function wire(extra: NotificationChannel[] = []) {
    db = openDatabase(':memory:');
    const fetchImpl = okFetch();
    const client = createAppriseClient({ baseUrl: BASE, configKey: KEY, fetchImpl });
    const sources = createNotificationSourceRegistry();
    sources.register({ source: 'demo', label: 'Demo', emailByDefault: false });
    const roleOf = (id: number) =>
      db.prepare<[number], { role: 'admin' | 'user' }>('SELECT role FROM users WHERE id = ?').get(id)?.role ?? null;
    const service = createNotificationService({
      db,
      sources,
      channels: [
        createAppriseChannel({ client, policy, roleOf, appOrigin: 'https://home.example.com' }),
        ...extra,
      ],
      prefs: (userId) => getUserPreferences(db, userId),
      logger,
    });
    return { service, fetchImpl };
  }
  const msg = { source: 'demo', kind: 'k', title: 'Ready', body: 'Your book is ready', link: '#/books' };

  it('delivers once to the opted-in user with their tags, and not to anyone else', async () => {
    const { service, fetchImpl } = wire();
    const alice = newUser(1);
    const bob = newUser(2);
    updateUserPreferences(db, alice.id, { notificationApprise: { demo: true }, appriseTags: ['family'] });
    // bob chose tags but never switched the source on; no preference at all for a third user.
    updateUserPreferences(db, bob.id, { appriseTags: ['discord'] });

    await service.notify(alice.id, { ...msg, dedupeKey: 'a' });
    await service.notify(bob.id, { ...msg, dedupeKey: 'b' });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const sent = bodyOf(fetchImpl);
    expect(sent.tag).toBe('family');
    expect(sent.title).toBe('Ready');
    expect(sent.body).toBe('Your book is ready\n\nhttps://home.example.com/#/books');
  });

  it('does not deliver when the source is on but no tag is chosen', async () => {
    const { service, fetchImpl } = wire();
    const alice = newUser(1);
    updateUserPreferences(db, alice.id, { notificationApprise: { demo: true } });
    await service.notify(alice.id, msg);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('only sends admin-only tags for administrators, and stops after a demotion', async () => {
    const { service, fetchImpl } = wire();
    const admin = newUser(1, 'admin');
    const member = newUser(2);
    for (const u of [admin, member]) {
      updateUserPreferences(db, u.id, { notificationApprise: { demo: true }, appriseTags: ['ops', 'family'] });
    }
    await service.notify(admin.id, { ...msg, dedupeKey: 'a' });
    await service.notify(member.id, { ...msg, dedupeKey: 'b' });
    expect(bodyOf(fetchImpl, 0).tag).toBe('ops,family');
    expect(bodyOf(fetchImpl, 1).tag).toBe('family');

    db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(admin.id);
    await service.notify(admin.id, { ...msg, dedupeKey: 'c' });
    expect(bodyOf(fetchImpl, 2).tag).toBe('family');
  });

  it('drops a saved tag the admin has since removed from the allowlist', async () => {
    const { service, fetchImpl } = wire();
    const alice = newUser(1);
    updateUserPreferences(db, alice.id, { notificationApprise: { demo: true }, appriseTags: ['removed'] });
    await service.notify(alice.id, msg);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a failing Apprise server is logged without the key and does not stop a second channel', async () => {
    const fake: NotificationChannel = {
      id: 'fake',
      isAvailable: () => true,
      isEnabled: () => true,
      deliver: vi.fn(async () => undefined),
    };
    const { service, fetchImpl } = wire([fake]);
    fetchImpl.mockImplementation(async () => new Response('{}', { status: 424 }));
    const alice = newUser(1);
    updateUserPreferences(db, alice.id, { notificationApprise: { demo: true }, appriseTags: ['family'] });
    await expect(service.notify(alice.id, msg)).resolves.toBe(true);
    expect(fake.deliver).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(KEY);
    expect(service.channels.map((c) => c.id)).toEqual(['apprise', 'fake']);
  });
});

describe('Apprise account routes', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(env: Record<string, string>, fetchImpl: FetchMock = okFetch()) {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      APP_ORIGIN: 'https://home.example.com',
      ...env,
    });
    const database = openDatabase(':memory:');
    db = database;
    const mk = (n: number, role: 'admin' | 'user') => {
      const u = upsertUser(database, {
        plexUserId: `8${n}00`,
        username: `route${n}`,
        email: `r${n}@example.com`,
        thumb: null,
        role,
      });
      const s = createSession(database, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      return { id: u.id, cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
    };
    const admin = mk(1, 'admin');
    const user = mk(2, 'user');
    app = await buildApp({ config, db: database, logger: false, appriseFetch: fetchImpl });
    return { app, admin, user, db: database };
  }

  type Sess = { cookie: string; csrf: string };
  const headers = (u: Sess) => ({ cookie: u.cookie, [CSRF_HEADER_NAME]: u.csrf });
  const URL_PATH = '/api/account/notifications/apprise';
  const CONFIGURED = {
    APPRISE_URL: BASE,
    APPRISE_CONFIG_KEY: KEY,
    APPRISE_TAGS: 'family,discord',
    APPRISE_ADMIN_TAGS: 'ops',
  };

  it('shows a user only the public tags and an admin the admin-only ones too', async () => {
    const s = await setup(CONFIGURED);
    const asUser = await s.app.inject({ method: 'GET', url: URL_PATH, headers: { cookie: s.user.cookie } });
    expect(asUser.json()).toEqual({
      available: true,
      tags: [
        { tag: 'family', adminOnly: false },
        { tag: 'discord', adminOnly: false },
      ],
      selected: [],
    });
    const asAdmin = await s.app.inject({ method: 'GET', url: URL_PATH, headers: { cookie: s.admin.cookie } });
    expect(asAdmin.json<{ tags: { tag: string; adminOnly: boolean }[] }>().tags).toContainEqual({
      tag: 'ops',
      adminOnly: true,
    });
    expect(JSON.stringify(asUser.json())).not.toContain(KEY);
    expect(JSON.stringify(asUser.json())).not.toContain('apprise.lan');
  });

  it('saves allowed tags and rejects tags outside the allowlist, admin-only tags for users and bad shapes', async () => {
    const s = await setup(CONFIGURED);
    const put = (u: Sess, payload: unknown) =>
      s.app.inject({ method: 'PUT', url: URL_PATH, headers: headers(u), payload: payload as object });

    const ok = await put(s.user, { tags: ['family'] });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<{ selected: string[] }>().selected).toEqual(['family']);
    expect(getUserPreferences(s.db, s.user.id as number).appriseTags).toEqual(['family']);

    for (const tags of [['nope'], ['ops'], ['family', 'all'], ['a b'], ['https://evil.example/hook']]) {
      const res = await put(s.user, { tags });
      expect(res.statusCode).toBe(400);
    }
    expect(getUserPreferences(s.db, s.user.id as number).appriseTags).toEqual(['family']);

    expect((await put(s.admin, { tags: ['ops', 'discord'] })).statusCode).toBe(200);
    const noCsrf = await s.app.inject({
      method: 'PUT',
      url: URL_PATH,
      headers: { cookie: s.user.cookie },
      payload: { tags: [] },
    });
    expect(noCsrf.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('cannot write tags through the general preferences route', async () => {
    const s = await setup(CONFIGURED);
    const res = await s.app.inject({
      method: 'PUT',
      url: '/api/account/preferences',
      headers: headers(s.user),
      payload: { appriseTags: ['ops'] },
    });
    expect(res.statusCode).toBe(400);
    expect(getUserPreferences(s.db, s.user.id as number).appriseTags).toEqual([]);
  });

  it('lists the Apprise channel as a column when configured, and omits it when not', async () => {
    const on = await setup(CONFIGURED);
    const list = await on.app.inject({
      method: 'GET',
      url: '/api/account/notifications/sources',
      headers: { cookie: on.user.cookie },
    });
    const channels = list.json<{ channels: { id: string; prefKey: string; available: boolean }[] }>().channels;
    expect(channels).toContainEqual({ id: 'apprise', label: 'Apprise', available: true, prefKey: 'notificationApprise' });
    const patch = await on.app.inject({
      method: 'PUT',
      url: '/api/account/preferences',
      headers: headers(on.user),
      payload: { notificationApprise: { books: true } },
    });
    expect(patch.statusCode).toBe(200);
    await app?.close();
    app = undefined;
    db?.close();

    const off = await setup({});
    const offList = await off.app.inject({
      method: 'GET',
      url: '/api/account/notifications/sources',
      headers: { cookie: off.user.cookie },
    });
    expect(offList.json<{ channels: { id: string }[] }>().channels.map((c) => c.id)).not.toContain('apprise');
    const settings = await off.app.inject({ method: 'GET', url: URL_PATH, headers: { cookie: off.user.cookie } });
    expect(settings.json()).toEqual({ available: false, tags: [], selected: [] });
    const put = await off.app.inject({
      method: 'PUT',
      url: URL_PATH,
      headers: headers(off.user),
      payload: { tags: ['family'] },
    });
    expect(put.statusCode).toBe(404);
  });

  it('keeps the channel off when no tag is exposed or the URL is blocked', async () => {
    const noTags = await setup({ APPRISE_URL: BASE, APPRISE_CONFIG_KEY: KEY });
    const a = await noTags.app.inject({ method: 'GET', url: URL_PATH, headers: { cookie: noTags.user.cookie } });
    expect(a.json<{ available: boolean }>().available).toBe(false);
    await app?.close();
    app = undefined;
    db?.close();

    const fetchImpl = okFetch();
    const blocked = await setup({ ...CONFIGURED, APPRISE_URL: 'http://169.254.169.254' }, fetchImpl);
    const b = await blocked.app.inject({ method: 'GET', url: URL_PATH, headers: { cookie: blocked.user.cookie } });
    expect(b.json<{ available: boolean }>().available).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Integration-contributed notification channels', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  it('delivers through a fake descriptor channel after email and webhook, and omits Apprise when unconfigured', async () => {
    const delivered: string[] = [];
    let capturedService: NotificationService | undefined;

    const fakePushDescriptor: IntegrationDescriptor = {
      slug: 'fake-push',
      name: 'Fake Push',
      description: 'Test push notification channel',
      categories: ['utilities'],
      icon: 'radio',
      envKeys: [],
      capabilities: [],
      register: {
        notificationChannels: (registry, { core }) => {
          capturedService = core.notifications;
          registry.register({
            id: 'fake-push',
            isAvailable: () => true,
            isEnabled: () => true,
            async deliver() {
              delivered.push('fake-push');
            },
          });
        },
      },
      create: () => ({}),
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      APP_ORIGIN: 'https://home.example.com',
    });
    const database = openDatabase(':memory:');
    db = database;
    const user = upsertUser(database, {
      plexUserId: '7777',
      username: 'pushuser',
      email: 'push@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    updateUserPreferences(database, user.id, { notificationEmail: { books: true } });

    const integrations = createIntegrationRegistry([
      ...createDefaultIntegrationRegistry().list(),
      fakePushDescriptor,
    ]);

    app = await buildApp({
      config,
      db: database,
      logger: false,
      integrations,
      smtpMailer: {
        isConfigured: true,
        async sendText() {
          delivered.push('email');
        },
        async sendBookAttachment() {
          // unused in this test
        },
      },
    });

    expect(capturedService).toBeDefined();
    expect(capturedService?.channels.map((c) => c.id)).toEqual(['email', 'webhook', 'fake-push']);

    const sent = await capturedService!.notify(user.id, {
      source: 'books',
      kind: 'available',
      title: 'Book available',
      body: 'Your requested book is ready.',
    });
    expect(sent).toBe(true);
    expect(delivered).toEqual(['email', 'fake-push']);

    const appriseRes = await app.inject({
      method: 'GET',
      url: '/api/account/notifications/apprise',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(appriseRes.statusCode).toBe(200);
    expect(appriseRes.json()).toEqual({ available: false, tags: [], selected: [] });
  });
});
