import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import {
  AdminOidcConfigSchema,
  AuthMeResponseSchema,
  AuthProvidersResponseSchema,
  OidcDiscoveryTestResponseSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, resolveIdentityUser, upsertUser } from '../db/index.js';
import { AUTH_PENDING_COOKIE_NAME, MFA_TICKET_COOKIE_NAME } from '../routes/auth.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import { openSecret, sealSecret } from '../security/secretBox.js';
import { base32Decode, totpAt } from '../security/totp.js';
import { createTotpService } from '../services/totp/index.js';
import { createOidcClient, extractGroups, oidcExternalId } from '../services/auth/index.js';
import type { AuthProviderAdapter } from '../services/auth/index.js';
import type { PlexAuthClient } from '../services/plexAuth.js';

const CLIENT_ID = 'homelobby-client';
const CLIENT_SECRET = 'super-secret-client-value';

interface KeyEntry {
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly publicJwk: JWK;
}

async function makeKey(kid: string): Promise<KeyEntry> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
  return { kid, privateKey, publicJwk };
}

interface IssueOptions {
  readonly claims?: Record<string, unknown>;
  readonly userinfo?: Record<string, unknown>;
  readonly signWith?: KeyEntry;
  readonly iss?: string;
  readonly aud?: string;
  readonly expOffsetSeconds?: number;
  readonly nonce?: string | null;
  readonly sub?: string;
}

interface CodeRecord {
  readonly challenge: string;
  readonly nonce: string;
  readonly options: IssueOptions;
  used: boolean;
}

interface MockIdp {
  readonly issuer: string;
  readonly keys: KeyEntry[];
  discoveryOverrides: Record<string, unknown>;
  readonly tokenCalls: { auth: string | undefined; body: URLSearchParams }[];
  authorize(authUrl: string, options?: IssueOptions): { code: string; state: string };
  close(): Promise<void>;
}

async function startMockIdp(initialKey: KeyEntry): Promise<MockIdp> {
  const keys: KeyEntry[] = [initialKey];
  const codes = new Map<string, CodeRecord>();
  const accessTokens = new Map<string, Record<string, unknown>>();
  const tokenCalls: MockIdp['tokenCalls'] = [];
  let issuer = '';
  const idp: MockIdp = {
    get issuer() {
      return issuer;
    },
    keys,
    discoveryOverrides: {},
    tokenCalls,
    authorize(authUrl, options = {}) {
      const url = new URL(authUrl);
      const code = randomBytes(12).toString('hex');
      codes.set(code, {
        challenge: url.searchParams.get('code_challenge') ?? '',
        nonce: url.searchParams.get('nonce') ?? '',
        options,
        used: false,
      });
      return { code, state: url.searchParams.get('state') ?? '' };
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      let data = '';
      req.on('data', (chunk: Buffer) => {
        data += chunk.toString('utf8');
      });
      req.on('end', () => resolve(data));
    });

  const server: Server = createServer((req, res) => {
    void (async () => {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/.well-known/openid-configuration') {
        return json(res, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          userinfo_endpoint: `${issuer}/userinfo`,
          end_session_endpoint: `${issuer}/logout`,
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
          scopes_supported: ['openid', 'profile', 'email', 'groups'],
          ...idp.discoveryOverrides,
        });
      }
      if (path === '/jwks') {
        return json(res, 200, { keys: keys.map((k) => k.publicJwk) });
      }
      if (path === '/userinfo') {
        const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
        const info = accessTokens.get(bearer);
        return info ? json(res, 200, info) : json(res, 401, { error: 'invalid_token' });
      }
      if (path === '/token' && req.method === 'POST') {
        const body = new URLSearchParams(await readBody(req));
        tokenCalls.push({ auth: req.headers.authorization, body });
        const record = codes.get(body.get('code') ?? '');
        const verifier = body.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
        const expectedBasic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
        if (!record || record.used || record.challenge !== challenge || req.headers.authorization !== expectedBasic) {
          return json(res, 400, { error: 'invalid_grant' });
        }
        record.used = true;
        const o = record.options;
        const signer = o.signWith ?? keys[keys.length - 1]!;
        const sub = o.sub ?? 'user-1';
        const jwt = new SignJWT({
          preferred_username: 'dana',
          ...(o.nonce === null ? {} : { nonce: o.nonce ?? record.nonce }),
          ...o.claims,
        })
          .setProtectedHeader({ alg: 'RS256', kid: signer.kid })
          .setSubject(sub)
          .setIssuer(o.iss ?? issuer)
          .setAudience(o.aud ?? CLIENT_ID)
          .setIssuedAt()
          .setExpirationTime(Math.floor(Date.now() / 1000) + (o.expOffsetSeconds ?? 600));
        const accessToken = randomBytes(8).toString('hex');
        accessTokens.set(accessToken, { sub, ...o.userinfo });
        return json(res, 200, {
          id_token: await jwt.sign(signer.privateKey),
          access_token: accessToken,
          token_type: 'Bearer',
        });
      }
      return json(res, 404, {});
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return idp;
}

function stubPlexAuth(): PlexAuthClient {
  return {
    createPin: async () => ({ pinId: 1, code: 'C', authUrl: 'https://app.plex.tv/auth' }),
    checkPin: async () => ({ authToken: null }),
    getPlexUser: async () => ({ plexUserId: '1', username: 'p', email: null, thumb: null }),
    verifyServerAccess: async () => ({ allowed: true, role: 'user' }),
    listDirectoryUsers: async () => [],
  };
}

const PLEX_ENV = {
  NODE_ENV: 'test',
  COOKIE_SECURE: 'false',
  PLEX_SERVER_URL: 'http://plex.local:32400',
  PLEX_SERVER_TOKEN: 'server-token',
  SESSION_SECRET: 'test-session-secret-0123456789',
} as const;

describe('generic OIDC sign-in', { timeout: 30_000 }, () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;
  let idp: MockIdp | undefined;
  let key: KeyEntry;

  afterEach(async () => {
    vi.restoreAllMocks();
    await app?.close();
    db?.close();
    await idp?.close();
    app = undefined;
    db = undefined;
    idp = undefined;
  });

  interface Harness {
    readonly app: FastifyInstance;
    readonly db: Database.Database;
    readonly idp: MockIdp;
    readonly admin: { readonly cookie: string; readonly csrf: string };
    readonly config: ReturnType<typeof loadConfig>;
  }

  async function setup(
    options: {
      readonly env?: Record<string, string>;
      readonly providers?: readonly AuthProviderAdapter[];
      readonly configure?: Record<string, unknown> | false;
    } = {},
  ): Promise<Harness> {
    key = await makeKey('key-1');
    idp = await startMockIdp(key);
    db = openDatabase(':memory:');
    const config = loadConfig({ ...PLEX_ENV, ...options.env });
    app = await buildApp({
      config,
      db,
      plexAuth: stubPlexAuth(),
      authProviders: options.providers ?? [],
      logger: false,
      startBackgroundWorkers: false,
    });
    const adminUser = upsertUser(db, {
      plexUserId: 'root',
      username: 'root',
      email: null,
      thumb: null,
      role: 'admin',
    });
    const session = createSession(db, { userId: adminUser.id, ttlDays: 7 }, config.sessionSecret);
    const harness: Harness = {
      app,
      db,
      idp,
      admin: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`, csrf: session.csrfToken },
      config,
    };
    if (options.configure !== false) {
      const res = await putConfig(harness, {
        enabled: true,
        label: 'Authentik',
        issuer: idp.issuer,
        clientId: CLIENT_ID,
        clientSecret: CLIENT_SECRET,
        ...options.configure,
      });
      expect(res.statusCode).toBe(200);
    }
    return harness;
  }

  function putConfig(h: Harness, body: Record<string, unknown>): Promise<LightMyRequestResponse> {
    return h.app.inject({
      method: 'PUT',
      url: '/api/admin/auth-providers/oidc',
      headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
      payload: body,
    });
  }

  async function startSignIn(h: Harness): Promise<{ authUrl: string; nonceCookie: string }> {
    const start = await h.app.inject({ method: 'POST', url: '/api/auth/oidc/start' });
    expect(start.statusCode).toBe(200);
    const body = start.json<{ clientRef: string; authUrl: string }>();
    const nonceCookie = start.cookies.find((c) => c.name === AUTH_PENDING_COOKIE_NAME)?.value ?? '';
    expect(new URL(body.authUrl).searchParams.get('state')).toBe(body.clientRef);
    return { authUrl: body.authUrl, nonceCookie };
  }

  function callback(
    h: Harness,
    params: { code: string; state: string },
    nonceCookie: string | null,
  ): Promise<LightMyRequestResponse> {
    return h.app.inject({
      method: 'GET',
      url: `/api/auth/oidc/callback?code=${params.code}&state=${encodeURIComponent(params.state)}`,
      ...(nonceCookie === null ? {} : { cookies: { [AUTH_PENDING_COOKIE_NAME]: nonceCookie } }),
    });
  }

  async function signIn(
    h: Harness,
    options: IssueOptions = {},
  ): Promise<{ res: LightMyRequestResponse; authUrl: string }> {
    const { authUrl, nonceCookie } = await startSignIn(h);
    const issued = h.idp.authorize(authUrl, options);
    return { res: await callback(h, issued, nonceCookie), authUrl };
  }

  async function me(h: Harness, res: LightMyRequestResponse) {
    const token = res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)?.value;
    expect(token).toBeTruthy();
    const meRes = await h.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      cookies: { [SESSION_COOKIE_NAME]: token ?? '' },
    });
    const parsed = AuthMeResponseSchema.parse(meRes.json());
    if (!parsed.authenticated) {
      throw new Error('expected an authenticated session');
    }
    return parsed.user;
  }

  const expectDenied = (res: LightMyRequestResponse, code: string): void => {
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/?auth_error=${code}`);
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)).toBeUndefined();
  };

  describe('happy path', () => {
    it('starts with PKCE S256, state and nonce, then signs a new user in', async () => {
      const h = await setup();
      const providers = AuthProvidersResponseSchema.parse(
        (await h.app.inject({ method: 'GET', url: '/api/auth/providers' })).json(),
      );
      expect(providers.providers).toContainEqual({ id: 'oidc', label: 'Authentik', kind: 'redirect' });

      const { authUrl, nonceCookie } = await startSignIn(h);
      const url = new URL(authUrl);
      expect(url.origin + url.pathname).toBe(`${h.idp.issuer}/authorize`);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(url.searchParams.get('response_type')).toBe('code');
      expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
      expect(url.searchParams.get('nonce')?.length).toBeGreaterThan(20);
      expect(url.searchParams.get('scope')).toBe('openid profile email groups');
      expect(url.searchParams.get('redirect_uri')).toBe(
        new URL('/api/auth/oidc/callback', h.config.appOrigin).toString(),
      );

      const issued = h.idp.authorize(authUrl, {
        claims: { email: 'dana@example.com', email_verified: true, name: 'Dana D' },
        sub: 'sub-123',
      });
      const res = await callback(h, issued, nonceCookie);
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe('/');
      const user = await me(h, res);
      expect(user).toMatchObject({
        authProvider: 'oidc',
        subject: `oidc:${oidcExternalId(h.idp.issuer, 'sub-123')}`,
        username: 'dana',
        email: 'dana@example.com',
        role: 'user',
        plexUserId: null,
      });
      // Token exchange used client_secret_basic and a verifier matching the challenge.
      expect(h.idp.tokenCalls[0]?.auth).toMatch(/^Basic /);
      expect(h.idp.tokenCalls[0]?.body.get('code_verifier')).toBeTruthy();
    });
  });

  describe('authenticator step-up', () => {
    async function enrolOidcUser(h: Harness): Promise<void> {
      const first = await signIn(h, { sub: 'sub-mfa', claims: { preferred_username: 'mfauser' } });
      expect(first.res.headers.location).toBe('/');
      const row = h.db.prepare('SELECT id FROM users WHERE username = ?').get('mfauser') as
        | { id: number }
        | undefined;
      if (!row) throw new Error('oidc user was not created');
      const totp = createTotpService({ db: h.db, sessionSecret: h.config.sessionSecret, issuer: () => 'Home Lobby' });
      const begun = totp.beginSetup(row.id, 'mfauser');
      if (!begun.ok) throw new Error('setup refused');
      const secret = base32Decode(begun.secretBase32);
      if (!secret) throw new Error('bad secret');
      expect(totp.confirmSetup(row.id, totpAt(secret, Date.now())).ok).toBe(true);
    }

    it('skips the authenticator step when provider MFA is trusted and the ID token reports a second factor', async () => {
      const h = await setup();
      await enrolOidcUser(h);
      const again = await signIn(h, {
        sub: 'sub-mfa',
        claims: { preferred_username: 'mfauser', amr: ['pwd', 'OTP'] },
      });
      expect(again.res.headers.location).toBe('/');
      expect(again.res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)).toBeTruthy();
      expect(again.res.cookies.find((c) => c.name === MFA_TICKET_COOKIE_NAME)).toBeUndefined();
    });

    it('asks for the authenticator code when amr only lists a password, or is missing', async () => {
      const h = await setup();
      await enrolOidcUser(h);
      for (const claims of [
        { preferred_username: 'mfauser', amr: ['pwd'] },
        { preferred_username: 'mfauser', amr: 'pwd' },
        { preferred_username: 'mfauser' },
      ]) {
        const again = await signIn(h, { sub: 'sub-mfa', claims });
        expect(again.res.headers.location).toBe('/?mfa=1');
        expect(again.res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)).toBeUndefined();
        expect(again.res.cookies.find((c) => c.name === MFA_TICKET_COOKIE_NAME)?.value).toBeTruthy();
      }
    });

    it('ignores an amr that only the userinfo endpoint reports', async () => {
      const h = await setup();
      await enrolOidcUser(h);
      const again = await signIn(h, {
        sub: 'sub-mfa',
        claims: { preferred_username: 'mfauser' },
        userinfo: { amr: ['mfa'] },
      });
      expect(again.res.headers.location).toBe('/?mfa=1');
    });

    it('trusts an admin-listed acr value, and users without an authenticator are unaffected', async () => {
      const h = await setup({ configure: { mfaAcrValues: ['https://refeds.org/profile/mfa'] } });
      await enrolOidcUser(h);
      const viaAcr = await signIn(h, {
        sub: 'sub-mfa',
        claims: { preferred_username: 'mfauser', acr: 'https://refeds.org/profile/MFA' },
      });
      expect(viaAcr.res.headers.location).toBe('/');
      expect(viaAcr.res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)).toBeTruthy();

      const plain = await signIn(h, { sub: 'sub-plain', claims: { preferred_username: 'plainuser' } });
      expect(plain.res.headers.location).toBe('/');
      expect(plain.res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)).toBeTruthy();
    });

    it('redirects to the code screen instead of creating a session when trust is off', async () => {
      const h = await setup();
      await enrolOidcUser(h);
      const off = await h.app.inject({
        method: 'PUT',
        url: '/api/admin/general',
        headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
        payload: { trustProviderMfa: false },
      });
      expect(off.statusCode).toBe(200);

      const again = await signIn(h, {
        sub: 'sub-mfa',
        claims: { preferred_username: 'mfauser', amr: ['mfa'] },
      });
      expect(again.res.statusCode).toBe(302);
      expect(again.res.headers.location).toBe('/?mfa=1');
      expect(again.res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)).toBeUndefined();
      expect(again.res.cookies.find((c) => c.name === MFA_TICKET_COOKIE_NAME)?.value).toBeTruthy();
    });
  });

  describe('rejections', () => {
    it('rejects a token signed with the wrong key', async () => {
      const h = await setup();
      const rogue = await makeKey('key-1');
      expectDenied((await signIn(h, { signWith: rogue })).res, 'invalid_token');
    });

    it('rejects the wrong issuer, wrong audience and expired tokens', async () => {
      const h = await setup();
      expectDenied((await signIn(h, { iss: 'https://evil.example' })).res, 'invalid_token');
      expectDenied((await signIn(h, { aud: 'someone-else' })).res, 'invalid_token');
      expectDenied((await signIn(h, { expOffsetSeconds: -3600 })).res, 'invalid_token');
    });

    it('rejects a nonce mismatch or missing nonce', async () => {
      const h = await setup();
      expectDenied((await signIn(h, { nonce: 'not-the-nonce-we-sent-0000' })).res, 'invalid_token');
      expectDenied((await signIn(h, { nonce: null })).res, 'invalid_token');
    });

    it('rejects a replayed state', async () => {
      const h = await setup();
      const { authUrl, nonceCookie } = await startSignIn(h);
      const issued = h.idp.authorize(authUrl);
      expect((await callback(h, issued, nonceCookie)).headers.location).toBe('/');
      expectDenied(await callback(h, issued, nonceCookie), 'invalid_session');
    });

    it('rejects a callback without the nonce cookie or with an unknown state', async () => {
      const h = await setup();
      const { authUrl } = await startSignIn(h);
      const issued = h.idp.authorize(authUrl);
      expectDenied(await callback(h, issued, null), 'invalid_session');
      expectDenied(await callback(h, { code: issued.code, state: 'unknown' }, 'whatever'), 'invalid_session');
      expect(h.idp.tokenCalls).toHaveLength(0);
    });

    it('does not honour a state minted for another provider', async () => {
      const fake: AuthProviderAdapter = {
        id: 'fake-sso',
        label: 'Fake SSO',
        kind: 'redirect',
        handlesCallback: true,
        isConfigured: () => true,
        signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
        start: async () => ({ clientRef: 'fake-ref', authUrl: 'https://sso.example.com/a', secret: 's' }),
        complete: async () => ({
          status: 'ok',
          identity: {
            provider: 'fake-sso',
            externalId: 'f-1',
            username: 'Fay',
            email: null,
            emailVerified: false,
            thumb: null,
            role: 'user',
          },
        }),
      };
      const h = await setup({ providers: [fake] });
      const { authUrl, nonceCookie } = await startSignIn(h);
      const issued = h.idp.authorize(authUrl);
      const res = await h.app.inject({
        method: 'GET',
        url: `/api/auth/fake-sso/callback?code=${issued.code}&state=${encodeURIComponent(issued.state)}`,
        cookies: { [AUTH_PENDING_COOKIE_NAME]: nonceCookie },
      });
      expectDenied(res, 'invalid_session');
    });

    it('turns provider errors and a refused code into safe error codes', async () => {
      const h = await setup();
      const { authUrl, nonceCookie } = await startSignIn(h);
      const state = new URL(authUrl).searchParams.get('state') ?? '';
      const denied = await h.app.inject({
        method: 'GET',
        url: `/api/auth/oidc/callback?error=access_denied&state=${encodeURIComponent(state)}`,
        cookies: { [AUTH_PENDING_COOKIE_NAME]: nonceCookie },
      });
      expectDenied(denied, 'access_denied');

      const second = await startSignIn(h);
      const unusedCode = await callback(
        h,
        { code: 'never-issued', state: new URL(second.authUrl).searchParams.get('state') ?? '' },
        second.nonceCookie,
      );
      expectDenied(unusedCode, 'token_exchange_failed');
    });

    it('refuses an issuer mismatch in the discovery document and a missing S256', async () => {
      const h = await setup();
      h.idp.discoveryOverrides = { issuer: 'https://other.example' };
      let res = await h.app.inject({ method: 'POST', url: '/api/auth/oidc/start' });
      expect(res.statusCode).toBe(502);
      h.idp.discoveryOverrides = { code_challenge_methods_supported: ['plain'] };
      // Discovery is cached for the failing case only when it succeeded; force a fresh read via the test route.
      await h.app.inject({
        method: 'POST',
        url: '/api/admin/auth-providers/oidc/test',
        headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
        payload: {},
      });
      res = await h.app.inject({ method: 'POST', url: '/api/auth/oidc/start' });
      expect(res.statusCode).toBe(502);
    });

    it('refuses discovery endpoints on a different origin', async () => {
      const h = await setup();
      h.idp.discoveryOverrides = { token_endpoint: 'https://elsewhere.example/token' };
      const res = await h.app.inject({ method: 'POST', url: '/api/auth/oidc/start' });
      expect(res.statusCode).toBe(502);
    });
  });

  describe('groups', () => {
    it('denies users outside allowedGroups', async () => {
      const h = await setup({ configure: { allowedGroups: ['family'] } });
      expectDenied((await signIn(h, { claims: { groups: ['guests'] } })).res, 'not_in_group');
      const ok = (await signIn(h, { claims: { groups: ['family'] }, sub: 'u2' })).res;
      expect((await me(h, ok)).role).toBe('user');
    });

    it('maps adminGroups to the admin role and re-evaluates every sign-in', async () => {
      const h = await setup({ configure: { adminGroups: ['homelobby-admins'] } });
      const first = (await signIn(h, { claims: { groups: ['homelobby-admins'] }, sub: 'boss' })).res;
      expect((await me(h, first)).role).toBe('admin');
      const second = (await signIn(h, { claims: { groups: [] }, sub: 'boss' })).res;
      expect((await me(h, second)).role).toBe('user');
    });

    it('lets admin-group members through even when allowedGroups is set', async () => {
      const h = await setup({ configure: { allowedGroups: ['family'], adminGroups: ['ops'] } });
      const res = (await signIn(h, { claims: { groups: ['ops'] }, sub: 'ops-1' })).res;
      expect((await me(h, res)).role).toBe('admin');
    });

    it('parses array, string and nested group claims', () => {
      expect(extractGroups({ groups: ['a', 'b'] }, 'groups')).toEqual(['a', 'b']);
      expect(extractGroups({ groups: 'solo' }, 'groups')).toEqual(['solo']);
      expect(extractGroups({ realm_access: { roles: ['r1'] } }, 'realm_access.roles')).toEqual(['r1']);
      expect(extractGroups({ 'https://x/groups': ['z'] }, 'https://x/groups')).toEqual(['z']);
      expect(extractGroups({}, 'groups')).toEqual([]);
    });

    it('honours a custom groups claim and ignores a Keycloak leading slash', async () => {
      const h = await setup({ configure: { groupsClaim: 'roles', allowedGroups: ['/family'] } });
      const res = (await signIn(h, { claims: { roles: ['family'] } })).res;
      expect(res.headers.location).toBe('/');
    });
  });

  describe('email policy and userinfo', () => {
    const makePlexUser = (database: Database.Database, id: string, email: string) =>
      upsertUser(database, { plexUserId: id, username: `plex-${id}`, email, thumb: null, role: 'user' });

    it('links a verified email to the existing Plex user', async () => {
      const h = await setup();
      const plexUser = makePlexUser(h.db, 'p1', 'dana@example.com');
      const res = (await signIn(h, { claims: { email: 'dana@example.com', email_verified: true } })).res;
      const user = await me(h, res);
      expect(user.id).toBe(plexUser.id);
    });

    it('does not link an unverified email', async () => {
      const h = await setup();
      const plexUser = makePlexUser(h.db, 'p1', 'dana@example.com');
      const unverified = (
        await signIn(h, { claims: { email: 'dana@example.com', email_verified: false }, sub: 's-a' })
      ).res;
      expect((await me(h, unverified)).id).not.toBe(plexUser.id);
    });

    it('links an unverified email when trustProviderEmails is on', async () => {
      const h = await setup({ configure: { trustProviderEmails: true } });
      const plexUser = makePlexUser(h.db, 'p1', 'dana@example.com');
      const trusted = (
        await signIn(h, { claims: { email: 'dana@example.com', email_verified: false }, sub: 's-b' })
      ).res;
      expect((await me(h, trusted)).id).toBe(plexUser.id);
    });

    it('never links when the email is ambiguous', async () => {
      const h = await setup();
      const a = makePlexUser(h.db, 'p1', 'shared@example.com');
      const b = makePlexUser(h.db, 'p2', 'shared@example.com');
      const res = (await signIn(h, { claims: { email: 'shared@example.com', email_verified: true } })).res;
      const id = (await me(h, res)).id;
      expect([a.id, b.id]).not.toContain(id);
    });

    it('does not create accounts when autoRegister is off', async () => {
      const h = await setup({ configure: { autoRegister: false } });
      expectDenied((await signIn(h)).res, 'no_account');
    });

    it('merges userinfo claims when the ID token lacks them', async () => {
      const h = await setup({ configure: { adminGroups: ['admins'] } });
      const res = (
        await signIn(h, { userinfo: { email: 'info@example.com', email_verified: true, groups: ['admins'] } })
      ).res;
      const user = await me(h, res);
      expect(user.email).toBe('info@example.com');
      expect(user.role).toBe('admin');
    });

    it('ignores userinfo whose subject differs from the ID token', async () => {
      const h = await setup();
      const res = (await signIn(h, { userinfo: { sub: 'other', email: 'x@example.com' } })).res;
      expect((await me(h, res)).email).toBeNull();
    });
  });

  describe('admin routes', () => {
    it('requires an admin session and CSRF', async () => {
      const h = await setup();
      const url = '/api/admin/auth-providers/oidc';
      expect((await h.app.inject({ method: 'GET', url })).statusCode).toBe(401);

      const normal = upsertUser(h.db, {
        plexUserId: 'plain',
        username: 'plain',
        email: null,
        thumb: null,
        role: 'user',
      });
      const s = createSession(h.db, { userId: normal.id, ttlDays: 1 }, h.config.sessionSecret);
      const asUser = { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, [CSRF_HEADER_NAME]: s.csrfToken };
      expect((await h.app.inject({ method: 'GET', url, headers: asUser })).statusCode).toBe(403);
      expect((await h.app.inject({ method: 'PUT', url, headers: asUser, payload: {} })).statusCode).toBe(403);

      const noCsrf = await h.app.inject({
        method: 'PUT',
        url,
        headers: { cookie: h.admin.cookie },
        payload: { label: 'x' },
      });
      expect(noCsrf.statusCode).toBe(403);
      const noCsrfTest = await h.app.inject({
        method: 'POST',
        url: `${url}/test`,
        headers: { cookie: h.admin.cookie },
        payload: {},
      });
      expect(noCsrfTest.statusCode).toBe(403);
    });

    it('never returns the client secret and encrypts it at rest', async () => {
      const h = await setup();
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/admin/auth-providers/oidc',
        headers: { cookie: h.admin.cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain(CLIENT_SECRET);
      const view = AdminOidcConfigSchema.parse(res.json());
      expect(view).toMatchObject({
        enabled: true,
        secretSet: true,
        issuer: h.idp.issuer,
        clientId: CLIENT_ID,
        redirectUri: new URL('/api/auth/oidc/callback', h.config.appOrigin).toString(),
        configured: true,
      });
      const putRes = await putConfig(h, { label: 'Pocket ID' });
      expect(putRes.body).not.toContain(CLIENT_SECRET);

      const row = h.db
        .prepare<[], { secret: string; config: string }>('SELECT secret, config FROM auth_provider_settings')
        .get();
      expect(row?.secret).toBeTruthy();
      expect(row?.secret).not.toContain(CLIENT_SECRET);
      expect(row?.config).not.toContain(CLIENT_SECRET);
      // Omitting clientSecret on update keeps the stored one.
      expect(AdminOidcConfigSchema.parse(putRes.json()).secretSet).toBe(true);
    });

    it('validates input: https issuers only, strict fields, secret required to enable', async () => {
      const h = await setup({ configure: false });
      expect((await putConfig(h, { issuer: 'http://auth.example.com' })).statusCode).toBe(400);
      expect((await putConfig(h, { issuer: 'https://auth.example.com/?x=1' })).statusCode).toBe(400);
      expect((await putConfig(h, { surprise: true })).statusCode).toBe(400);
      expect((await putConfig(h, { enabled: true })).statusCode).toBe(400);
      expect((await putConfig(h, { issuer: 'https://auth.example.com/application/o/hl/' })).statusCode).toBe(200);
    });

    it('marks fields set by environment as read-only and refuses edits to them', async () => {
      const h = await setup({
        configure: false,
        env: {
          OIDC_ISSUER: 'http://127.0.0.1:9',
          OIDC_CLIENT_ID: 'env-client',
          OIDC_CLIENT_SECRET: 'env-secret',
          OIDC_LABEL: 'Env SSO',
          OIDC_ADMIN_GROUPS: 'a, b',
        },
      });
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/admin/auth-providers/oidc',
        headers: { cookie: h.admin.cookie },
      });
      const view = AdminOidcConfigSchema.parse(res.json());
      expect(res.body).not.toContain('env-secret');
      expect(view).toMatchObject({
        enabled: true,
        label: 'Env SSO',
        issuer: 'http://127.0.0.1:9',
        clientId: 'env-client',
        secretSet: true,
        adminGroups: ['a', 'b'],
      });
      expect(view.envLocked).toEqual(
        expect.arrayContaining(['issuer', 'clientId', 'clientSecret', 'label', 'adminGroups', 'enabled']),
      );
      expect((await putConfig(h, { issuer: 'https://other.example.com' })).statusCode).toBe(400);
      expect((await putConfig(h, { autoRegister: false })).statusCode).toBe(200);
    });

    it('refuses to disable the last enabled sign-in method', async () => {
      const h = await setup({ env: { PLEX_SERVER_URL: '', PLEX_SERVER_TOKEN: '' } });
      const refused = await putConfig(h, { enabled: false });
      expect(refused.statusCode).toBe(409);
      expect(AdminOidcConfigSchema.parse((await putConfig(h, { label: 'Still on' })).json()).enabled).toBe(true);
    });

    it('allows disabling while Plex sign-in is configured', async () => {
      const h = await setup();
      const res = await putConfig(h, { enabled: false });
      expect(res.statusCode).toBe(200);
      expect(AdminOidcConfigSchema.parse(res.json()).enabled).toBe(false);
      const providers = AuthProvidersResponseSchema.parse(
        (await h.app.inject({ method: 'GET', url: '/api/auth/providers' })).json(),
      );
      expect(providers.providers.map((p) => p.id)).toEqual(['plex']);
      expect((await h.app.inject({ method: 'POST', url: '/api/auth/oidc/start' })).statusCode).toBe(404);
    });

    it('runs discovery from the test endpoint without exposing secrets', async () => {
      const h = await setup();
      const ok = await h.app.inject({
        method: 'POST',
        url: '/api/admin/auth-providers/oidc/test',
        headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
        payload: {},
      });
      const parsed = OidcDiscoveryTestResponseSchema.parse(ok.json());
      expect(parsed).toMatchObject({
        ok: true,
        issuer: h.idp.issuer,
        tokenEndpoint: `${h.idp.issuer}/token`,
        pkceS256: true,
      });
      expect(ok.body).not.toContain(CLIENT_SECRET);

      h.idp.discoveryOverrides = { issuer: 'https://wrong.example' };
      const bad = await h.app.inject({
        method: 'POST',
        url: '/api/admin/auth-providers/oidc/test',
        headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
        payload: {},
      });
      expect(OidcDiscoveryTestResponseSchema.parse(bad.json())).toMatchObject({ ok: false });

      const blocked = await h.app.inject({
        method: 'POST',
        url: '/api/admin/auth-providers/oidc/test',
        headers: { cookie: h.admin.cookie, [CSRF_HEADER_NAME]: h.admin.csrf },
        payload: { issuer: 'http://169.254.169.254' },
      });
      expect(OidcDiscoveryTestResponseSchema.parse(blocked.json())).toMatchObject({ ok: false });
    });
  });

  describe('role ownership and issuer-qualified subjects', () => {
    it('keeps a Plex admin an admin when signing in through a linked OIDC identity', async () => {
      const h = await setup();
      const plexAdmin = upsertUser(h.db, {
        plexUserId: 'p-admin',
        username: 'boss',
        email: 'boss@example.com',
        thumb: null,
        role: 'admin',
      });
      const claims = { email: 'boss@example.com', email_verified: true, preferred_username: 'someone-else' };
      for (let i = 0; i < 2; i += 1) {
        const user = await me(h, (await signIn(h, { claims, sub: 'b-1' })).res);
        expect(user.id).toBe(plexAdmin.id);
        expect(user.role).toBe('admin');
        expect(user.username).toBe('boss');
      }
    });

    it('lets the Plex-primary account follow Plex role changes', async () => {
      const h = await setup();
      const plexUser = upsertUser(h.db, {
        plexUserId: 'p-1',
        username: 'pat',
        email: null,
        thumb: null,
        role: 'user',
      });
      const identity = {
        provider: 'plex',
        externalId: 'p-1',
        username: 'pat',
        email: null,
        emailVerified: false,
        thumb: null,
        role: 'admin' as const,
      };
      const policy = { matchByVerifiedEmail: false, autoRegister: true };
      expect(resolveIdentityUser(h.db, identity, policy).status).toBe('ok');
      const role = h.db.prepare<[number], { role: string }>('SELECT role FROM users WHERE id = ?').get(plexUser.id);
      expect(role?.role).toBe('admin');
    });

    it('qualifies the subject by issuer so another IdP cannot reuse existing users', async () => {
      const h = await setup();
      const first = await me(h, (await signIn(h, { sub: 'same-sub' })).res);
      expect(first.subject).toBe(`oidc:${oidcExternalId(h.idp.issuer, 'same-sub')}`);
      expect(first.subject).toMatch(/^oidc:[0-9a-f]{12}:same-sub$/);

      const second = await startMockIdp(await makeKey('key-1'));
      try {
        expect((await putConfig(h, { issuer: second.issuer })).statusCode).toBe(200);
        const other = await me({ ...h, idp: second }, (await signIn({ ...h, idp: second }, { sub: 'same-sub' })).res);
        expect(other.id).not.toBe(first.id);
        expect(other.subject).not.toBe(first.subject);
      } finally {
        await second.close();
      }
      expect(oidcExternalId('https://a.example', 's')).not.toBe(oidcExternalId('https://b.example', 's'));
    });
  });

  describe('generic extension point', () => {
    it('signs in through a fake second redirect provider using the shared callback route', async () => {
      const fake: AuthProviderAdapter = {
        id: 'fake-sso',
        label: 'Fake SSO',
        kind: 'redirect',
        handlesCallback: true,
        isConfigured: () => true,
        signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
        start: async () => ({
          clientRef: 'fake-ref',
          authUrl: 'https://sso.example.com/authorize',
          secret: 'fake-secret',
        }),
        complete: async ({ clientRef, secret, input }) => {
          expect(clientRef).toBe('fake-ref');
          expect(secret).toBe('fake-secret');
          expect(input).toEqual({ code: 'abc' });
          return {
            status: 'ok',
            identity: {
              provider: 'fake-sso',
              externalId: 'f-1',
              username: 'Fay',
              email: null,
              emailVerified: false,
              thumb: null,
              role: 'user',
            },
          };
        },
      };
      const h = await setup({ providers: [fake], configure: false });
      const start = await h.app.inject({ method: 'POST', url: '/api/auth/fake-sso/start' });
      const nonce = start.cookies.find((c) => c.name === AUTH_PENDING_COOKIE_NAME)?.value ?? '';
      const res = await h.app.inject({
        method: 'GET',
        url: '/api/auth/fake-sso/callback?code=abc&state=fake-ref',
        cookies: { [AUTH_PENDING_COOKIE_NAME]: nonce },
      });
      expect(res.headers.location).toBe('/');
      expect((await me(h, res)).subject).toBe('fake-sso:f-1');
    });

    it('404s the callback for providers that do not use it', async () => {
      const h = await setup();
      const res = await h.app.inject({ method: 'GET', url: '/api/auth/plex/callback?code=a&state=b' });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('JWKS rotation and secret box', () => {
    it('refetches the key set once for an unknown kid, honouring the cooldown', async () => {
      key = await makeKey('key-1');
      idp = await startMockIdp(key);
      let nowMs = 1_000_000;
      const client = createOidcClient({ now: () => nowMs, logger: { warn: () => undefined } });
      const cfg = {
        enabled: true,
        label: 'x',
        issuer: idp.issuer,
        clientId: CLIENT_ID,
        clientSecret: CLIENT_SECRET,
        groupsClaim: 'groups',
        allowedGroups: [],
        adminGroups: [],
        autoRegister: true,
        matchByVerifiedEmail: true,
        trustProviderEmails: false,
        mfaAcrValues: [],
        envLocked: [],
      } as const;
      const disco = await client.discover(idp.issuer);
      const sign = async (entry: KeyEntry): Promise<string> =>
        new SignJWT({ nonce: 'n' })
          .setProtectedHeader({ alg: 'RS256', kid: entry.kid })
          .setSubject('s')
          .setIssuer(idp?.issuer ?? '')
          .setAudience(CLIENT_ID)
          .setIssuedAt(Math.floor(nowMs / 1000))
          .setExpirationTime(Math.floor(nowMs / 1000) + 600)
          .sign(entry.privateKey);

      expect((await client.verifyIdToken(await sign(key), disco, cfg, 'n')).sub).toBe('s');
      const rotated = await makeKey('key-2');
      idp.keys.push(rotated);
      // Inside the cooldown the unknown kid is refused without another fetch.
      await expect(client.verifyIdToken(await sign(rotated), disco, cfg, 'n')).rejects.toBeTruthy();
      nowMs += 31_000;
      expect((await client.verifyIdToken(await sign(rotated), disco, cfg, 'n')).sub).toBe('s');
    });

    it('seals and opens secrets, and fails closed on a rotated session secret', () => {
      const sealed = sealSecret('hunter2', 'session-secret-a-0123456', 'purpose');
      expect(sealed).not.toContain('hunter2');
      expect(openSecret(sealed, 'session-secret-a-0123456', 'purpose')).toBe('hunter2');
      expect(openSecret(sealed, 'session-secret-b-0123456', 'purpose')).toBeNull();
      expect(openSecret(sealed, 'session-secret-a-0123456', 'other')).toBeNull();
      expect(openSecret('garbage', 'session-secret-a-0123456', 'purpose')).toBeNull();
    });
  });
});
