import dns from 'node:dns';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import {
  AuthCompleteResponseSchema,
  AuthStartResponseSchema,
  PlexPinStartResponseSchema,
  RecoveryCodesResponseSchema,
  TotpSetupResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { listUserIdentities, openDatabase, previewIdentityUser, type IdentitySignInPolicy } from '../db/index.js';
import { AUTH_PENDING_COOKIE_NAME, MFA_TICKET_COOKIE_NAME, PLEX_PIN_COOKIE_NAME } from '../routes/auth.js';
import { REAUTH_REQUIRED_CODE } from '../routes/totp.js';
import { SESSION_COOKIE_NAME } from '../security/sessions.js';
import { base32Decode, totpAt } from '../security/totp.js';
import {
  createMfaTicketStore,
  createOidcClient,
  createPendingStore,
  OidcUpstreamError,
  type AuthIdentity,
  type AuthProviderAdapter,
} from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const START = Date.UTC(2026, 11, 23, 12, 0, 0);
const TEST_SECRET = 'test-session-secret-0123456789abcdef';

function stubPlex(options: { readonly pending?: boolean } = {}): PlexAuthClient {
  let pinCounter = 100;
  return {
    createPin: async () => {
      pinCounter += 1;
      return {
        pinId: pinCounter,
        code: `PIN${pinCounter}`,
        authUrl: `https://app.plex.tv/auth#?pin=${pinCounter}`,
      };
    },
    checkPin: async () => ({ authToken: options.pending ? null : 'user-token' }),
    getPlexUser: async () => ({
      plexUserId: '1001',
      username: 'plexer',
      email: 'plexer@example.com',
      thumb: null,
    }),
    verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
    listDirectoryUsers: async () => [],
  };
}

function cookieOf(res: LightMyRequestResponse, name: string): string | undefined {
  return res.cookies.find((c) => c.name === name)?.value;
}

describe('auth lows and poll limits', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
  });

  async function makeApp(opts: {
    readonly plexPending?: boolean;
    readonly authProviders?: readonly AuthProviderAdapter[];
  } = {}): Promise<{ app: FastifyInstance; db: Database.Database }> {
    const db = openDatabase(':memory:');
    const app = await buildApp({
      config: loadConfig({
        NODE_ENV: 'test',
        COOKIE_SECURE: 'false',
        SESSION_SECRET: TEST_SECRET,
        PLEX_SERVER_URL: 'http://plex.local:32400',
        PLEX_SERVER_TOKEN: 'server-token',
      }),
      db,
      plexAuth: stubPlex({ pending: opts.plexPending ?? false }),
      authProviders: opts.authProviders ?? [],
      logger: false,
      startBackgroundWorkers: false,
    });
    cleanups.push(async () => {
      await app.close();
      db.close();
    });
    return { app, db };
  }

  describe('poll route rate limits', () => {
    it('allows more than 180 polls on /api/auth/:provider/complete and /api/auth/plex/poll', async () => {
      let refSeq = 0;
      const codeProvider: AuthProviderAdapter = {
        id: 'fake-code',
        label: 'Fake Code',
        kind: 'code',
        isConfigured: () => true,
        signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
        async start() {
          refSeq += 1;
          return {
            clientRef: `ref-${refSeq}`,
            secret: `sec-${refSeq}`,
            publicData: { code: '123456', expiresInSeconds: 300 },
          };
        },
        async complete() {
          return { status: 'pending' };
        },
      };

      const { app } = await makeApp({ plexPending: true, authProviders: [codeProvider] });

      const started = await app.inject({
        method: 'POST',
        url: '/api/auth/fake-code/start',
        remoteAddress: '203.0.113.10',
      });
      expect(started.statusCode).toBe(200);
      const { clientRef } = AuthStartResponseSchema.parse(started.json());
      const pendingNonce = cookieOf(started, AUTH_PENDING_COOKIE_NAME) ?? '';

      for (let i = 0; i < 200; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/fake-code/complete',
          remoteAddress: '203.0.113.10',
          cookies: { [AUTH_PENDING_COOKIE_NAME]: pendingNonce },
          payload: { clientRef },
        });
        expect(res.statusCode).toBe(200);
        expect(AuthCompleteResponseSchema.parse(res.json())).toEqual({ status: 'pending' });
      }

      const pinStart = await app.inject({
        method: 'POST',
        url: '/api/auth/plex/pin',
        remoteAddress: '203.0.113.11',
      });
      expect(pinStart.statusCode).toBe(200);
      const { pinId } = PlexPinStartResponseSchema.parse(pinStart.json());
      const plexNonce = cookieOf(pinStart, PLEX_PIN_COOKIE_NAME) ?? '';

      for (let i = 0; i < 200; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/plex/poll',
          remoteAddress: '203.0.113.11',
          cookies: { [PLEX_PIN_COOKIE_NAME]: plexNonce },
          payload: { pinId },
        });
        expect(res.statusCode).toBe(200);
        expect(AuthCompleteResponseSchema.parse(res.json())).toEqual({ status: 'pending' });
      }
    });
  });

  describe('L2 — link identities only after second factor', () => {
    it('does not persist a verified-email identity link before TOTP verification and persists it after verify', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(START);

      const primaryPolicy: IdentitySignInPolicy = { matchByVerifiedEmail: false, autoRegister: true };
      const secondaryPolicy: IdentitySignInPolicy = { matchByVerifiedEmail: true, autoRegister: true };
      const primaryIdentity: AuthIdentity = {
        provider: 'primary-idp',
        externalId: 'primary-1',
        username: 'dana',
        email: 'dana@example.com',
        emailVerified: true,
        thumb: null,
        role: 'user',
      };
      const secondaryIdentity: AuthIdentity = {
        provider: 'secondary-idp',
        externalId: 'sec-99',
        username: 'dana-alt',
        email: 'dana@example.com',
        emailVerified: true,
        thumb: null,
        role: 'user',
      };

      const primaryProvider: AuthProviderAdapter = {
        id: 'primary-idp',
        label: 'Primary',
        kind: 'credentials',
        isConfigured: () => true,
        signInPolicy: () => primaryPolicy,
        async verifyCredentials() {
          return { status: 'ok', identity: primaryIdentity };
        },
      };
      const secondaryProvider: AuthProviderAdapter = {
        id: 'secondary-idp',
        label: 'Secondary',
        kind: 'credentials',
        isConfigured: () => true,
        signInPolicy: () => secondaryPolicy,
        async verifyCredentials() {
          return { status: 'ok', identity: secondaryIdentity };
        },
      };

      const { app, db } = await makeApp({ authProviders: [primaryProvider, secondaryProvider] });

      // 1. Primary user signs in and enrols TOTP.
      const signInRes = await app.inject({
        method: 'POST',
        url: '/api/auth/primary-idp/credentials',
        payload: { username: 'dana', password: 'pw' },
      });
      expect(signInRes.statusCode).toBe(200);
      const signed = AuthCompleteResponseSchema.parse(signInRes.json());
      if (signed.status !== 'authenticated') throw new Error('expected authenticated');
      const sessionCookie = `${SESSION_COOKIE_NAME}=${cookieOf(signInRes, SESSION_COOKIE_NAME) ?? ''}`;

      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/account/totp/setup',
        headers: { cookie: sessionCookie, 'x-csrf-token': signed.csrfToken },
      });
      expect(setupRes.statusCode).toBe(200);
      const { secretBase32 } = TotpSetupResponseSchema.parse(setupRes.json());
      const secret = base32Decode(secretBase32);
      if (!secret) throw new Error('invalid secret');

      const confirmRes = await app.inject({
        method: 'POST',
        url: '/api/account/totp/confirm',
        headers: { cookie: sessionCookie, 'x-csrf-token': signed.csrfToken },
        payload: { code: totpAt(secret, Date.now()) },
      });
      expect(confirmRes.statusCode).toBe(200);
      vi.setSystemTime(Date.now() + 30_000);

      // Read-only preview sees an email match without mutating user_auth_identities.
      expect(previewIdentityUser(db, secondaryIdentity, secondaryPolicy)).toEqual({
        status: 'ok',
        userId: signed.user.id,
        linked: 'email',
      });
      expect(listUserIdentities(db, signed.user.id)).toEqual([
        { provider: 'primary-idp', externalId: 'primary-1', email: 'dana@example.com' },
      ]);

      // 2. Secondary provider signs in matching by verified email -> MFA step-up required.
      const firstAttempt = await app.inject({
        method: 'POST',
        url: '/api/auth/secondary-idp/credentials',
        payload: { username: 'dana-alt', password: 'pw' },
      });
      expect(firstAttempt.statusCode).toBe(200);
      expect(AuthCompleteResponseSchema.parse(firstAttempt.json())).toEqual({ status: 'mfa_required' });
      expect(cookieOf(firstAttempt, SESSION_COOKIE_NAME)).toBeUndefined();
      const ticket = cookieOf(firstAttempt, MFA_TICKET_COOKIE_NAME) ?? '';
      expect(ticket.length).toBeGreaterThan(0);

      // Critical L2 invariant: no secondary identity row is persisted while MFA is unverified.
      expect(listUserIdentities(db, signed.user.id)).toEqual([
        { provider: 'primary-idp', externalId: 'primary-1', email: 'dana@example.com' },
      ]);

      // Failed TOTP attempt also leaves no identity row linked.
      const badVerify = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/verify',
        cookies: { [MFA_TICKET_COOKIE_NAME]: ticket },
        payload: { code: '000000' },
      });
      expect(badVerify.statusCode).toBe(401);
      expect(listUserIdentities(db, signed.user.id)).toEqual([
        { provider: 'primary-idp', externalId: 'primary-1', email: 'dana@example.com' },
      ]);

      // 3. Valid TOTP code completes sign-in AND persists the secondary identity link.
      const goodVerify = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/verify',
        cookies: { [MFA_TICKET_COOKIE_NAME]: ticket },
        payload: { code: totpAt(secret, Date.now()) },
      });
      expect(goodVerify.statusCode).toBe(200);
      const verified = AuthCompleteResponseSchema.parse(goodVerify.json());
      expect(verified.status).toBe('authenticated');
      if (verified.status === 'authenticated') {
        expect(verified.user.id).toBe(signed.user.id);
      }
      expect(cookieOf(goodVerify, SESSION_COOKIE_NAME)).toBeTruthy();
      expect(listUserIdentities(db, signed.user.id)).toEqual([
        { provider: 'primary-idp', externalId: 'primary-1', email: 'dana@example.com' },
        { provider: 'secondary-idp', externalId: 'sec-99', email: 'dana@example.com' },
      ]);
    });
  });

  describe('L4 — per-IP caps prevent cross-client eviction floods', () => {
    it('30 starts from one IP do not evict another IP pending entry or MFA ticket', () => {
      const pending = createPendingStore({ maxEntries: 25, maxEntriesPerClient: 20 });
      const victimNonce = pending.put('plex', 'victim-ref', 'victim-secret', '198.51.100.2');

      const attackerNonces: string[] = [];
      for (let i = 0; i < 30; i += 1) {
        attackerNonces.push(pending.put('plex', `att-${i}`, `sec-${i}`, '198.51.100.1'));
      }

      // Victim's entry is untouched.
      expect(pending.claim('plex', 'victim-ref', victimNonce)).toEqual({
        status: 'ok',
        secret: 'victim-secret',
      });
      // Attacker's oldest 10 entries were evicted; the newest 20 remain.
      expect(pending.claim('plex', 'att-0', attackerNonces[0])).toEqual({ status: 'invalid' });
      expect(pending.claim('plex', 'att-9', attackerNonces[9])).toEqual({ status: 'invalid' });
      expect(pending.claim('plex', 'att-10', attackerNonces[10])).toEqual({
        status: 'ok',
        secret: 'sec-10',
      });
      expect(pending.claim('plex', 'att-29', attackerNonces[29])).toEqual({
        status: 'ok',
        secret: 'sec-29',
      });

      const tickets = createMfaTicketStore({ maxEntries: 25, maxEntriesPerClient: 20 });
      const victimTicket = tickets.issue(42, 'plex', { clientKey: '198.51.100.2' });

      const attackerTickets: string[] = [];
      for (let i = 0; i < 30; i += 1) {
        attackerTickets.push(tickets.issue(99, 'plex', { clientKey: '198.51.100.1' }));
      }

      expect(tickets.peek(victimTicket)).toEqual({ status: 'ok', userId: 42, provider: 'plex' });
      expect(tickets.peek(attackerTickets[0])).toEqual({ status: 'invalid' });
      expect(tickets.peek(attackerTickets[9])).toEqual({ status: 'invalid' });
      expect(tickets.peek(attackerTickets[10])).toEqual({ status: 'ok', userId: 99, provider: 'plex' });
      expect(tickets.peek(attackerTickets[29])).toEqual({ status: 'ok', userId: 99, provider: 'plex' });
    });
  });

  describe('L5 — OIDC DNS rebinding guard', () => {
    it('rejects discovery when host resolves to private, CGNAT, link-local, ULA, or loopback IP', async () => {
      const fetchMock = vi.fn<typeof fetch>();
      const client = createOidcClient({
        fetchImpl: fetchMock,
        logger: { warn: () => undefined },
      });

      const blockedAddresses: readonly { address: string; family: number }[][] = [
        [{ address: '10.0.0.5', family: 4 }],
        [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }],
        [{ address: '169.254.169.254', family: 4 }],
        [{ address: '100.64.0.1', family: 4 }],
        [{ address: '127.0.0.1', family: 4 }],
        [{ address: 'fc00::1', family: 6 }],
        [{ address: 'fe80::1', family: 6 }],
      ];

      for (const addresses of blockedAddresses) {
        vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce(
          addresses as unknown as Awaited<ReturnType<typeof dns.promises.lookup>>,
        );
        await expect(client.discover('https://idp.example', true)).rejects.toThrow(OidcUpstreamError);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('allows discovery when host resolves to a public IP', async () => {
      vi.spyOn(dns.promises, 'lookup').mockResolvedValueOnce(
        [{ address: '93.184.216.34', family: 4 }] as unknown as Awaited<
          ReturnType<typeof dns.promises.lookup>
        >,
      );
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            issuer: 'https://idp.example',
            authorization_endpoint: 'https://idp.example/authorize',
            token_endpoint: 'https://idp.example/token',
            jwks_uri: 'https://idp.example/jwks',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const client = createOidcClient({
        fetchImpl: fetchMock,
        logger: { warn: () => undefined },
      });

      const disco = await client.discover('https://idp.example', true);
      expect(disco.issuer).toBe('https://idp.example');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('still allows loopback issuers in test mode and rejects them when allowLoopback is false', async () => {
      let issuer = '';
      const server: Server = createServer((req, res) => {
        if (req.url === '/.well-known/openid-configuration') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              issuer,
              authorization_endpoint: `${issuer}/authorize`,
              token_endpoint: `${issuer}/token`,
              jwks_uri: `${issuer}/jwks`,
            }),
          );
          return;
        }
        res.writeHead(404).end();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
      issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      const testClient = createOidcClient({ logger: { warn: () => undefined } });
      const disco = await testClient.discover(issuer, true);
      expect(disco.issuer).toBe(issuer);

      const prodClient = createOidcClient({
        allowLoopback: false,
        logger: { warn: () => undefined },
      });
      await expect(prodClient.discover(issuer, true)).rejects.toThrow(OidcUpstreamError);
    });
  });

  describe('L7 — TOTP setup and confirm require a recent sign-in', () => {
    it('rejects setup and confirm with 403 reauth_required on a 20-minute-old session and allows a fresh session', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(START);

      const provider: AuthProviderAdapter = {
        id: 'fake-pw',
        label: 'Fake PW',
        kind: 'credentials',
        isConfigured: () => true,
        signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
        async verifyCredentials({ username }) {
          return {
            status: 'ok',
            identity: {
              provider: 'fake-pw',
              externalId: `pw-${username}`,
              username,
              email: `${username}@example.com`,
              emailVerified: true,
              thumb: null,
              role: 'user',
            },
          };
        },
      };

      const { app } = await makeApp({ authProviders: [provider] });

      const signIn = async (): Promise<{ cookie: string; csrf: string }> => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/fake-pw/credentials',
          payload: { username: 'alice', password: 'pw' },
        });
        expect(res.statusCode).toBe(200);
        const body = AuthCompleteResponseSchema.parse(res.json());
        if (body.status !== 'authenticated') throw new Error('expected authenticated');
        return {
          cookie: `${SESSION_COOKIE_NAME}=${cookieOf(res, SESSION_COOKIE_NAME) ?? ''}`,
          csrf: body.csrfToken,
        };
      };

      const stale = await signIn();
      // Start setup while fresh so we can also verify /confirm rejects after 20 minutes.
      const freshSetup = await app.inject({
        method: 'POST',
        url: '/api/account/totp/setup',
        headers: { cookie: stale.cookie, 'x-csrf-token': stale.csrf },
      });
      expect(freshSetup.statusCode).toBe(200);
      const { secretBase32 } = TotpSetupResponseSchema.parse(freshSetup.json());
      const secret = base32Decode(secretBase32);
      if (!secret) throw new Error('bad secret');

      // Age the session to 20 minutes.
      vi.setSystemTime(Date.now() + 20 * 60 * 1000);

      const staleSetup = await app.inject({
        method: 'POST',
        url: '/api/account/totp/setup',
        headers: { cookie: stale.cookie, 'x-csrf-token': stale.csrf },
      });
      expect(staleSetup.statusCode).toBe(403);
      expect(staleSetup.json()).toEqual({
        code: REAUTH_REQUIRED_CODE,
        error: 'Sign in again to change security settings.',
      });

      const staleConfirm = await app.inject({
        method: 'POST',
        url: '/api/account/totp/confirm',
        headers: { cookie: stale.cookie, 'x-csrf-token': stale.csrf },
        payload: { code: totpAt(secret, Date.now()) },
      });
      expect(staleConfirm.statusCode).toBe(403);
      expect(staleConfirm.json()).toEqual({
        code: REAUTH_REQUIRED_CODE,
        error: 'Sign in again to change security settings.',
      });

      // Fresh sign-in succeeds for both setup and confirm.
      const fresh = await signIn();
      const okSetup = await app.inject({
        method: 'POST',
        url: '/api/account/totp/setup',
        headers: { cookie: fresh.cookie, 'x-csrf-token': fresh.csrf },
      });
      expect(okSetup.statusCode).toBe(200);
      const freshSecret = base32Decode(TotpSetupResponseSchema.parse(okSetup.json()).secretBase32);
      if (!freshSecret) throw new Error('bad secret');

      const okConfirm = await app.inject({
        method: 'POST',
        url: '/api/account/totp/confirm',
        headers: { cookie: fresh.cookie, 'x-csrf-token': fresh.csrf },
        payload: { code: totpAt(freshSecret, Date.now()) },
      });
      expect(okConfirm.statusCode).toBe(200);
      expect(RecoveryCodesResponseSchema.parse(okConfirm.json()).recoveryCodes.length).toBeGreaterThan(0);
    });
  });
});
