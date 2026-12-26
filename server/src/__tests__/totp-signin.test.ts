import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  AuthCompleteResponseSchema,
  AuthMeResponseSchema,
  PlexPinPollResponseSchema,
  PlexPinStartResponseSchema,
  RecoveryCodesResponseSchema,
  TotpSetupResponseSchema,
  TotpStatusResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser, type IdentitySignInPolicy } from '../db/index.js';
import { MFA_TICKET_COOKIE_NAME, PLEX_PIN_COOKIE_NAME } from '../routes/auth.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { base32Decode, totpAt } from '../security/totp.js';
import type { AuthIdentity, AuthProviderAdapter } from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const START = Date.UTC(2026, 11, 23, 12, 0, 0);
const POLICY: IdentitySignInPolicy = { matchByVerifiedEmail: false, autoRegister: true };

function identity(provider: string, externalId: string, username: string, role: 'admin' | 'user' = 'user'): AuthIdentity {
  return { provider, externalId, username, email: null, emailVerified: false, thumb: null, role };
}

function credentialsProvider(id: string, providesSecondFactor = false): AuthProviderAdapter {
  return {
    id,
    label: id,
    kind: 'credentials',
    providesSecondFactor,
    isConfigured: () => true,
    signInPolicy: () => POLICY,
    async verifyCredentials({ username, password }) {
      if (password !== 'pw') return { status: 'denied', reason: 'bad' };
      return { status: 'ok', identity: identity(id, `${id}-${username}`, username) };
    },
  };
}

function stubPlex(): PlexAuthClient {
  return {
    createPin: async () => ({ pinId: 55, code: 'ABCD', authUrl: 'https://app.plex.tv/auth#?code=ABCD' }),
    checkPin: async () => ({ authToken: 'user-token' }),
    getPlexUser: async () => ({ plexUserId: '1001', username: 'plexer', email: null, thumb: null }),
    verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
    listDirectoryUsers: async () => [],
  };
}

interface Signed {
  readonly cookie: string;
  readonly csrf: string;
  readonly userId: number;
}

describe('authenticator app sign-in', () => {
  let app: FastifyInstance;
  let db: Database.Database;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    db = openDatabase(':memory:');
    app = await buildApp({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SESSION_SECRET: 'test-session-secret-0123456789abcdef',
        PLEX_SERVER_URL: 'http://plex.local:32400',
        PLEX_SERVER_TOKEN: 'server-token',
      }),
      db,
      plexAuth: stubPlex(),
      authProviders: [credentialsProvider('fake-pw'), credentialsProvider('fake-idp', true)],
      logger: false,
      startBackgroundWorkers: false,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
    db.close();
  });

  const cookieOf = (res: LightMyRequestResponse, name: string): string | undefined =>
    res.cookies.find((c) => c.name === name)?.value;

  const advance = (seconds: number): void => {
    vi.setSystemTime(Date.now() + seconds * 1000);
  };

  async function credentialSignIn(provider = 'fake-pw', username = 'dana'): Promise<LightMyRequestResponse> {
    return app.inject({
      method: 'POST',
      url: `/api/auth/${provider}/credentials`,
      payload: { username, password: 'pw' },
    });
  }

  async function signedIn(provider = 'fake-pw', username = 'dana'): Promise<Signed> {
    const res = await credentialSignIn(provider, username);
    const body = AuthCompleteResponseSchema.parse(res.json());
    if (body.status !== 'authenticated') throw new Error(`expected a session, got ${body.status}`);
    return {
      cookie: `${SESSION_COOKIE_NAME}=${cookieOf(res, SESSION_COOKIE_NAME) ?? ''}`,
      csrf: body.csrfToken,
      userId: body.user.id,
    };
  }

  const post = (who: Signed, url: string, payload?: unknown): Promise<LightMyRequestResponse> =>
    app.inject({
      method: 'POST',
      url,
      headers: { cookie: who.cookie, 'x-csrf-token': who.csrf },
      ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
    });

  /** Enrol the user and return their secret plus recovery codes. Leaves the clock one step later. */
  async function enrol(who: Signed): Promise<{ secret: Buffer; recoveryCodes: string[] }> {
    const setup = await post(who, '/api/account/totp/setup');
    expect(setup.statusCode).toBe(200);
    const { secretBase32 } = TotpSetupResponseSchema.parse(setup.json());
    const secret = base32Decode(secretBase32);
    if (!secret) throw new Error('bad secret');
    const confirm = await post(who, '/api/account/totp/confirm', { code: totpAt(secret, Date.now()) });
    expect(confirm.statusCode).toBe(200);
    advance(30);
    return { secret, recoveryCodes: RecoveryCodesResponseSchema.parse(confirm.json()).recoveryCodes };
  }

  async function startMfa(provider = 'fake-pw', username = 'dana'): Promise<string> {
    const res = await credentialSignIn(provider, username);
    expect(res.statusCode).toBe(200);
    expect(AuthCompleteResponseSchema.parse(res.json())).toEqual({ status: 'mfa_required' });
    expect(cookieOf(res, SESSION_COOKIE_NAME)).toBeUndefined();
    const ticket = res.cookies.find((c) => c.name === MFA_TICKET_COOKIE_NAME);
    expect(ticket?.httpOnly).toBe(true);
    expect(ticket?.path).toBe('/api/auth/mfa');
    return ticket?.value ?? '';
  }

  const verify = (ticket: string, payload: unknown): Promise<LightMyRequestResponse> =>
    app.inject({
      method: 'POST',
      url: '/api/auth/mfa/verify',
      headers: { cookie: `${MFA_TICKET_COOKIE_NAME}=${ticket}` },
      payload: payload as Record<string, unknown>,
    });

  describe('enrollment', () => {
    it('keeps the secret pending until a valid code confirms it, and stores it encrypted', async () => {
      const who = await signedIn();
      const setup = TotpSetupResponseSchema.parse((await post(who, '/api/account/totp/setup')).json());
      expect(setup.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
      expect(setup.otpauthUri).toContain(setup.secretBase32);

      const row = db.prepare('SELECT secret_enc FROM user_totp WHERE user_id = ?').get(who.userId) as {
        secret_enc: string;
      };
      expect(row.secret_enc).not.toContain(setup.secretBase32);

      const pending = await app.inject({ method: 'GET', url: '/api/account/totp', headers: { cookie: who.cookie } });
      expect(TotpStatusResponseSchema.parse(pending.json())).toEqual({
        enabled: false,
        setupPending: true,
        recoveryCodesRemaining: 0,
      });
      // A pending secret does not trigger step-up.
      expect(AuthCompleteResponseSchema.parse((await credentialSignIn()).json()).status).toBe('authenticated');

      const wrong = await post(who, '/api/account/totp/confirm', { code: '000000' });
      expect(wrong.statusCode).toBe(401);
      const secret = base32Decode(setup.secretBase32) ?? Buffer.alloc(0);
      const ok = await post(who, '/api/account/totp/confirm', { code: totpAt(secret, Date.now()) });
      expect(ok.statusCode).toBe(200);
      const codes = RecoveryCodesResponseSchema.parse(ok.json()).recoveryCodes;
      expect(codes).toHaveLength(10);
      const status = TotpStatusResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/account/totp', headers: { cookie: who.cookie } })).json(),
      );
      expect(status).toEqual({ enabled: true, setupPending: false, recoveryCodesRemaining: 10 });
      const stored = db.prepare('SELECT code_hash FROM user_recovery_codes WHERE user_id = ?').all(who.userId) as {
        code_hash: string;
      }[];
      for (const code of codes) {
        expect(stored.some((r) => r.code_hash.includes(code.replace('-', '')))).toBe(false);
      }
    });

    it('requires auth and a CSRF token, and refuses setup once enabled', async () => {
      const who = await signedIn();
      expect((await app.inject({ method: 'POST', url: '/api/account/totp/setup' })).statusCode).toBe(401);
      const noCsrf = await app.inject({
        method: 'POST',
        url: '/api/account/totp/setup',
        headers: { cookie: who.cookie },
      });
      expect(noCsrf.statusCode).toBe(403);
      await enrol(who);
      expect((await post(who, '/api/account/totp/setup')).statusCode).toBe(409);
    });

    it('confirm without setup is a conflict', async () => {
      const who = await signedIn();
      expect((await post(who, '/api/account/totp/confirm', { code: '123456' })).statusCode).toBe(409);
    });
  });

  describe('step-up at sign-in', () => {
    it('withholds the session until a valid code, then signs in once per ticket', async () => {
      const who = await signedIn();
      const { secret } = await enrol(who);
      const ticket = await startMfa();

      const me = await app.inject({ method: 'GET', url: '/api/auth/me' });
      expect(AuthMeResponseSchema.parse(me.json()).authenticated).toBe(false);

      const code = totpAt(secret, Date.now());
      const ok = await verify(ticket, { code });
      expect(ok.statusCode).toBe(200);
      expect(AuthCompleteResponseSchema.parse(ok.json()).status).toBe('authenticated');
      const session = cookieOf(ok, SESSION_COOKIE_NAME);
      expect(session).toBeTruthy();

      // The ticket cannot be used a second time.
      advance(30);
      const again = await verify(ticket, { code: totpAt(secret, Date.now()) });
      expect(again.statusCode).toBe(401);
      expect(again.json()).toMatchObject({ code: 'mfa_ticket_invalid' });
    });

    it('rejects a replayed code, a wrong code, and a missing or forged ticket', async () => {
      const who = await signedIn();
      const { secret } = await enrol(who);
      const first = await startMfa();
      const code = totpAt(secret, Date.now());
      expect((await verify(first, { code })).statusCode).toBe(200);

      const second = await startMfa();
      expect((await verify(second, { code })).statusCode).toBe(401); // same step: replay
      advance(30);
      expect((await verify(second, { code: totpAt(secret, Date.now()) })).statusCode).toBe(200);

      const third = await startMfa();
      expect((await verify(third, { code: '123456' })).statusCode).toBe(401);
      expect((await verify('forged-ticket', { code })).statusCode).toBe(401);
      const noCookie = await app.inject({ method: 'POST', url: '/api/auth/mfa/verify', payload: { code } });
      expect(noCookie.statusCode).toBe(401);
      const badBody = await verify(third, { nothing: true });
      expect(badBody.statusCode).toBe(400);
    });

    it('accepts a recovery code exactly once', async () => {
      const who = await signedIn();
      const { recoveryCodes } = await enrol(who);
      const code = (recoveryCodes[0] ?? '').toLowerCase();
      const t1 = await startMfa();
      expect((await verify(t1, { recoveryCode: code })).statusCode).toBe(200);
      const t2 = await startMfa();
      expect((await verify(t2, { recoveryCode: code })).statusCode).toBe(401);
      expect((await verify(t2, { recoveryCode: recoveryCodes[1] ?? '' })).statusCode).toBe(200);
      const status = TotpStatusResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/account/totp', headers: { cookie: who.cookie } })).json(),
      );
      expect(status.recoveryCodesRemaining).toBe(8);
    });

    it('expires the ticket after five minutes', async () => {
      const who = await signedIn();
      const { secret } = await enrol(who);
      const ticket = await startMfa();
      advance(5 * 60 + 1);
      const res = await verify(ticket, { code: totpAt(secret, Date.now()) });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'mfa_ticket_invalid' });
    });

    it('locks the ticket after five wrong codes, even for a correct code afterwards', async () => {
      const who = await signedIn();
      const { secret } = await enrol(who);
      const ticket = await startMfa();
      for (let i = 0; i < 4; i += 1) {
        const bad = await verify(ticket, { code: '111111' });
        expect(bad.statusCode).toBe(401);
        expect(bad.json()).not.toHaveProperty('code');
      }
      const fifth = await verify(ticket, { code: '111111' });
      expect(fifth.statusCode).toBe(401);
      expect(fifth.json()).toMatchObject({ code: 'mfa_ticket_invalid' });
      const good = await verify(ticket, { code: totpAt(secret, Date.now()) });
      expect(good.statusCode).toBe(401);
    });

    it('rate limits the verify endpoint per IP', async () => {
      let limited = 0;
      for (let i = 0; i < 25; i += 1) {
        const res = await app.inject({ method: 'POST', url: '/api/auth/mfa/verify', payload: {} });
        if (res.statusCode === 429) limited += 1;
      }
      expect(limited).toBeGreaterThan(0);
    });

    it('steps up a Plex sign-in on the legacy pin and poll endpoints', async () => {
      const plexPoll = async (): Promise<LightMyRequestResponse> => {
        const pin = await app.inject({ method: 'POST', url: '/api/auth/plex/pin' });
        const { pinId } = PlexPinStartResponseSchema.parse(pin.json());
        return app.inject({
          method: 'POST',
          url: '/api/auth/plex/poll',
          headers: { cookie: `${PLEX_PIN_COOKIE_NAME}=${cookieOf(pin, PLEX_PIN_COOKIE_NAME) ?? ''}` },
          payload: { pinId },
        });
      };
      const first = await plexPoll();
      const firstBody = PlexPinPollResponseSchema.parse(first.json());
      if (firstBody.status !== 'authenticated') throw new Error('expected plex session');
      const who: Signed = {
        cookie: `${SESSION_COOKIE_NAME}=${cookieOf(first, SESSION_COOKIE_NAME) ?? ''}`,
        csrf: firstBody.csrfToken,
        userId: firstBody.user.id,
      };
      const { secret } = await enrol(who);

      const second = await plexPoll();
      expect(PlexPinPollResponseSchema.parse(second.json())).toEqual({ status: 'mfa_required' });
      expect(cookieOf(second, SESSION_COOKIE_NAME)).toBeUndefined();
      const ticket = cookieOf(second, MFA_TICKET_COOKIE_NAME) ?? '';
      const ok = await verify(ticket, { code: totpAt(secret, Date.now()) });
      expect(ok.statusCode).toBe(200);
      expect(cookieOf(ok, SESSION_COOKIE_NAME)).toBeTruthy();
    });

    it('skips the step for providers that enforce their own second factor, unless the admin turns trust off', async () => {
      const user = await signedIn('fake-idp', 'erin');
      await enrol(user);
      expect(AuthCompleteResponseSchema.parse((await credentialSignIn('fake-idp', 'erin')).json()).status).toBe(
        'authenticated',
      );

      const admin = adminSession('root');
      const off = await app.inject({
        method: 'PUT',
        url: '/api/admin/general',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
        payload: { trustProviderMfa: false },
      });
      expect(off.statusCode).toBe(200);
      await startMfa('fake-idp', 'erin');
    });
  });

  describe('disable and regenerate', () => {
    it('need a current code or recovery code', async () => {
      const who = await signedIn();
      const { secret, recoveryCodes } = await enrol(who);

      expect((await post(who, '/api/account/totp/disable', {})).statusCode).toBe(400);
      expect((await post(who, '/api/account/totp/disable', { code: '000000' })).statusCode).toBe(401);
      expect((await post(who, '/api/account/totp/recovery-codes', { code: '000000' })).statusCode).toBe(401);

      const regen = await post(who, '/api/account/totp/recovery-codes', { code: totpAt(secret, Date.now()) });
      expect(regen.statusCode).toBe(200);
      const fresh = RecoveryCodesResponseSchema.parse(regen.json()).recoveryCodes;
      expect(fresh).toHaveLength(10);
      expect(fresh).not.toContain(recoveryCodes[0]);
      // Old recovery codes no longer work.
      const ticket = await startMfa();
      expect((await verify(ticket, { recoveryCode: recoveryCodes[0] ?? '' })).statusCode).toBe(401);

      const off = await post(who, '/api/account/totp/disable', { recoveryCode: fresh[0] ?? '' });
      expect(off.statusCode).toBe(200);
      const status = TotpStatusResponseSchema.parse(
        (await app.inject({ method: 'GET', url: '/api/account/totp', headers: { cookie: who.cookie } })).json(),
      );
      expect(status.enabled).toBe(false);
      expect(AuthCompleteResponseSchema.parse((await credentialSignIn()).json()).status).toBe('authenticated');
    });

    it('stops accepting guesses after repeated failures for the same user', async () => {
      const who = await signedIn();
      const { secret } = await enrol(who);
      for (let i = 0; i < 10; i += 1) {
        expect((await post(who, '/api/account/totp/disable', { code: '000000' })).statusCode).not.toBe(200);
      }
      const locked = await post(who, '/api/account/totp/disable', { code: totpAt(secret, Date.now()) });
      expect(locked.statusCode).toBe(429);
    });
  });

  function adminSession(name: string): Signed {
    const user = upsertUser(db, { plexUserId: `admin-${name}`, username: name, email: null, thumb: null, role: 'admin' });
    const session = createSession(db, {
      userId: user.id,
      ttlDays: 7,
      sessionSecret: 'test-session-secret-0123456789abcdef',
    });
    return { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken, userId: user.id };
  }

  it('revokes the other sessions, but keeps the current one, when the user disables their authenticator', async () => {
    const who = await signedIn();
    const { secret } = await enrol(who);
    extraSession(who.userId);
    extraSession(who.userId);
    const before = sessionCount(who.userId);
    expect(before).toBeGreaterThanOrEqual(3);
    const off = await post(who, '/api/account/totp/disable', { code: totpAt(secret, Date.now()) });
    expect(off.statusCode).toBe(200);
    expect(sessionCount(who.userId)).toBe(1);
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: who.cookie } });
    expect(me.statusCode).toBe(200);
  });

  const sessionCount = (userId: number): number =>
    (db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userId) as { n: number }).n;
  const extraSession = (userId: number): void => {
    createSession(db, { userId, ttlDays: 7, sessionSecret: 'test-session-secret-0123456789abcdef' });
  };

  describe('admin policy', () => {
    it('refuses to require codes until the acting admin has one, then holds other admins at setup', async () => {
      const admin = adminSession('root');
      const other = adminSession('second');
      const put = (who: Signed): Promise<LightMyRequestResponse> =>
        app.inject({
          method: 'PUT',
          url: '/api/admin/general',
          headers: { cookie: who.cookie, 'x-csrf-token': who.csrf },
          payload: { requireAdminMfa: true },
        });

      expect((await put(admin)).statusCode).toBe(409);
      await enrol(admin);
      const on = await put(admin);
      expect(on.statusCode).toBe(200);
      expect(on.json()).toMatchObject({ requireAdminMfa: true, trustProviderMfa: true });

      // The enrolled admin is unaffected.
      expect(
        (await app.inject({ method: 'GET', url: '/api/admin/general', headers: { cookie: admin.cookie } })).statusCode,
      ).toBe(200);

      // The other admin is blocked from admin routes but can still reach enrolment.
      const blocked = await app.inject({ method: 'GET', url: '/api/admin/general', headers: { cookie: other.cookie } });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json()).toMatchObject({ code: 'mfa_setup_required' });
      const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: other.cookie } });
      expect(me.json()).toMatchObject({ authenticated: true, mfaSetupRequired: true });
      expect((await post(other, '/api/account/totp/setup')).statusCode).toBe(200);
      await enrol(other);
      expect(
        (await app.inject({ method: 'GET', url: '/api/admin/general', headers: { cookie: other.cookie } })).statusCode,
      ).toBe(200);
      const meAfter = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: other.cookie } });
      expect(meAfter.json()).toMatchObject({ mfaSetupRequired: false });
    });

    it('never flags non-admins', async () => {
      const admin = adminSession('root');
      await enrol(admin);
      await app.inject({
        method: 'PUT',
        url: '/api/admin/general',
        headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf },
        payload: { requireAdminMfa: true },
      });
      const user = await signedIn();
      const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: user.cookie } });
      expect(me.json()).toMatchObject({ mfaSetupRequired: false });
    });
  });

  describe('admin reset', () => {
    it('lets an admin clear another user, with CSRF, and denies everyone else', async () => {
      const user = await signedIn();
      await enrol(user);
      const admin = adminSession('root');

      expect((await post(user, `/api/admin/users/${user.userId}/totp/reset`)).statusCode).toBe(403);
      const noCsrf = await app.inject({
        method: 'POST',
        url: `/api/admin/users/${user.userId}/totp/reset`,
        headers: { cookie: admin.cookie },
      });
      expect(noCsrf.statusCode).toBe(403);

      const list = await app.inject({ method: 'GET', url: '/api/admin/users/totp', headers: { cookie: admin.cookie } });
      expect(list.json()).toEqual({ users: [{ userId: user.userId, username: 'dana', role: 'user' }] });

      const reset = await post(admin, `/api/admin/users/${user.userId}/totp/reset`);
      expect(reset.statusCode).toBe(200);
      expect(reset.json()).toEqual({ ok: true, removed: true });
      expect(AuthCompleteResponseSchema.parse((await credentialSignIn()).json()).status).toBe('authenticated');
      expect((await post(admin, '/api/admin/users/abc/totp/reset')).statusCode).toBe(400);
    });

    it('revokes every session of the user whose authenticator was reset', async () => {
      const user = await signedIn();
      await enrol(user);
      extraSession(user.userId);
      expect(sessionCount(user.userId)).toBeGreaterThanOrEqual(2);
      const admin = adminSession('root');
      expect((await post(admin, `/api/admin/users/${user.userId}/totp/reset`)).statusCode).toBe(200);
      expect(sessionCount(user.userId)).toBe(0);
      expect(sessionCount(admin.userId)).toBe(1);
    });
  });
});
