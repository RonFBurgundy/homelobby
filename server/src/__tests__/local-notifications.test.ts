import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import net from 'node:net';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { AuthUser, CreateBookRequest } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { getUserPreferences, openDatabase, updateUserPreferences, upsertUser } from '../db/index.js';
import {
  createBookRequest as insertBookRequest,
  getBookRequestById,
  listOpenBookRequests,
} from '../db/bookRequests.js';
import type { BookLibraryProvider } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { createTestBookReconciler as createBookReconciler } from './helpers/capabilityShared.js';
import {
  bookNotificationSource,
  countUnreadNotifications,
  createEmailChannel,
  createNotificationService,
  createNotificationSourceRegistry,
  createWatcherRegistry,
  createWatcherScheduler,
  insertNotification,
  listNotifications,
  notifyBookAvailable,
  pruneNotifications,
  type AvailabilityWatcher,
  type NotificationChannel,
  type NotificationLogger,
} from '../services/notifications/index.js';
import { buildMimeTextMessage, createSmtpMailer, type SmtpMailer } from '../services/smtpClient.js';
import { createDefaultNotificationSourceRegistry, createDefaultWatcherRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

const silentLogger: NotificationLogger & { warn: Mock<(obj: object, msg: string) => void> } = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

function mailer(configured = true): SmtpMailer & { sendText: ReturnType<typeof vi.fn> } {
  return {
    isConfigured: configured,
    sendText: vi.fn(async () => undefined),
    sendBookAttachment: vi.fn(async () => undefined),
  };
}

function newUser(db: Database.Database, n: number, email: string | null = `u${n}@example.com`): AuthUser {
  return upsertUser(db, {
    plexUserId: `9${n}00`,
    username: `user${n}`,
    email,
    thumb: null,
    role: 'user',
  });
}

function bookReq(
  db: Database.Database,
  user: AuthUser,
  title: string,
  kind: 'ebook' | 'audiobook' = 'ebook',
) {
  const input: CreateBookRequest = {
    kind,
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
  return insertBookRequest(db, user, input);
}

function libraryWith(titles: string[], opts?: { fail?: boolean }): BookLibraryProvider {
  return {
    isConfigured: true,
    listBooks: vi.fn(async () => {
      if (opts?.fail) throw new Error('calibre down');
      return {
        configured: true,
        feed: 'all' as const,
        query: '',
        hasMore: false,
        nextOffset: null,
        books: titles.map((title, i) => ({
          id: i + 1,
          title,
          authors: ['Ann Author'],
          summary: '',
          published: '',
          categories: [],
          hasCover: false,
          formats: [{ format: 'epub' as const, label: 'EPUB', mimeType: 'application/epub+zip' }],
        })),
      };
    }),
    fetchCover: vi.fn(async () => null),
    fetchDownload: vi.fn(async () => null),
  };
}

describe('notification store and sources', () => {
  let db: Database.Database;
  beforeEach(() => {
    db = openDatabase(':memory:');
  });
  afterEach(() => db.close());

  it('dedupes per (user, source, key) and scopes everything to the user', () => {
    const a = newUser(db, 1);
    const b = newUser(db, 2);
    const input = { source: 'books', kind: 'k', title: 't', body: 'b', dedupeKey: 'x' };
    expect(insertNotification(db, a.id, input)).not.toBeNull();
    expect(insertNotification(db, a.id, input)).toBeNull();
    expect(insertNotification(db, b.id, input)).not.toBeNull();
    expect(insertNotification(db, a.id, { ...input, source: 'other' })).not.toBeNull();
    // Null dedupe keys never collide.
    const plain = { source: 'books', kind: 'k', title: 't', body: 'b' };
    expect(insertNotification(db, a.id, plain)).not.toBeNull();
    expect(insertNotification(db, a.id, plain)).not.toBeNull();
    expect(countUnreadNotifications(db, a.id)).toBe(4);
    expect(countUnreadNotifications(db, b.id)).toBe(1);
  });

  it('pages newest-first with an id cursor and prunes old rows', () => {
    const u = newUser(db, 1);
    for (let i = 0; i < 5; i += 1) {
      insertNotification(db, u.id, { source: 's', kind: 'k', title: `n${i}`, body: '' });
    }
    const first = listNotifications(db, u.id, { limit: 2 });
    expect(first.items.map((n) => n.title)).toEqual(['n4', 'n3']);
    expect(first.hasMore).toBe(true);
    const next = listNotifications(db, u.id, { limit: 2, before: first.items[1]?.id });
    expect(next.items.map((n) => n.title)).toEqual(['n2', 'n1']);
    const last = listNotifications(db, u.id, { limit: 2, before: next.items[1]?.id });
    expect(last.items.map((n) => n.title)).toEqual(['n0']);
    expect(last.hasMore).toBe(false);

    db.prepare("UPDATE user_notifications SET created_at = '2020-01-01T00:00:00.000Z' WHERE title = 'n0'").run();
    expect(pruneNotifications(db, 90)).toBe(1);
    expect(listNotifications(db, u.id, { limit: 10 }).items).toHaveLength(4);
  });

  it('rejects bad and duplicate source slugs', () => {
    const registry = createNotificationSourceRegistry();
    registry.register({ source: 'abc_1', label: 'A', emailByDefault: false });
    expect(() => registry.register({ source: 'abc_1', label: 'A', emailByDefault: false })).toThrow(/already/);
    expect(() => registry.register({ source: 'Bad Slug', label: 'A', emailByDefault: false })).toThrow(/Invalid/);
    expect(() => registry.register({ source: 'ok', label: ' ', emailByDefault: false })).toThrow(/label/);
    expect(registry.get('abc_1')?.label).toBe('A');
    expect(createDefaultNotificationSourceRegistry(createTestShared()).get('books')).toEqual(bookNotificationSource);
  });

  it('strips CR/LF from the email subject', () => {
    const mime = buildMimeTextMessage('from@example.com', {
      to: 'to@example.com',
      subject: 'Hello\r\nBcc: evil@example.com',
      text: 'body',
    });
    const headerBlock = mime.split('\r\n\r\n')[0] ?? '';
    expect(headerBlock).toContain('Subject: Hello Bcc: evil@example.com');
    expect(headerBlock.split('\r\n').some((l) => l.startsWith('Bcc:'))).toBe(false);
    expect(() =>
      buildMimeTextMessage('from@example.com', { to: 'bad\r\naddr@example.com', subject: 's', text: 't' }),
    ).toThrow(/Invalid to/);
  });
});

describe('notification service', () => {
  let db: Database.Database;
  beforeEach(() => {
    db = openDatabase(':memory:');
    silentLogger.warn.mockClear();
  });
  afterEach(() => db.close());

  function service(m: SmtpMailer, emailDefault = false, extraChannels: NotificationChannel[] = []) {
    const sources = createNotificationSourceRegistry();
    sources.register({ source: 'demo', label: 'Demo', emailByDefault: emailDefault });
    return createNotificationService({
      db,
      sources,
      channels: [createEmailChannel({ mailer: m, appOrigin: 'https://home.example.com' }), ...extraChannels],
      prefs: (userId) => getUserPreferences(db, userId),
      logger: silentLogger,
    });
  }
  const msg = { source: 'demo', kind: 'k', title: 'Hi\nthere', body: 'Body', link: '#/books', dedupeKey: 'd1' };

  it('throws on an unknown source', async () => {
    const svc = service(mailer());
    const u = newUser(db, 1);
    await expect(svc.notify(u.id, { ...msg, source: 'nope' })).rejects.toThrow(/Unknown notification source/);
  });

  it('emails only with SMTP, an address and the preference on; default comes from the source', async () => {
    const u = newUser(db, 1);

    const off = mailer();
    await service(off, false).notify(u.id, { ...msg, dedupeKey: 'a' });
    expect(off.sendText).not.toHaveBeenCalled();

    const on = mailer();
    await service(on, true).notify(u.id, { ...msg, dedupeKey: 'b' });
    expect(on.sendText).toHaveBeenCalledTimes(1);
    expect(on.sendText.mock.calls[0]?.[0]).toMatchObject({ to: 'u1@example.com', subject: 'Hi\nthere' });
    expect(String(on.sendText.mock.calls[0]?.[0].text)).toContain('https://home.example.com/#/books');

    // User override beats the source default in both directions.
    updateUserPreferences(db, u.id, { notificationEmail: { demo: false } });
    const overriddenOff = mailer();
    await service(overriddenOff, true).notify(u.id, { ...msg, dedupeKey: 'c' });
    expect(overriddenOff.sendText).not.toHaveBeenCalled();
    updateUserPreferences(db, u.id, { notificationEmail: { demo: true } });
    const overriddenOn = mailer();
    await service(overriddenOn, false).notify(u.id, { ...msg, dedupeKey: 'd' });
    expect(overriddenOn.sendText).toHaveBeenCalledTimes(1);

    // No SMTP, or no address: stored in-app but no email.
    const unconfigured = mailer(false);
    await service(unconfigured, true).notify(u.id, { ...msg, dedupeKey: 'e' });
    expect(unconfigured.sendText).not.toHaveBeenCalled();
    const noAddr = newUser(db, 2, null);
    const m2 = mailer();
    await service(m2, true).notify(noAddr.id, { ...msg, dedupeKey: 'f' });
    expect(m2.sendText).not.toHaveBeenCalled();
    expect(countUnreadNotifications(db, noAddr.id)).toBe(1);
  });

  it('is a no-op (no email) on a duplicate dedupe key', async () => {
    const u = newUser(db, 1);
    const m = mailer();
    const svc = service(m, true);
    expect(await svc.notify(u.id, msg)).toBe(true);
    expect(await svc.notify(u.id, msg)).toBe(false);
    expect(m.sendText).toHaveBeenCalledTimes(1);
    expect(countUnreadNotifications(db, u.id)).toBe(1);
  });

  it('logs channel failures without addresses, never throws, and keeps the in-app row', async () => {
    const u = newUser(db, 1);
    const m = mailer();
    m.sendText.mockRejectedValueOnce(new Error('smtp exploded'));
    const later = vi.fn(async () => undefined);
    const extra: NotificationChannel = {
      id: 'extra',
      isAvailable: () => true,
      isEnabled: () => true,
      deliver: later,
    };
    await expect(service(m, true, [extra]).notify(u.id, msg)).resolves.toBe(true);
    expect(countUnreadNotifications(db, u.id)).toBe(1);
    expect(later).toHaveBeenCalledTimes(1);
    expect(silentLogger.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(silentLogger.warn.mock.calls[0]);
    expect(logged).toContain('smtp exploded');
    expect(logged).not.toContain('example.com');
  });
});

describe('watcher scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    silentLogger.warn.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  const notify = vi.fn(async () => true);

  it('never overlaps runs of one watcher, keeps running after a failure, and stops cleanly', async () => {
    let release: () => void = () => undefined;
    let calls = 0;
    const watcher: AvailabilityWatcher = {
      id: 'slow',
      intervalMs: 1000,
      run: () => {
        calls += 1;
        if (calls === 3) return Promise.reject(new Error('boom'));
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    };
    const prune = vi.fn();
    const scheduler = createWatcherScheduler({ watchers: [watcher], notify, logger: silentLogger, prune });
    scheduler.start();
    expect(prune).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(59_999); // first run waits 60 s
    expect(calls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(3000); // still running: skipped
    expect(calls).toBe(1);

    release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(3); // rejects
    expect(silentLogger.warn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(4);

    const stopped = scheduler.stop();
    release();
    await stopped;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(4);
  });

  it('waits 60 seconds before the first run of each watcher, then runs on its interval', async () => {
    let calls = 0;
    const watcher: AvailabilityWatcher = {
      id: 'delayed',
      intervalMs: 5000,
      run: async () => {
        calls += 1;
      },
    };
    const scheduler = createWatcherScheduler({ watchers: [watcher], notify, logger: silentLogger });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(calls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBe(2);
    await scheduler.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls).toBe(2);
  });

  it('does not run a watcher at all when stopped before its first run', async () => {
    let calls = 0;
    const watcher: AvailabilityWatcher = {
      id: 'early-stop',
      intervalMs: 5000,
      run: async () => {
        calls += 1;
      },
    };
    const scheduler = createWatcherScheduler({ watchers: [watcher], notify, logger: silentLogger });
    scheduler.start();
    await scheduler.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toBe(0);
  });

  it('prunes daily and survives a failing prune', async () => {
    const prune = vi.fn(() => {
      throw new Error('disk');
    });
    const scheduler = createWatcherScheduler({
      watchers: [],
      notify,
      logger: silentLogger,
      prune,
      pruneIntervalMs: 5000,
    });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(prune).toHaveBeenCalledTimes(3);
    expect(silentLogger.warn).toHaveBeenCalledTimes(3);
    await scheduler.stop();
  });

  it('rejects duplicate or invalid watcher registrations', () => {
    const registry = createWatcherRegistry();
    const w: AvailabilityWatcher = { id: 'a-b', intervalMs: 1, run: async () => undefined };
    registry.register(w);
    expect(() => registry.register(w)).toThrow(/already/);
    expect(() => registry.register({ ...w, id: 'Bad' })).toThrow(/Invalid/);
    expect(() => registry.register({ ...w, id: 'zero', intervalMs: 0 })).toThrow(/intervalMs/);
  });
});

describe('book availability notifications', () => {
  let db: Database.Database;
  beforeEach(() => {
    db = openDatabase(':memory:');
    silentLogger.warn.mockClear();
  });
  afterEach(() => db.close());

  function wire(library: BookLibraryProvider, m: SmtpMailer) {
    const sources = createDefaultNotificationSourceRegistry(createTestShared());
    const svc = createNotificationService({
      db,
      sources,
      channels: [createEmailChannel({ mailer: m })],
      prefs: (userId) => getUserPreferences(db, userId),
      logger: silentLogger,
    });
    const reconciler = createBookReconciler({
      db,
      bookLibrary: library,
      logger: silentLogger,
      onAvailable: async (record) => {
        await notifyBookAvailable(svc.notify, record);
      },
    });
    return { svc, reconciler };
  }

  it('notifies exactly once across repeated reconciles and sweeps', async () => {
    const u = newUser(db, 1);
    const req = bookReq(db, u, 'Present Book');
    const m = mailer();
    const { reconciler } = wire(libraryWith(['Present Book']), m);

    await reconciler.reconcile(listOpenBookRequests(db));
    await reconciler.idle();
    await reconciler.reconcile([req]); // stale caller list: already flipped, no new flip
    await reconciler.reconcileAllOpen();
    await reconciler.idle();

    expect(getBookRequestById(db, req.id)?.status).toBe('available');
    const items = listNotifications(db, u.id, { limit: 10 }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      source: 'books',
      kind: 'request_available',
      title: 'Present Book is available',
      link: '#/books',
      dedupeKey: `book-request:${req.id}:available`,
    });
    expect(m.sendText).not.toHaveBeenCalled(); // books default to in-app only
  });

  it('emails when the user opted in, and an email failure does not break reconcile', async () => {
    const u = newUser(db, 1);
    const req = bookReq(db, u, 'Present Book');
    updateUserPreferences(db, u.id, { notificationEmail: { books: true } });
    const m = mailer();
    m.sendText.mockRejectedValue(new Error('smtp down'));
    const { reconciler } = wire(libraryWith(['Present Book']), m);

    const result = await reconciler.reconcile([req]);
    await reconciler.idle();

    expect(result[0]?.status).toBe('available');
    expect(m.sendText).toHaveBeenCalledTimes(1);
    expect(countUnreadNotifications(db, u.id)).toBe(1);
  });

  it('survives a throwing onAvailable callback', async () => {
    const u = newUser(db, 1);
    const req = bookReq(db, u, 'Present Book');
    const reconciler = createBookReconciler({
      db,
      bookLibrary: libraryWith(['Present Book']),
      logger: silentLogger,
      onAvailable: () => {
        throw new Error('callback bug');
      },
    });
    const result = await reconciler.reconcile([req]);
    await reconciler.idle();
    expect(result[0]?.status).toBe('available');
    expect(silentLogger.warn).toHaveBeenCalledTimes(1);
  });

  it('the books watcher covers more open requests than the per-call cap in one run', async () => {
    const u = newUser(db, 1);
    const titles = Array.from({ length: 30 }, (_, i) => `Sweep Title Number ${i}`);
    for (const title of titles) bookReq(db, u, title);
    const stillMissing = bookReq(db, u, 'Never In Library');
    const library = libraryWith(titles);
    const { svc, reconciler } = wire(library, mailer());

    const watcher = createDefaultWatcherRegistry(createTestShared({ core: { bookReconciler: reconciler } }))
      .list()
      .find((w) => w.id === 'books-availability');
    expect(watcher?.intervalMs).toBe(15 * 60 * 1000);
    await watcher?.run({ notify: svc.notify, logger: silentLogger });

    expect(countUnreadNotifications(db, u.id)).toBe(30);
    expect(getBookRequestById(db, stillMissing.id)?.status).toBe('pending');
    // 31 distinct titles at 12 lookups per batch: 3 batches.
    expect(library.listBooks).toHaveBeenCalledTimes(31);
  });

  it('the sweep terminates when the library is failing', async () => {
    const u = newUser(db, 1);
    for (let i = 0; i < 30; i += 1) bookReq(db, u, `Failing Lookup ${i}`);
    const library = libraryWith([], { fail: true });
    const { reconciler } = wire(library, mailer());
    const result = await reconciler.reconcileAllOpen();
    expect(result).toEqual({ checked: 0, available: 0 });
    // Backoff: the sweep stops after the first batch of 12 failing lookups.
    expect(library.listBooks).toHaveBeenCalledTimes(12);
  });
});

describe('notification routes and a second registered integration', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(m: SmtpMailer = mailer()) {
    // Books and Movies & TV must be set up for their sources to be listed.
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      APP_ORIGIN: 'https://home.example.com',
      SHELFMARK_URL: 'http://192.168.1.20:8084',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    const database = openDatabase(':memory:');
    db = database;
    const alice = newUser(database, 1);
    const bob = newUser(database, 2);
    const sources = createDefaultNotificationSourceRegistry(createTestShared());
    // A future integration: one registration, no other changes anywhere.
    sources.register({ source: 'fake_podcasts', label: 'Podcasts', emailByDefault: true });
    app = await buildApp({ config, db: database, notificationSources: sources, smtpMailer: m, logger: false });
    const sess = (u: AuthUser) => {
      const s = createSession(database, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      return { id: u.id, cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, csrf: s.csrfToken };
    };
    const svc = createNotificationService({
      db: database,
      sources,
      channels: [createEmailChannel({ mailer: m })],
      prefs: (userId) => getUserPreferences(database, userId),
      logger: silentLogger,
    });
    return { app, db: database, a: sess(alice), b: sess(bob), svc, m };
  }

  const post = (s: FastifyInstance, u: { cookie: string; csrf: string }, url: string) =>
    s.inject({ method: 'POST', url, headers: { cookie: u.cookie, [CSRF_HEADER_NAME]: u.csrf } });
  const get = (s: FastifyInstance, u: { cookie: string }, url: string) =>
    s.inject({ method: 'GET', url, headers: { cookie: u.cookie } });

  it('requires auth, and CSRF on mutations', async () => {
    const ctx = await setup();
    for (const url of [
      '/api/account/notifications/inbox',
      '/api/account/notifications/unread-count',
      '/api/account/notifications/sources',
    ]) {
      expect((await ctx.app.inject({ method: 'GET', url })).statusCode).toBe(401);
    }
    expect((await ctx.app.inject({ method: 'POST', url: '/api/account/notifications/inbox/read-all' })).statusCode).toBe(401);
    const noCsrf = await ctx.app.inject({
      method: 'POST',
      url: '/api/account/notifications/inbox/read-all',
      headers: { cookie: ctx.a.cookie },
    });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('a fake second source notifies, emails by its own default, and appears in the inbox and sources', async () => {
    const ctx = await setup();
    await ctx.svc.notify(ctx.a.id, {
      source: 'fake_podcasts',
      kind: 'new_episode',
      title: 'New episode',
      body: 'Episode 5 is out',
      link: '#/podcasts',
      dedupeKey: 'ep5',
    });
    expect(ctx.m.sendText).toHaveBeenCalledTimes(1);

    const inbox = (await get(ctx.app, ctx.a, '/api/account/notifications/inbox')).json();
    expect(inbox.unread).toBe(1);
    expect(inbox.hasMore).toBe(false);
    expect(inbox.items[0]).toMatchObject({
      source: 'fake_podcasts',
      sourceLabel: 'Podcasts',
      kind: 'new_episode',
      title: 'New episode',
      link: '#/podcasts',
      readAt: null,
    });

    const sources = (await get(ctx.app, ctx.a, '/api/account/notifications/sources')).json();
    expect(sources.emailAvailable).toBe(true);
    expect(sources.sources).toEqual([
      { source: 'books', label: 'Books & Audiobooks', emailDefault: false, emailEnabled: false, channels: { email: false, webhook: false } },
      { source: 'seerr', label: 'Movies & TV', emailDefault: false, emailEnabled: false, channels: { email: false, webhook: false } },
      { source: 'fake_podcasts', label: 'Podcasts', emailDefault: true, emailEnabled: true, channels: { email: true, webhook: false } },
    ]);

    updateUserPreferences(ctx.db, ctx.a.id, { notificationEmail: { books: true, fake_podcasts: false } });
    const after = (await get(ctx.app, ctx.a, '/api/account/notifications/sources')).json();
    expect(after.sources.map((s: { emailEnabled: boolean }) => s.emailEnabled)).toEqual([true, false, false]);
  });

  it('lists the Plex reports source for admins only', async () => {
    const ctx = await setup();
    const admin = upsertUser(ctx.db, { plexUserId: '9900', username: 'root', email: null, thumb: null, role: 'admin' });
    const session = createSession(ctx.db, { userId: admin.id, ttlDays: 7 }, loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', APP_ORIGIN: 'https://home.example.com', SHELFMARK_URL: 'http://192.168.1.20:8084', SEERR_URL: 'http://192.168.1.10:5055', SEERR_API_KEY: 'seerr-secret-key' }).sessionSecret);
    const adminUser = { id: admin.id, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken };
    const names = async (u: { cookie: string; csrf: string }): Promise<string[]> =>
      (await get(ctx.app, u, '/api/account/notifications/sources')).json().sources.map((s: { source: string }) => s.source);
    expect(await names(ctx.a)).not.toContain('plex');
    expect(await names(adminUser)).toContain('plex');
  });

  it('reports email unavailable when SMTP is not configured', async () => {
    const ctx = await setup(mailer(false));
    const sources = (await get(ctx.app, ctx.a, '/api/account/notifications/sources')).json();
    expect(sources.emailAvailable).toBe(false);
  });

  it('deletes only the owner\'s notification, with CSRF and id validation', async () => {
    const ctx = await setup();
    await ctx.svc.notify(ctx.a.id, { source: 'books', kind: 'k', title: 'A0', body: '', dedupeKey: 'a0' });
    await ctx.svc.notify(ctx.b.id, { source: 'books', kind: 'k', title: 'B0', body: '', dedupeKey: 'b0' });
    const aId = (await get(ctx.app, ctx.a, '/api/account/notifications/inbox')).json().items[0].id;
    const bId = (await get(ctx.app, ctx.b, '/api/account/notifications/inbox')).json().items[0].id;
    const del = (u: { cookie: string; csrf: string }, id: string | number, csrf = true) =>
      ctx.app.inject({
        method: 'DELETE',
        url: `/api/account/notifications/inbox/${id}`,
        headers: csrf ? { cookie: u.cookie, [CSRF_HEADER_NAME]: u.csrf } : { cookie: u.cookie },
      });

    expect((await del(ctx.a, aId, false)).statusCode).toBe(403);
    expect((await del(ctx.a, 'abc')).statusCode).toBe(400);
    expect((await del(ctx.a, bId)).statusCode).toBe(404);
    expect((await del(ctx.a, 999999)).statusCode).toBe(404);
    expect((await get(ctx.app, ctx.b, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 1 });

    expect((await del(ctx.a, aId)).statusCode).toBe(204);
    expect((await get(ctx.app, ctx.a, '/api/account/notifications/inbox')).json().items).toEqual([]);
    expect((await get(ctx.app, ctx.a, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 0 });
    expect((await del(ctx.a, aId)).statusCode).toBe(404);
  });

  it('is user-scoped: unread counts, marking read, and 404 on another user id', async () => {
    const ctx = await setup();
    for (let i = 0; i < 3; i += 1) {
      await ctx.svc.notify(ctx.a.id, { source: 'books', kind: 'k', title: `A${i}`, body: '', dedupeKey: `a${i}` });
    }
    await ctx.svc.notify(ctx.b.id, { source: 'books', kind: 'k', title: 'B0', body: '', dedupeKey: 'b0' });

    expect((await get(ctx.app, ctx.a, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 3 });
    expect((await get(ctx.app, ctx.b, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 1 });

    const aItems = (await get(ctx.app, ctx.a, '/api/account/notifications/inbox?limit=2')).json();
    expect(aItems.items.map((i: { title: string }) => i.title)).toEqual(['A2', 'A1']);
    expect(aItems.hasMore).toBe(true);
    const page2 = (
      await get(ctx.app, ctx.a, `/api/account/notifications/inbox?limit=2&before=${aItems.items[1].id}`)
    ).json();
    expect(page2.items.map((i: { title: string }) => i.title)).toEqual(['A0']);

    const bobsId = (await get(ctx.app, ctx.b, '/api/account/notifications/inbox')).json().items[0].id;
    const cross = await post(ctx.app, ctx.a, `/api/account/notifications/inbox/${bobsId}/read`);
    expect(cross.statusCode).toBe(404);
    expect((await get(ctx.app, ctx.b, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 1 });
    expect((await post(ctx.app, ctx.a, '/api/account/notifications/inbox/abc/read')).statusCode).toBe(404);
    expect((await post(ctx.app, ctx.a, '/api/account/notifications/inbox/999999/read')).statusCode).toBe(404);

    const own = await post(ctx.app, ctx.a, `/api/account/notifications/inbox/${aItems.items[0].id}/read`);
    expect(own.statusCode).toBe(200);
    expect((await get(ctx.app, ctx.a, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 2 });

    const all = await post(ctx.app, ctx.a, '/api/account/notifications/inbox/read-all');
    expect(all.json()).toEqual({ updated: 2 });
    expect((await get(ctx.app, ctx.a, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 0 });
    expect((await get(ctx.app, ctx.b, '/api/account/notifications/unread-count')).json()).toEqual({ unread: 1 });

    expect((await get(ctx.app, ctx.a, '/api/account/notifications/inbox?limit=0')).statusCode).toBe(400);
    expect((await get(ctx.app, ctx.a, '/api/account/notifications/inbox?limit=101')).statusCode).toBe(400);
  });

  it('a book flip through the real route lands in the inbox exactly once', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const database = openDatabase(':memory:');
    db = database;
    const u = newUser(database, 1);
    const req = bookReq(database, u, 'Route Book');
    const s = createSession(database, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db: database,
      calibreWeb: libraryWith(['Route Book']),
      smtpMailer: mailer(),
      logger: false,
    });
    const cookie = { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}` };
    for (let i = 0; i < 3; i += 1) {
      expect((await get(app, cookie, '/api/requests/books')).statusCode).toBe(200);
    }
    expect(getBookRequestById(database, req.id)?.status).toBe('available');
    // The in-app row is written synchronously ahead of any email.
    const inbox = (await get(app, cookie, '/api/account/notifications/inbox')).json();
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({ source: 'books', sourceLabel: 'Books & Audiobooks' });
  });
});

describe('SMTP client safety', () => {
  function decodeSubject(raw: string): string {
    const unfolded = raw.replace(/\r\n[ \t]+/g, ' ');
    return unfolded
      .split(' ')
      .map((word) => {
        const m = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/.exec(word);
        return m?.[1] ? Buffer.from(m[1], 'base64').toString('utf8') : word;
      })
      .join('');
  }

  function subjectHeader(subject: string): string {
    const mime = buildMimeTextMessage('from@example.com', { to: 'to@example.com', subject, text: 't' });
    const head = mime.split('\r\n\r\n')[0] ?? '';
    const match = /^Subject: ((?:.|\r\n[ \t])*)$/m.exec(head);
    return match?.[1] ?? '';
  }

  it('RFC 2047-encodes non-ASCII subjects and leaves ASCII subjects alone', () => {
    expect(subjectHeader('Plain subject')).toBe('Plain subject');
    const header = subjectHeader('Ünïcode – café 📚');
    expect(header).toMatch(/^=\?UTF-8\?B\?/);
    expect(/^[\x20-\x7e]*$/.test(header.replace(/\r\n/g, ''))).toBe(true);
    expect(decodeSubject(header)).toBe('Ünïcode – café 📚');
  });

  it('folds long non-ASCII subjects into encoded words of at most 75 characters', () => {
    const subject = 'Ünïcode '.repeat(30);
    const header = subjectHeader(subject);
    for (const word of header.split(/\r\n[ \t]/)) {
      expect(word.length).toBeLessThanOrEqual(75);
    }
    expect(decodeSubject(header)).toBe(subject.trim());
  });

  it('still strips CR/LF from non-ASCII subjects', () => {
    const header = subjectHeader('Café\r\nBcc: evil@example.com');
    expect(decodeSubject(header)).toBe('Café Bcc: evil@example.com');
    expect(header).not.toMatch(/\r\n(?![ \t])/);
  });

  it('redacts recipient and sender addresses from SMTP failure errors', async () => {
    const server = net.createServer((socket) => {
      socket.write('220 fake ready\r\n');
      socket.on('data', (chunk) => {
        const line = chunk.toString('utf8');
        if (line.startsWith('EHLO')) socket.write('250 fake\r\n');
        else if (line.startsWith('MAIL FROM')) socket.write('250 ok\r\n');
        else if (line.startsWith('RCPT TO')) {
          socket.write('550 5.1.1 <Victim@Example.org> rejected for sender sender@example.net\r\n');
        } else socket.write('221 bye\r\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const config = loadConfig({
        NODE_ENV: 'test',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(port),
        SMTP_FROM: 'sender@example.net',
      });
      const smtp = createSmtpMailer(config);
      const err = await smtp
        .sendText({ to: 'victim@example.org', subject: 's', text: 't' })
        .then(
          () => null,
          (e: unknown) => (e instanceof Error ? e : new Error('non-error')),
        );
      expect(err).not.toBeNull();
      expect(err?.message).toContain('550');
      expect(err?.message.toLowerCase()).not.toContain('victim@example.org');
      expect(err?.message.toLowerCase()).not.toContain('sender@example.net');
      expect(err?.message).toContain('[redacted]');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
