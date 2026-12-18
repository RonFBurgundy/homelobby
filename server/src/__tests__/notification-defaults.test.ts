import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminNotificationDefaultsSchema,
  LocalNotificationInboxResponseSchema,
  LocalNotificationSourcesResponseSchema,
  type AuthUser,
  type CreateBookRequest,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createBookRequest } from '../db/bookRequests.js';
import { openDatabase, updateUserPreferences, upsertUser } from '../db/index.js';
import type { BookLibraryProvider } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createNotificationDefaults,
  createNotificationSourceRegistry,
  NOTIFICATION_EMAIL_DEFAULTS_KEY,
  UnknownNotificationSourceError,
} from '../services/notifications/index.js';
import type { SmtpMailer } from '../services/smtpClient.js';

interface Who {
  readonly user: AuthUser;
  readonly cookie: string;
  readonly csrf: string;
}

let apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
});

function identity(db: Database.Database, secret: string, plexId: string, role: 'admin' | 'user'): Who {
  const user = upsertUser(db, {
    plexUserId: plexId,
    username: `user-${plexId}`,
    email: `${plexId}@example.com`,
    thumb: null,
    role,
  });
  const session = createSession(db, { userId: user.id, ttlDays: 7 }, secret);
  return { user, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
}

function mailer(): SmtpMailer & { sendText: ReturnType<typeof vi.fn> } {
  return {
    isConfigured: true,
    sendText: vi.fn(async () => undefined),
    sendBookAttachment: vi.fn(async () => undefined),
  };
}

interface Harness {
  readonly app: FastifyInstance;
  readonly db: Database.Database;
  readonly alice: Who;
  readonly admin: Who;
  readonly mail: ReturnType<typeof mailer>;
  readonly library: { titles: string[] };
}

async function setup(existingDb?: Database.Database, configured = true): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
  const db = existingDb ?? openDatabase(':memory:');
  const alice = identity(db, config.sessionSecret, 'alice', 'user');
  const admin = identity(db, config.sessionSecret, 'root', 'admin');
  const mail = mailer();
  (mail as { isConfigured: boolean }).isConfigured = configured;
  const library = { titles: [] as string[] };
  const calibreWeb = {
    isConfigured: true,
    listBooks: vi.fn(async () => ({
      configured: true,
      feed: 'all' as const,
      query: '',
      hasMore: false,
      nextOffset: null,
      books: library.titles.map((title, i) => ({
        id: i + 1,
        title,
        authors: ['Ann Author'],
        summary: '',
        published: '',
        categories: [],
        hasCover: false,
        formats: [{ format: 'epub' as const, label: 'EPUB', mimeType: 'application/epub+zip' }],
      })),
    })),
  } as unknown as BookLibraryProvider;
  const app = await buildApp({ config, db, logger: false, smtpMailer: mail, calibreWeb });
  apps.push(app);
  return { app, db, alice, admin, mail, library };
}

function put(h: Harness, who: Who | undefined, source: string, payload: unknown, csrf = true) {
  return h.app.inject({
    method: 'PUT',
    url: `/api/admin/notifications/defaults/${source}`,
    headers: {
      ...(who ? { cookie: who.cookie } : {}),
      ...(who && csrf ? { [CSRF_HEADER_NAME]: who.csrf } : {}),
    },
    payload: payload as object,
  });
}

async function adminView(h: Harness) {
  const res = await h.app.inject({
    method: 'GET',
    url: '/api/admin/notifications/defaults',
    headers: { cookie: h.admin.cookie },
  });
  expect(res.statusCode).toBe(200);
  return AdminNotificationDefaultsSchema.parse(res.json());
}

const entry = async (h: Harness, source: string) =>
  (await adminView(h)).sources.find((s) => s.source === source);

const storedRow = (db: Database.Database) =>
  db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(NOTIFICATION_EMAIL_DEFAULTS_KEY) as
    | { value_json: string }
    | undefined;

async function accountEntry(h: Harness, source: string) {
  const res = await h.app.inject({
    method: 'GET',
    url: '/api/account/notifications/sources',
    headers: { cookie: h.alice.cookie },
  });
  expect(res.statusCode).toBe(200);
  return LocalNotificationSourcesResponseSchema.parse(res.json()).sources.find((s) => s.source === source);
}

async function inboxCount(h: Harness): Promise<number> {
  const res = await h.app.inject({
    method: 'GET',
    url: '/api/account/notifications/inbox',
    headers: { cookie: h.alice.cookie },
  });
  expect(res.statusCode).toBe(200);
  return LocalNotificationInboxResponseSchema.parse(res.json()).items.length;
}

/** Files a book request, makes it show up in the library and sweeps until it is reconciled. */
async function bookBecomesAvailable(h: Harness, title: string): Promise<void> {
  const input: CreateBookRequest = {
    kind: 'ebook',
    title,
    authors: ['Ann Author'],
    provider: null,
    coverUrl: null,
    externalId: null,
    publishYear: null,
    isbn: null,
    seriesName: null,
    seriesPosition: null,
    sourceUrl: null,
    note: '',
  };
  createBookRequest(h.db, h.alice.user, input);
  h.library.titles = [...h.library.titles, title];
  for (let i = 0; i < 3; i += 1) {
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/requests/books',
      headers: { cookie: h.alice.cookie },
    });
    expect(res.statusCode).toBe(200);
  }
}

describe('notification defaults', () => {
  it('lists every source with its built-in default and whether email can be sent', async () => {
    const h = await setup();
    const view = await adminView(h);
    expect(view.emailConfigured).toBe(true);
    expect(view.sources.map((s) => s.source)).toContain('books');
    expect(await entry(h, 'books')).toEqual({
      source: 'books',
      label: 'Books & Audiobooks',
      email: false,
      fallback: false,
      overridden: false,
    });
    const off = await setup(undefined, false);
    expect((await adminView(off)).emailConfigured).toBe(false);
  });

  it('changes whether the next email is sent for a user with no choice, and still writes the inbox item', async () => {
    const h = await setup();
    await bookBecomesAvailable(h, 'Quiet Book');
    expect(h.mail.sendText).not.toHaveBeenCalled();
    expect(await inboxCount(h)).toBe(1);

    const on = await put(h, h.admin, 'books', { email: true });
    expect(on.statusCode).toBe(200);
    expect(AdminNotificationDefaultsSchema.parse(on.json()).sources.find((s) => s.source === 'books')).toMatchObject({
      email: true,
      fallback: false,
      overridden: true,
    });
    await bookBecomesAvailable(h, 'Loud Book');
    expect(h.mail.sendText).toHaveBeenCalledTimes(1);
    expect(h.mail.sendText.mock.calls[0]?.[0]).toMatchObject({ to: 'alice@example.com' });
    expect(await inboxCount(h)).toBe(2);

    expect((await put(h, h.admin, 'books', { email: false })).statusCode).toBe(200);
    expect(await entry(h, 'books')).toMatchObject({ email: false, overridden: true });
    expect(JSON.parse(storedRow(h.db)?.value_json ?? '{}')).toEqual({ books: false });
    await bookBecomesAvailable(h, 'Silent Book');
    expect(h.mail.sendText).toHaveBeenCalledTimes(1);
    expect(await inboxCount(h)).toBe(3);

    expect((await put(h, h.admin, 'books', { email: true })).statusCode).toBe(200);
    await bookBecomesAvailable(h, 'Loud Again');
    expect(h.mail.sendText).toHaveBeenCalledTimes(2);
    expect(await inboxCount(h)).toBe(4);
  });

  it('a user\'s own choice beats the admin default either way', async () => {
    const h = await setup();
    expect((await put(h, h.admin, 'books', { email: true })).statusCode).toBe(200);
    updateUserPreferences(h.db, h.alice.user.id, { notificationEmail: { books: false } });
    await bookBecomesAvailable(h, 'Declined');
    expect(h.mail.sendText).not.toHaveBeenCalled();
    expect(await accountEntry(h, 'books')).toMatchObject({ emailDefault: true, emailEnabled: false });

    expect((await put(h, h.admin, 'books', { email: false })).statusCode).toBe(200);
    updateUserPreferences(h.db, h.alice.user.id, { notificationEmail: { books: true } });
    await bookBecomesAvailable(h, 'Wanted');
    expect(h.mail.sendText).toHaveBeenCalledTimes(1);
    expect(await accountEntry(h, 'books')).toMatchObject({ emailDefault: false, emailEnabled: true });
  });

  it('the Account sources route reports the value delivery will use', async () => {
    const h = await setup();
    expect(await accountEntry(h, 'books')).toMatchObject({ emailDefault: false, emailEnabled: false });
    await put(h, h.admin, 'books', { email: true });
    expect(await accountEntry(h, 'books')).toMatchObject({ emailDefault: true, emailEnabled: true });
  });

  it('null restores the built-in default and removes the stored entry', async () => {
    const h = await setup();
    await put(h, h.admin, 'books', { email: true });
    expect(storedRow(h.db)).toBeDefined();
    const res = await put(h, h.admin, 'books', { email: null });
    expect(res.statusCode).toBe(200);
    expect(await entry(h, 'books')).toMatchObject({ email: false, overridden: false });
    expect(storedRow(h.db)).toBeUndefined();
    await bookBecomesAvailable(h, 'Back To Quiet');
    expect(h.mail.sendText).not.toHaveBeenCalled();
  });

  it('survives an app rebuild on the same database', async () => {
    const db = openDatabase(':memory:');
    const first = await setup(db);
    await put(first, first.admin, 'books', { email: true });
    await first.app.close();
    apps = apps.filter((a) => a !== first.app);
    const second = await setup(db);
    expect(await entry(second, 'books')).toMatchObject({ email: true, overridden: true });
  });

  it('a corrupt stored row logs one warning and means no overrides', async () => {
    const db = openDatabase(':memory:');
    db.prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      NOTIFICATION_EMAIL_DEFAULTS_KEY,
      '{"books":"yes"}',
      new Date().toISOString(),
    );
    const sources = createNotificationSourceRegistry();
    sources.register({ source: 'demo', label: 'Demo', emailByDefault: true });
    const warn = vi.fn();
    const defaults = createNotificationDefaults({ db, sources, logger: { warn } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(defaults.adminList()).toEqual([
      { source: 'demo', label: 'Demo', email: true, fallback: true, overridden: false },
    ]);
  });

  it('keeps stored entries for sources that are no longer registered, without listing or applying them', () => {
    const db = openDatabase(':memory:');
    db.prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      NOTIFICATION_EMAIL_DEFAULTS_KEY,
      '{"gone":true,"demo":false}',
      new Date().toISOString(),
    );
    const sources = createNotificationSourceRegistry();
    sources.register({ source: 'demo', label: 'Demo', emailByDefault: true });
    const defaults = createNotificationDefaults({ db, sources });
    expect(defaults.adminList().map((s) => [s.source, s.email, s.overridden])).toEqual([['demo', false, true]]);
    defaults.setEmailDefault('demo', null);
    expect(JSON.parse(storedRow(db)?.value_json ?? '{}')).toEqual({ gone: true });
  });

  it('refuses without a session, as a non-admin, without CSRF, with a bad body or an unknown source, storing nothing', async () => {
    const h = await setup();
    const get = await h.app.inject({ method: 'GET', url: '/api/admin/notifications/defaults' });
    expect(get.statusCode).toBe(401);
    const getUser = await h.app.inject({
      method: 'GET',
      url: '/api/admin/notifications/defaults',
      headers: { cookie: h.alice.cookie },
    });
    expect(getUser.statusCode).toBe(403);
    expect((await put(h, undefined, 'books', { email: true })).statusCode).toBe(401);
    expect((await put(h, h.alice, 'books', { email: true })).statusCode).toBe(403);
    expect((await put(h, h.admin, 'books', { email: true }, false)).statusCode).toBe(403);
    for (const body of [{}, { email: 'yes' }, { email: true, extra: 1 }, { email: undefined }]) {
      expect((await put(h, h.admin, 'books', body)).statusCode).toBe(400);
    }
    expect((await put(h, h.admin, 'nope', { email: true })).statusCode).toBe(404);
    expect(storedRow(h.db)).toBeUndefined();
  });

  it('treats __proto__ and constructor as unknown source names', async () => {
    const h = await setup();
    expect((await put(h, h.admin, '__proto__', { email: true })).statusCode).toBe(404);
    expect((await put(h, h.admin, 'constructor', { email: true })).statusCode).toBe(404);
    expect(storedRow(h.db)).toBeUndefined();
    const sources = createNotificationSourceRegistry();
    const defaults = createNotificationDefaults({ db: openDatabase(':memory:'), sources });
    expect(() => defaults.setEmailDefault('__proto__', true)).toThrow(UnknownNotificationSourceError);
  });
});
