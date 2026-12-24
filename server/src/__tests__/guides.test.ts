import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { GuidesConfigResponseSchema } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, resolveIdentityUser, upsertUser } from '../db/index.js';
import { writeSetting } from '../db/appSettings.js';
import { GENERAL_SETTINGS_KEY } from '../services/generalSettingsKey.js';
import type { AuthProviderAdapter } from '../services/auth/types.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { extractSenderAddress } from '../routes/guides.js';
import type { SmtpMailer } from '../services/smtpClient.js';

describe('GET /api/guides/config', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db = undefined;
  });

  async function setup(
    smtpFrom: string,
    configured: boolean,
  ): Promise<{ app: FastifyInstance; cookie: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SMTP_FROM: smtpFrom,
    });
    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const smtpMailer: SmtpMailer = {
      isConfigured: configured,
      sendBookAttachment: async () => undefined,
      sendText: async () => undefined,
    };
    app = await buildApp({ config, db, smtpMailer, logger: false });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  it('requires a session', async () => {
    const { app: server } = await setup('books@example.com', true);
    const res = await server.inject({ method: 'GET', url: '/api/guides/config' });
    expect(res.statusCode).toBe(401);
  });

  it('extracts the bare address from a display-name sender', async () => {
    const { app: server, cookie } = await setup('Home Lobby <books@example.com>', true);
    const res = await server.inject({
      method: 'GET',
      url: '/api/guides/config',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(GuidesConfigResponseSchema.parse(res.json())).toEqual({
      senderEmail: 'books@example.com',
      ereaderSendingEnabled: true,
      maxAttachmentMb: 50,
      authenticatorRecommended: false,
    });
  });

  it('returns null sender and disabled sending when SMTP is not configured', async () => {
    const { app: server, cookie } = await setup('', false);
    const res = await server.inject({
      method: 'GET',
      url: '/api/guides/config',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = GuidesConfigResponseSchema.parse(res.json());
    expect(body.senderEmail).toBeNull();
    expect(body.ereaderSendingEnabled).toBe(false);
  });

  it('extractSenderAddress handles bare and bracketed forms', () => {
    expect(extractSenderAddress('  a@b.co ')).toBe('a@b.co');
    expect(extractSenderAddress('Name <a@b.co>')).toBe('a@b.co');
    expect(extractSenderAddress('   ')).toBeNull();
  });
});

describe('authenticatorRecommended on /api/guides/config', () => {
  const POLICY = { matchByVerifiedEmail: false, autoRegister: true } as const;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function fake(id: string, extra: Partial<AuthProviderAdapter>): AuthProviderAdapter {
    return { id, label: id, kind: 'credentials', isConfigured: () => true, signInPolicy: () => POLICY, ...extra };
  }

  async function recommended(
    provider: string,
    opts: { settings?: Record<string, unknown>; role?: 'admin' | 'user'; totp?: boolean } = {},
  ): Promise<boolean> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const db = openDatabase(':memory:');
    const result = resolveIdentityUser(
      db,
      {
        provider,
        externalId: `${provider}-1`,
        username: 'someone',
        email: null,
        emailVerified: false,
        thumb: null,
        role: opts.role ?? 'user',
      },
      POLICY,
    );
    if (result.status !== 'ok') throw new Error('identity not created');
    if (opts.settings) writeSetting(db, GENERAL_SETTINGS_KEY, opts.settings);
    if (opts.totp) {
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO user_totp (user_id, secret_enc, enabled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ).run(result.userId, 'x', now, now, now);
    }
    const session = createSession(db, { userId: result.userId, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      logger: false,
      authProviders: [
        fake('fakeidp', { providesSecondFactor: true, kind: 'redirect' }),
        fake('fakecreds', {}),
        fake('fakeaccount', { accountSecondFactor: true, kind: 'redirect' }),
      ],
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/guides/config',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    return GuidesConfigResponseSchema.parse(res.json()).authenticatorRecommended;
  }

  it('is off for Plex users and any provider with its own account second factor', async () => {
    expect(await recommended('plex')).toBe(false);
    await app?.close();
    expect(await recommended('fakeaccount')).toBe(false);
  });

  it('is on for Jellyfin-style credential providers', async () => {
    expect(await recommended('fakecreds')).toBe(true);
  });

  it('follows the trust setting for a provider that enforces a second step', async () => {
    expect(await recommended('fakeidp', { settings: { trustProviderMfa: true } })).toBe(false);
    await app?.close();
    expect(await recommended('fakeidp', { settings: { trustProviderMfa: false } })).toBe(true);
  });

  it('is on for an admin when the policy requires authenticator codes, even on Plex', async () => {
    expect(await recommended('plex', { role: 'admin', settings: { requireAdminMfa: true } })).toBe(true);
    await app?.close();
    expect(await recommended('plex', { role: 'user', settings: { requireAdminMfa: true } })).toBe(false);
  });

  it('stays on for a user who already enabled an authenticator app', async () => {
    expect(await recommended('plex', { totp: true })).toBe(true);
  });
});
