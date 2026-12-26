import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  PlexPinPollResponseSchema,
  PlexPinStartResponseSchema,
  TotpSetupResponseSchema,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { MFA_TICKET_COOKIE_NAME, PLEX_PIN_COOKIE_NAME } from '../routes/auth.js';
import { CSRF_HEADER_NAME, createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { base32Decode, totpAt } from '../security/totp.js';
import { createPlexAuthProvider } from '../services/auth/plexProvider.js';
import type { PlexAuthClient } from '../services/plexAuth.js';
import { createPlexUserTokenStore } from '../services/plexUserTokens/index.js';

const START = Date.UTC(2026, 11, 23, 12, 0, 0);
const SESSION_SECRET = 'test-session-secret-0123456789abcdef';
const USER_TOKEN = 'user-token';

interface TokenTableRow {
  readonly user_id: number;
  readonly plex_user_id: string;
  readonly sealed_token: string;
  readonly updated_at: string;
}

function stubPlex(overrides: Partial<PlexAuthClient> = {}): PlexAuthClient {
  return {
    createPin: async () => ({ pinId: 55, code: 'ABCD', authUrl: 'https://app.plex.tv/auth#?code=ABCD' }),
    checkPin: async () => ({ authToken: USER_TOKEN }),
    getPlexUser: async () => ({ plexUserId: '1001', username: 'plexer', email: null, thumb: null }),
    verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
    listDirectoryUsers: async () => [],
    ...overrides,
  };
}

function cookieOf(res: LightMyRequestResponse, name: string): string | undefined {
  return res.cookies.find((c) => c.name === name)?.value;
}

function listTokenRows(db: Database.Database): TokenTableRow[] {
  return db
    .prepare('SELECT user_id, plex_user_id, sealed_token, updated_at FROM plex_user_tokens')
    .all() as TokenTableRow[];
}

describe('plex user tokens', () => {
  let db: Database.Database;
  let app: FastifyInstance | null;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    db = openDatabase(':memory:');
    app = null;
  });

  afterEach(async () => {
    vi.useRealTimers();
    if (app) {
      await app.close();
      app = null;
    }
    db.close();
  });

  async function createTestApp(plexAuth: PlexAuthClient): Promise<FastifyInstance> {
    const instance = await buildApp({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SESSION_SECRET,
        PLEX_SERVER_URL: 'http://plex.local:32400',
        PLEX_SERVER_TOKEN: 'server-token',
      }),
      db,
      plexAuth,
      logger: false,
      startBackgroundWorkers: false,
    });
    app = instance;
    return instance;
  }

  async function doPlexSignIn(instance: FastifyInstance): Promise<{
    readonly pinRes: LightMyRequestResponse;
    readonly pollRes: LightMyRequestResponse;
  }> {
    const pinRes = await instance.inject({ method: 'POST', url: '/api/auth/plex/pin' });
    const { pinId } = PlexPinStartResponseSchema.parse(pinRes.json());
    const pollRes = await instance.inject({
      method: 'POST',
      url: '/api/auth/plex/poll',
      headers: { cookie: `${PLEX_PIN_COOKIE_NAME}=${cookieOf(pinRes, PLEX_PIN_COOKIE_NAME) ?? ''}` },
      payload: { pinId },
    });
    return { pinRes, pollRes };
  }

  it('persists the Plex user token sealed at rest after a completed sign-in and never exposes it in responses or logs', async () => {
    const instance = await createTestApp(stubPlex());
    const warnSpy = vi.spyOn(instance.log, 'warn');
    const infoSpy = vi.spyOn(instance.log, 'info');
    const errorSpy = vi.spyOn(instance.log, 'error');
    const debugSpy = vi.spyOn(instance.log, 'debug');

    const { pinRes, pollRes } = await doPlexSignIn(instance);
    expect(pinRes.statusCode).toBe(200);
    expect(pollRes.statusCode).toBe(200);
    expect(JSON.stringify(pinRes.json())).not.toContain(USER_TOKEN);
    expect(JSON.stringify(pollRes.json())).not.toContain(USER_TOKEN);

    const pollBody = PlexPinPollResponseSchema.parse(pollRes.json());
    if (pollBody.status !== 'authenticated') throw new Error(`expected authenticated, got ${pollBody.status}`);

    const sessionCookie = `${SESSION_COOKIE_NAME}=${cookieOf(pollRes, SESSION_COOKIE_NAME) ?? ''}`;
    const meRes = await instance.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: sessionCookie },
    });
    expect(meRes.statusCode).toBe(200);
    expect(JSON.stringify(meRes.json())).not.toContain(USER_TOKEN);

    const rows = listTokenRows(db);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.user_id).toBe(pollBody.user.id);
    expect(row?.plex_user_id).toBe('1001');
    expect(row?.sealed_token).not.toContain(USER_TOKEN);

    const spyLogger = { warn: vi.fn() };
    const store = createPlexUserTokenStore({ sessionSecret: SESSION_SECRET, logger: spyLogger });
    expect(store.get(db, pollBody.user)).toBe(USER_TOKEN);
    expect(store.has(db, pollBody.user)).toBe(true);

    for (const spy of [warnSpy, infoSpy, errorSpy, debugSpy, spyLogger.warn]) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(USER_TOKEN);
      }
    }
  });

  it('does not stash or persist a token when verifyServerAccess denies the user', async () => {
    const deniedPlex = stubPlex({
      verifyServerAccess: async () => ({ allowed: false }),
    });
    const instance = await createTestApp(deniedPlex);

    const { pollRes } = await doPlexSignIn(instance);
    expect(pollRes.statusCode).toBe(403);
    expect(JSON.stringify(pollRes.json())).not.toContain(USER_TOKEN);
    expect(listTokenRows(db)).toHaveLength(0);

    // Direct provider verification: a denied complete() must not stash any pending token for later commitPending().
    const spyLogger = { warn: vi.fn() };
    const store = createPlexUserTokenStore({ sessionSecret: SESSION_SECRET, logger: spyLogger });
    const provider = createPlexAuthProvider(deniedPlex, () => true, { tokens: store });
    const result = await provider.complete?.({ clientRef: '55', secret: 'ABCD', input: {} });
    expect(result?.status).toBe('denied');

    const user = upsertUser(db, {
      plexUserId: '1001',
      username: 'plexer',
      email: null,
      thumb: null,
      role: 'user',
    });
    store.commitPending(db, user);
    expect(listTokenRows(db)).toHaveLength(0);
    expect(store.get(db, user)).toBeNull();
  });

  it('waits until TOTP verification succeeds before persisting the token for a TOTP-enabled user', async () => {
    let issuedToken = 'initial-token';
    const instance = await createTestApp(
      stubPlex({
        checkPin: async () => ({ authToken: issuedToken }),
      }),
    );

    // Initial sign-in so we can enrol TOTP on this Plex user.
    const first = await doPlexSignIn(instance);
    const firstBody = PlexPinPollResponseSchema.parse(first.pollRes.json());
    if (firstBody.status !== 'authenticated') throw new Error('expected initial authenticated session');

    const cookie = `${SESSION_COOKIE_NAME}=${cookieOf(first.pollRes, SESSION_COOKIE_NAME) ?? ''}`;
    const csrf = firstBody.csrfToken;
    const setupRes = await instance.inject({
      method: 'POST',
      url: '/api/account/totp/setup',
      headers: { cookie, 'x-csrf-token': csrf },
    });
    expect(setupRes.statusCode).toBe(200);
    const { secretBase32 } = TotpSetupResponseSchema.parse(setupRes.json());
    const secret = base32Decode(secretBase32);
    if (!secret) throw new Error('bad totp secret');

    const confirmRes = await instance.inject({
      method: 'POST',
      url: '/api/account/totp/confirm',
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { code: totpAt(secret, Date.now()) },
    });
    expect(confirmRes.statusCode).toBe(200);
    vi.setSystemTime(Date.now() + 30_000);

    // Clear the token row from the initial sign-in so we can assert no row exists while MFA is pending.
    db.prepare('DELETE FROM plex_user_tokens WHERE user_id = ?').run(firstBody.user.id);
    expect(listTokenRows(db)).toHaveLength(0);

    // Second Plex sign-in hits mfa_required; token must NOT be persisted yet.
    issuedToken = USER_TOKEN;
    const second = await doPlexSignIn(instance);
    expect(second.pollRes.statusCode).toBe(200);
    expect(PlexPinPollResponseSchema.parse(second.pollRes.json())).toEqual({ status: 'mfa_required' });
    expect(JSON.stringify(second.pollRes.json())).not.toContain(USER_TOKEN);
    expect(listTokenRows(db)).toHaveLength(0);

    // Complete TOTP verification; now the token must be persisted.
    const ticket = cookieOf(second.pollRes, MFA_TICKET_COOKIE_NAME) ?? '';
    const verifyRes = await instance.inject({
      method: 'POST',
      url: '/api/auth/mfa/verify',
      headers: { cookie: `${MFA_TICKET_COOKIE_NAME}=${ticket}` },
      payload: { code: totpAt(secret, Date.now()) },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(JSON.stringify(verifyRes.json())).not.toContain(USER_TOKEN);

    const rows = listTokenRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sealed_token).not.toContain(USER_TOKEN);

    const store = createPlexUserTokenStore({ sessionSecret: SESSION_SECRET, logger: { warn: vi.fn() } });
    expect(store.get(db, firstBody.user)).toBe(USER_TOKEN);
  });

  it('returns null, deletes the row, and logs a warning when SESSION_SECRET has rotated', () => {
    const user = upsertUser(db, {
      plexUserId: '1001',
      username: 'plexer',
      email: null,
      thumb: null,
      role: 'user',
    });

    const originalLogger = { warn: vi.fn() };
    const originalStore = createPlexUserTokenStore({
      sessionSecret: SESSION_SECRET,
      logger: originalLogger,
    });
    originalStore.stashPending('1001', USER_TOKEN);
    originalStore.commitPending(db, user);
    expect(listTokenRows(db)).toHaveLength(1);

    const rotatedLogger = { warn: vi.fn() };
    const rotatedStore = createPlexUserTokenStore({
      sessionSecret: 'a-completely-different-rotated-session-secret',
      logger: rotatedLogger,
    });
    expect(rotatedStore.get(db, user)).toBeNull();
    expect(listTokenRows(db)).toHaveLength(0);
    expect(rotatedLogger.warn).toHaveBeenCalledTimes(1);
    expect(rotatedLogger.warn).toHaveBeenCalledWith(
      { userId: user.id, reason: 'unreadable' },
      expect.any(String),
    );
    expect(JSON.stringify(rotatedLogger.warn.mock.calls)).not.toContain(USER_TOKEN);
  });

  it('returns null and deletes the row when stored plex_user_id differs from user.plexUserId', () => {
    const user = upsertUser(db, {
      plexUserId: '1001',
      username: 'plexer',
      email: null,
      thumb: null,
      role: 'user',
    });
    const store = createPlexUserTokenStore({ sessionSecret: SESSION_SECRET, logger: { warn: vi.fn() } });
    store.stashPending('1001', USER_TOKEN);
    store.commitPending(db, user);
    expect(listTokenRows(db)).toHaveLength(1);

    const mismatchedUser: AuthUser = { ...user, plexUserId: '9999' };
    expect(store.get(db, mismatchedUser)).toBeNull();
    expect(listTokenRows(db)).toHaveLength(0);
  });

  it('drops expired pending tokens when now advances past pendingTtlMs', () => {
    const user = upsertUser(db, {
      plexUserId: '1001',
      username: 'plexer',
      email: null,
      thumb: null,
      role: 'user',
    });
    let currentTime = START;
    const store = createPlexUserTokenStore({
      sessionSecret: SESSION_SECRET,
      logger: { warn: vi.fn() },
      now: () => new Date(currentTime),
      pendingTtlMs: 60_000,
    });

    store.stashPending('1001', USER_TOKEN);
    currentTime += 60_001;
    store.commitPending(db, user);

    expect(listTokenRows(db)).toHaveLength(0);
    expect(store.get(db, user)).toBeNull();
  });

  it('cascades deletion of the token row when the user is deleted and supports explicit remove', () => {
    const userA = upsertUser(db, {
      plexUserId: '1001',
      username: 'plexer-a',
      email: null,
      thumb: null,
      role: 'user',
    });
    const userB = upsertUser(db, {
      plexUserId: '1002',
      username: 'plexer-b',
      email: null,
      thumb: null,
      role: 'user',
    });
    const store = createPlexUserTokenStore({ sessionSecret: SESSION_SECRET, logger: { warn: vi.fn() } });

    store.stashPending('1001', USER_TOKEN);
    store.commitPending(db, userA);
    store.stashPending('1002', 'other-token');
    store.commitPending(db, userB);
    expect(listTokenRows(db)).toHaveLength(2);

    // Explicit remove deletes only userB's row.
    store.remove(db, userB.id);
    expect(store.has(db, userB)).toBe(false);
    expect(listTokenRows(db)).toHaveLength(1);

    // Deleting userA cascades the remaining row away.
    db.prepare('DELETE FROM users WHERE id = ?').run(userA.id);
    expect(listTokenRows(db)).toHaveLength(0);
  });

  it('get deletes any stored row when user.plexUserId is null', () => {
    const user = upsertUser(db, {
      plexUserId: '1001',
      username: 'plexer',
      email: null,
      thumb: null,
      role: 'user',
    });
    const store = createPlexUserTokenStore({ sessionSecret: SESSION_SECRET, logger: { warn: vi.fn() } });
    store.stashPending('1001', USER_TOKEN);
    store.commitPending(db, user);
    expect(listTokenRows(db)).toHaveLength(1);

    const unlinkedUser: AuthUser = { ...user, plexUserId: null };
    expect(store.get(db, unlinkedUser)).toBeNull();
    expect(listTokenRows(db)).toHaveLength(0);
  });

  it('expires pending entries after the default 5-minute TTL', () => {
    const user = upsertUser(db, {
      plexUserId: '1001',
      username: 'plexer',
      email: null,
      thumb: null,
      role: 'user',
    });
    let currentTime = START;
    const store = createPlexUserTokenStore({
      sessionSecret: SESSION_SECRET,
      logger: { warn: vi.fn() },
      now: () => new Date(currentTime),
    });

    store.stashPending('1001', USER_TOKEN);
    currentTime += 4 * 60 * 1000 + 59_000;
    store.commitPending(db, user);
    expect(store.get(db, user)).toBe(USER_TOKEN);

    store.remove(db, user.id);
    store.stashPending('1001', USER_TOKEN);
    currentTime += 5 * 60 * 1000;
    store.commitPending(db, user);
    expect(listTokenRows(db)).toHaveLength(0);
    expect(store.get(db, user)).toBeNull();
  });

  it('POST /api/auth/logout-all deletes the user stored Plex token', async () => {
    const instance = await createTestApp(stubPlex());
    const { pollRes } = await doPlexSignIn(instance);
    const pollBody = PlexPinPollResponseSchema.parse(pollRes.json());
    if (pollBody.status !== 'authenticated') throw new Error(`expected authenticated, got ${pollBody.status}`);
    expect(listTokenRows(db)).toHaveLength(1);

    const sessionCookie = `${SESSION_COOKIE_NAME}=${cookieOf(pollRes, SESSION_COOKIE_NAME) ?? ''}`;
    const res = await instance.inject({
      method: 'POST',
      url: '/api/auth/logout-all',
      headers: {
        cookie: sessionCookie,
        [CSRF_HEADER_NAME]: pollBody.csrfToken,
      },
    });
    expect(res.statusCode).toBe(200);
    expect(listTokenRows(db)).toHaveLength(0);
  });

  it('POST /api/admin/users/:id/revoke-sessions deletes the target user stored Plex token', async () => {
    const instance = await createTestApp(stubPlex());
    const { pollRes } = await doPlexSignIn(instance);
    const pollBody = PlexPinPollResponseSchema.parse(pollRes.json());
    if (pollBody.status !== 'authenticated') throw new Error(`expected authenticated, got ${pollBody.status}`);
    expect(listTokenRows(db)).toHaveLength(1);

    const admin = upsertUser(db, {
      plexUserId: 'admin-9999',
      username: 'admin',
      email: null,
      thumb: null,
      role: 'admin',
    });
    const adminSession = createSession(db, { userId: admin.id, ttlDays: 7 }, SESSION_SECRET);

    const res = await instance.inject({
      method: 'POST',
      url: `/api/admin/users/${pollBody.user.id}/revoke-sessions`,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${adminSession.rawToken}`,
        [CSRF_HEADER_NAME]: adminSession.csrfToken,
      },
    });
    expect(res.statusCode).toBe(200);
    expect(listTokenRows(db)).toHaveLength(0);
  });
});
