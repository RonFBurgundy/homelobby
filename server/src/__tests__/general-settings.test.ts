import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AdminGeneralSettingsSchema,
  HealthResponseSchema,
  type AuthUser,
  type CreateBookRequest,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createBookRequest, getBookRequestById } from '../db/bookRequests.js';
import {
  openDatabase,
  updateUserPreferences,
  upsertUser,
} from '../db/index.js';
import type { BookLibraryProvider } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { GENERAL_SETTINGS_KEY, createGeneralSettings } from '../services/generalSettings.js';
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

async function setup(
  env: Record<string, string> = {},
  existingDb?: Database.Database,
): Promise<Harness> {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
  const db = existingDb ?? openDatabase(':memory:');
  const alice = identity(db, config.sessionSecret, 'alice', 'user');
  const admin = identity(db, config.sessionSecret, 'root', 'admin');
  const mail = mailer();
  const library = { titles: [] as string[] };
  const calibreWeb: BookLibraryProvider = {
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

function put(h: Harness, who: Who | undefined, payload: unknown, csrf = true) {
  return h.app.inject({
    method: 'PUT',
    url: '/api/admin/general',
    headers: {
      ...(who ? { cookie: who.cookie } : {}),
      ...(who && csrf ? { [CSRF_HEADER_NAME]: who.csrf } : {}),
    },
    payload: payload as object,
  });
}

async function health(h: Harness) {
  const res = await h.app.inject({ method: 'GET', url: '/api/health' });
  expect(res.statusCode).toBe(200);
  return HealthResponseSchema.parse(res.json());
}

async function adminView(h: Harness) {
  const res = await h.app.inject({ method: 'GET', url: '/api/admin/general', headers: { cookie: h.admin.cookie } });
  expect(res.statusCode).toBe(200);
  return AdminGeneralSettingsSchema.parse(res.json());
}

const storedRow = (db: Database.Database) =>
  db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(GENERAL_SETTINGS_KEY) as
    | { value_json: string }
    | undefined;

function bookReq(db: Database.Database, user: AuthUser, title: string) {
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
  return createBookRequest(db, user, input);
}

describe('general settings', () => {
  it('defaults come from the environment', async () => {
    const h = await setup({ APP_NAME: 'Env Name' });
    expect(await adminView(h)).toEqual({
      appName: { value: 'Env Name', fallback: 'Env Name', overridden: false },
      landingPage: null,
      requireAdminMfa: false,
      trustProviderMfa: true,
    });
    const body = await health(h);
    expect(body.appName).toBe('Env Name');
    expect(body.landingPage).toBeNull();
  });

  it('a custom name shows in /api/health at once and in the next email text', async () => {
    const h = await setup({ APP_NAME: 'Env Name' });
    updateUserPreferences(h.db, h.alice.user.id, { notificationEmail: { books: true } });
    bookReq(h.db, h.alice.user, 'First Book');
    h.library.titles = ['First Book'];
    const cookie = { cookie: h.alice.cookie };
    const sweep = async () => {
      for (let i = 0; i < 3; i += 1) {
        expect((await h.app.inject({ method: 'GET', url: '/api/requests/books', headers: cookie })).statusCode).toBe(200);
      }
    };
    await sweep();
    expect(String(h.mail.sendText.mock.calls[0]?.[0].text)).toContain('in Env Name settings');

    const res = await put(h, h.admin, { appName: { source: 'custom', value: '  Lobby 2  ' } });
    expect(res.statusCode).toBe(200);
    expect(AdminGeneralSettingsSchema.parse(res.json()).appName).toEqual({
      value: 'Lobby 2',
      fallback: 'Env Name',
      overridden: true,
    });
    expect((await health(h)).appName).toBe('Lobby 2');

    bookReq(h.db, h.alice.user, 'Second Book');
    h.library.titles = ['First Book', 'Second Book'];
    await sweep();
    expect(h.mail.sendText).toHaveBeenCalledTimes(2);
    expect(String(h.mail.sendText.mock.calls[1]?.[0].text)).toContain('in Lobby 2 settings');
    expect(getBookRequestById(h.db, 2)?.status).toBe('available');
  });

  it('{ source: "env" } restores the env name and removes the stored field', async () => {
    const h = await setup({ APP_NAME: 'Env Name' });
    await put(h, h.admin, { appName: { source: 'custom', value: 'Custom' } });
    await put(h, h.admin, { landingPage: 'books' });
    expect(JSON.parse(storedRow(h.db)?.value_json ?? '{}')).toEqual({ appName: 'Custom', landingPage: 'books' });

    const res = await put(h, h.admin, { appName: { source: 'env' } });
    expect(res.statusCode).toBe(200);
    expect((await health(h)).appName).toBe('Env Name');
    expect(JSON.parse(storedRow(h.db)?.value_json ?? '{}')).toEqual({ landingPage: 'books' });

    await put(h, h.admin, { landingPage: null });
    expect(storedRow(h.db)).toBeUndefined();
  });

  it('sets and clears the landing page, and a patch leaves the other field alone', async () => {
    const h = await setup({ APP_NAME: 'Env Name' });
    await put(h, h.admin, { appName: { source: 'custom', value: 'Custom' } });
    const set = await put(h, h.admin, { landingPage: 'some-future-page' });
    expect(AdminGeneralSettingsSchema.parse(set.json())).toMatchObject({
      appName: { value: 'Custom', overridden: true },
      landingPage: 'some-future-page',
    });
    expect((await health(h)).landingPage).toBe('some-future-page');

    const cleared = await put(h, h.admin, { landingPage: null });
    expect(AdminGeneralSettingsSchema.parse(cleared.json())).toMatchObject({
      appName: { value: 'Custom' },
      landingPage: null,
    });
    expect((await health(h)).landingPage).toBeNull();
    expect((await health(h)).appName).toBe('Custom');
  });

  it('survives an app rebuild on the same database', async () => {
    const first = await setup({ APP_NAME: 'Env Name' });
    await put(first, first.admin, { appName: { source: 'custom', value: 'Persisted' }, landingPage: 'books' });
    await first.app.close();
    apps = apps.filter((a) => a !== first.app);

    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', APP_NAME: 'Env Name' });
    const app = await buildApp({ config, db: first.db, logger: false });
    apps.push(app);
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(HealthResponseSchema.parse(res.json())).toMatchObject({ appName: 'Persisted', landingPage: 'books' });
  });

  it('a corrupt row logs one warning and falls back to the env name', () => {
    const db = openDatabase(':memory:');
    db.prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      GENERAL_SETTINGS_KEY,
      '{"appName": 42',
      new Date().toISOString(),
    );
    const warn = vi.fn();
    const svc = createGeneralSettings({ db, fallbackAppName: 'Env Name', logger: { warn } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(svc.appName()).toBe('Env Name');
    expect(svc.landingPage()).toBeNull();
    expect(svc.adminView().appName.overridden).toBe(false);
    svc.appName();
    svc.adminView();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('requires auth, admin and CSRF', async () => {
    const h = await setup();
    const body = { landingPage: 'books' };
    expect((await h.app.inject({ method: 'GET', url: '/api/admin/general' })).statusCode).toBe(401);
    expect(
      (await h.app.inject({ method: 'GET', url: '/api/admin/general', headers: { cookie: h.alice.cookie } })).statusCode,
    ).toBe(403);
    expect((await put(h, undefined, body)).statusCode).toBe(401);
    expect((await put(h, h.alice, body)).statusCode).toBe(403);
    expect((await put(h, h.admin, body, false)).statusCode).toBe(403);
    expect(storedRow(h.db)).toBeUndefined();
  });

  it.each([
    ['blank name', { appName: { source: 'custom', value: '   ' } }],
    ['65 characters', { appName: { source: 'custom', value: 'a'.repeat(65) } }],
    ['line break', { appName: { source: 'custom', value: 'Two\nLines' } }],
    ['bad page id', { landingPage: 'Not A Page' }],
    ['unknown field', { appName: { source: 'env' }, extra: true }],
    ['unknown member field', { appName: { source: 'env', value: 'x' } }],
    ['empty body', {}],
  ])('rejects %s with 400 and stores nothing', async (_label, payload) => {
    const h = await setup({ APP_NAME: 'Env Name' });
    const res = await put(h, h.admin, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'Invalid general settings' });
    expect(storedRow(h.db)).toBeUndefined();
    expect((await health(h)).appName).toBe('Env Name');
  });
});
