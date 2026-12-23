/**
 * Browser check for sign-in: real Fastify routes + the real built frontend + Chromium.
 * Not part of `pnpm test` (needs a browser). Run:
 *   pnpm --filter @homelobby/frontend build
 *   LD_LIBRARY_PATH=$HOME/.cache/ms-playwright/extra-libs/usr/lib/x86_64-linux-gnu \
 *     pnpm --filter @homelobby/server exec tsx src/__tests__/e2e/signin.e2e.ts
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { buildApp } from '../../app.js';
import { loadConfig } from '../../config.js';
import { openDatabase } from '../../db/index.js';
import type { PlexAuthClient } from '../../services/plexAuth.js';
import type { AuthProviderAdapter } from '../../services/auth/index.js';
import { createTotpService } from '../../services/totp/index.js';
import { base32Decode, totpAt } from '../../security/totp.js';

interface Locator {
  click(): Promise<void>;
  fill(value: string): Promise<void>;
  waitFor(options?: { timeout?: number }): Promise<void>;
  first(): Locator;
}
interface Page {
  goto(url: string): Promise<unknown>;
  reload(): Promise<unknown>;
  url(): string;
  getByRole(role: string, options?: { name?: string | RegExp }): Locator;
  getByLabel(label: string | RegExp, options?: { exact?: boolean }): Locator;
  getByText(text: string | RegExp): Locator;
  screenshot(options: { path: string; fullPage?: boolean }): Promise<unknown>;
  waitForURL(url: string | RegExp, options?: { timeout?: number }): Promise<void>;
}
interface Browser {
  newContext(): Promise<{ newPage(): Promise<Page> }>;
  close(): Promise<void>;
}
interface PlaywrightModule {
  chromium: { launch(options?: { headless?: boolean }): Promise<Browser> };
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const shotsDir = process.env.E2E_SHOTS_DIR ?? '/tmp/claude-1000/s/770483704198/scratchpad/e2e-signin';
mkdirSync(shotsDir, { recursive: true });

function loadPlaywright(): PlaywrightModule {
  const req = createRequire(path.join(root, 'package.json'));
  const candidates = [
    'playwright',
    path.join(root, 'node_modules/.pnpm/playwright@1.65.0/node_modules/playwright'),
  ];
  for (const c of candidates) {
    try {
      return req(c) as PlaywrightModule;
    } catch {
      // try the next location
    }
  }
  throw new Error('playwright is not installed; run it from the pnpm store or add it locally');
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

/** Minimal in-process OpenID provider: discovery, JWKS, authorize (auto-approves), token. */
async function startMockIdp(port: number, behaviour: { deny: boolean }): Promise<Server> {
  const issuer = `http://127.0.0.1:${port}`;
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'e2e-key', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { challenge: string; nonce: string }>();
  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      let data = '';
      req.on('data', (c: Buffer) => (data += c.toString('utf8')));
      req.on('end', () => resolve(data));
    });
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', issuer);
      const json = (body: unknown, status = 200): void => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/.well-known/openid-configuration') {
        return json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_basic'],
        });
      }
      if (url.pathname === '/jwks') return json({ keys: [jwk] });
      if (url.pathname === '/authorize') {
        const redirect = new URL(url.searchParams.get('redirect_uri') ?? '');
        const state = url.searchParams.get('state') ?? '';
        if (behaviour.deny) {
          redirect.searchParams.set('error', 'access_denied');
        } else {
          const code = randomBytes(10).toString('hex');
          codes.set(code, {
            challenge: url.searchParams.get('code_challenge') ?? '',
            nonce: url.searchParams.get('nonce') ?? '',
          });
          redirect.searchParams.set('code', code);
        }
        redirect.searchParams.set('state', state);
        res.writeHead(302, { location: redirect.toString() });
        return res.end();
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const body = new URLSearchParams(await readBody(req));
        const rec = codes.get(body.get('code') ?? '');
        const digest = createHash('sha256').update(body.get('code_verifier') ?? '', 'ascii').digest('base64url');
        if (!rec || rec.challenge !== digest) return json({ error: 'invalid_grant' }, 400);
        codes.delete(body.get('code') ?? '');
        const idToken = await new SignJWT({ nonce: rec.nonce, preferred_username: 'oidcdana', email: 'dana@example.com' })
          .setProtectedHeader({ alg: 'RS256', kid: 'e2e-key' })
          .setSubject('dana-1')
          .setIssuer(issuer)
          .setAudience('e2e-client')
          .setIssuedAt()
          .setExpirationTime('10m')
          .sign(privateKey);
        return json({ id_token: idToken, token_type: 'Bearer' });
      }
      return json({}, 404);
    })();
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  return server;
}

const results: Array<{ name: string; ok: boolean; detail?: string }> = [];
async function step(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err: unknown) {
    results.push({ name, ok: false, detail: err instanceof Error ? err.message.split('\n')[0] : String(err) });
  }
}

/** Set E2E_JELLYFIN_URL (plus E2E_JELLYFIN_USER / E2E_JELLYFIN_PASSWORD) to sign in against a real Jellyfin. */
const jellyfinUrl = process.env.E2E_JELLYFIN_URL ?? '';

async function main(): Promise<void> {
  // Fake external Plex auth page: bounces straight back to the app's forward URL.
  const fakePlex = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const forward = url.searchParams.get('forward');
    if (forward) {
      res.writeHead(302, { location: forward });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<h1>fake plex</h1>');
  });
  const plexPort = await listen(fakePlex);

  // Reserve the app port first so APP_ORIGIN is known before building the app.
  const probe = createServer();
  const appPort = await listen(probe);
  await new Promise<void>((r) => probe.close(() => r()));
  const origin = `http://127.0.0.1:${appPort}`;

  const idpProbe = createServer();
  const idpPort = await listen(idpProbe);
  await new Promise<void>((r) => idpProbe.close(() => r()));
  const idpBehaviour = { deny: false };
  const idp = await startMockIdp(idpPort, idpBehaviour);

  let polls = 0;
  const plexAuth: PlexAuthClient = {
    createPin: async (options) => ({
      pinId: 4242,
      code: 'E2ECODE',
      authUrl: `http://127.0.0.1:${plexPort}/auth?forward=${encodeURIComponent(options?.forwardUrl ?? origin)}`,
    }),
    checkPin: async () => {
      polls += 1;
      return { authToken: polls === 1 ? null : 'fake-user-token' };
    },
    getPlexUser: async () => ({
      plexUserId: '9001',
      username: 'plexpal',
      email: 'plexpal@example.com',
      thumb: null,
    }),
    verifyServerAccess: async () => ({ allowed: true, role: 'admin' }),
    listDirectoryUsers: async () => [],
  };

  const credentials: AuthProviderAdapter = {
    id: 'fake-creds',
    label: 'Fake Login',
    kind: 'credentials',
    isConfigured: () => true,
    signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
    async verifyCredentials({ username, password }) {
      if (username === 'alice' && password === 'secret') {
        return {
          status: 'ok',
          identity: {
            provider: 'fake-creds',
            externalId: 'alice-1',
            username: 'alice',
            email: null,
            emailVerified: false,
            thumb: null,
            role: 'user',
          },
        };
      }
      return { status: 'denied', reason: 'bad password' };
    },
  };

  let codePolls = 0;
  const codeProvider: AuthProviderAdapter = {
    id: 'fake-code',
    label: 'Fake Quick Connect',
    kind: 'code',
    isConfigured: () => true,
    signInPolicy: () => ({ matchByVerifiedEmail: false, autoRegister: true }),
    async start() {
      codePolls = 0;
      return {
        clientRef: 'code-ref',
        secret: 'code-secret',
        publicData: { code: '482913', expiresInSeconds: 300, instructions: 'Enter this code in your other app.' },
      };
    },
    async complete() {
      codePolls += 1;
      if (codePolls < 2) return { status: 'pending' };
      return {
        status: 'ok',
        identity: {
          provider: 'fake-code',
          externalId: 'code-1',
          username: 'codey',
          email: null,
          emailVerified: false,
          thumb: null,
          role: 'user',
        },
      };
    },
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    APP_ORIGIN: origin,
    PLEX_SERVER_URL: 'http://plex.invalid:32400',
    PLEX_SERVER_TOKEN: 'server-token',
    FRONTEND_DIST_DIR: path.join(root, 'frontend/dist'),
    ...(jellyfinUrl ? { JELLYFIN_URL: jellyfinUrl } : {}),
    OIDC_ISSUER: `http://127.0.0.1:${idpPort}`,
    OIDC_CLIENT_ID: 'e2e-client',
    OIDC_CLIENT_SECRET: 'e2e-secret',
    OIDC_LABEL: 'Mock SSO',
  });
  const db = openDatabase(':memory:');
  const app = await buildApp({ config, db, logger: false, plexAuth, authProviders: jellyfinUrl ? [] : [credentials, codeProvider] });
  await app.listen({ port: appPort, host: '127.0.0.1' });

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext()).newPage();
  const shot = (n: string): Promise<unknown> => page.screenshot({ path: path.join(shotsDir, `${n}.png`) });
  const T = { timeout: 15000 };

  try {
    if (jellyfinUrl) {
      const user = process.env.E2E_JELLYFIN_USER ?? '';
      const pass = process.env.E2E_JELLYFIN_PASSWORD ?? '';
      await step('login page lists Jellyfin', async () => {
        await page.goto(origin);
        await page.getByLabel('Username').waitFor(T);
        await shot('j01-login');
      });
      await step('wrong Jellyfin password shows an error', async () => {
        await page.getByLabel('Username').fill(user);
        await page.getByLabel('Password').fill('definitely-wrong');
        await page.getByRole('button', { name: 'Sign in with Jellyfin' }).click();
        await page.getByRole('alert').first().waitFor(T);
        await shot('j02-bad-password');
      });
      await step('correct Jellyfin password signs in', async () => {
        await page.getByLabel('Password').fill(pass);
        await page.getByRole('button', { name: 'Sign in with Jellyfin' }).click();
        await page.getByRole('button', { name: 'Sign out' }).waitFor(T);
        await page.getByText(user).first().waitFor(T);
        await shot('j03-signed-in');
      });
      await step('reload keeps the session', async () => {
        await page.reload();
        await page.getByRole('button', { name: 'Sign out' }).waitFor(T);
        await shot('j04-after-reload');
      });
      return;
    }

    await step('login page lists Plex and the credentials form', async () => {
      await page.goto(origin);
      await page.getByRole('button', { name: /Sign in with Plex/ }).waitFor(T);
      await page.getByLabel('Username').waitFor(T);
      await shot('01-login');
    });

    await step('Plex sign-in round-trips through the fake auth page', async () => {
      await page.getByRole('button', { name: /Sign in with Plex/ }).click();
      await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 30000 });
      await page.getByText('plexpal').first().waitFor(T);
      await shot('02-plex-signed-in');
    });

    await step('sign out returns to the login page', async () => {
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByLabel('Username').waitFor(T);
      await shot('03-signed-out');
    });

    await step('wrong password shows an error', async () => {
      await page.getByLabel('Username').fill('alice');
      await page.getByLabel('Password').fill('nope');
      await page.getByRole('button', { name: 'Sign in with Fake Login' }).click();
      await page.getByRole('alert').first().waitFor(T);
      await shot('04-bad-password');
    });

    await step('correct password signs in', async () => {
      await page.getByLabel('Password').fill('secret');
      await page.getByRole('button', { name: 'Sign in with Fake Login' }).click();
      await page.getByRole('button', { name: 'Sign out' }).waitFor(T);
      await page.getByText('alice').first().waitFor(T);
      await shot('05-credentials-signed-in');
    });

    await step('reload keeps the session', async () => {
      await page.reload();
      await page.getByRole('button', { name: 'Sign out' }).waitFor(T);
      await page.getByText('alice').first().waitFor(T);
      await shot('06-after-reload');
    });

    await step('a code sign-in shows the code, waits, then signs in', async () => {
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('button', { name: 'Use Fake Quick Connect' }).click();
      await page.getByText('482913').waitFor(T);
      await page.getByText('Enter this code in your other app.').waitFor(T);
      await page.getByText(/Code expires in/).waitFor(T);
      await shot('06b-code-waiting');
      await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 30000 });
      await page.getByText('codey').first().waitFor(T);
    });

    await step('OpenID Connect sign-in round-trips through the mock provider', async () => {
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('button', { name: /Sign in with Mock SSO/ }).waitFor(T);
      await shot('07-login-with-oidc');
      await page.getByRole('button', { name: /Sign in with Mock SSO/ }).click();
      await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 30000 });
      await page.getByText('oidcdana').first().waitFor(T);
      await shot('08-oidc-signed-in');
    });

    await step('a refused OpenID Connect sign-in shows a friendly error', async () => {
      await page.getByRole('button', { name: 'Sign out' }).click();
      idpBehaviour.deny = true;
      await page.getByRole('button', { name: /Sign in with Mock SSO/ }).click();
      await page.getByText(/cancelled at the identity provider/).waitFor({ timeout: 30000 });
      await shot('09-oidc-denied');
    });

    let secret: Buffer = Buffer.alloc(0);
    await step('alice turns on an authenticator app', async () => {
      // Enrol one step in the past so the browser's current code is a fresh step, not a replay.
      const totp = createTotpService({
        db,
        sessionSecret: config.sessionSecret,
        issuer: () => 'Home Lobby',
        now: () => Date.now() - 30_000,
      });
      const row = db.prepare('SELECT id FROM users WHERE username = ?').get('alice') as { id: number } | undefined;
      if (!row) throw new Error('alice has no account');
      const begun = totp.beginSetup(row.id, 'alice');
      if (!begun.ok) throw new Error('setup refused');
      secret = base32Decode(begun.secretBase32) ?? Buffer.alloc(0);
      const confirmed = totp.confirmSetup(row.id, totpAt(secret, Date.now() - 30_000));
      if (!confirmed.ok) throw new Error('confirm refused');
      await page.goto(origin);
      await page.getByLabel('Username').waitFor(T);
    });

    await step('password sign-in now asks for a code and rejects a wrong one', async () => {
      await page.getByLabel('Username').fill('alice');
      await page.getByLabel('Password').fill('secret');
      await page.getByRole('button', { name: 'Sign in with Fake Login' }).click();
      await page.getByText('Two-step verification').waitFor(T);
      await page.getByLabel('Authenticator code').fill('000000');
      await page.getByRole('button', { name: 'Verify and sign in' }).click();
      await page.getByRole('alert').first().waitFor(T);
      await shot('07-mfa-wrong-code');
    });

    await step('the right code completes sign-in', async () => {
      await page.getByLabel('Authenticator code').fill(totpAt(secret, Date.now()));
      await page.getByRole('button', { name: 'Verify and sign in' }).click();
      await page.getByRole('button', { name: 'Sign out' }).waitFor(T);
      await page.getByText('alice').first().waitFor(T);
      await shot('08-mfa-signed-in');
    });
  } finally {
    await new Promise<void>((r) => idp.close(() => r()));
    await browser.close();
    await app.close();
    await new Promise<void>((r) => fakePlex.close(() => r()));
  }
}

main()
  .catch((err: unknown) => {
    results.push({ name: 'harness', ok: false, detail: err instanceof Error ? err.stack : String(err) });
  })
  .finally(() => {
    for (const r of results) {
      console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  -- ${r.detail}` : ''}`);
    }
    process.exit(results.length > 0 && results.every((r) => r.ok) ? 0 : 1);
  });
