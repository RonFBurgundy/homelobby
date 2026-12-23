/**
 * Browser check for an install with NO Plex: real Fastify routes + the real built frontend + Chromium,
 * Plex env empty, only a fake credentials provider and an in-process mock OpenID Connect provider.
 * Not part of `pnpm test` (needs a browser). Run:
 *   pnpm --filter @homelobby/frontend build
 *   LD_LIBRARY_PATH=$HOME/.cache/ms-playwright/extra-libs/usr/lib/x86_64-linux-gnu \
 *     pnpm --filter @homelobby/server exec tsx src/__tests__/e2e/signin-noplex.e2e.ts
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
import type { AuthProviderAdapter } from '../../services/auth/index.js';

interface Locator {
  click(): Promise<void>;
  fill(value: string): Promise<void>;
  waitFor(options?: { timeout?: number }): Promise<void>;
  first(): Locator;
}
interface PlaywrightResponse {
  url(): string;
  status(): number;
}
interface ConsoleMessage {
  type(): string;
  text(): string;
}
interface Page {
  on(event: 'response', handler: (r: PlaywrightResponse) => void): void;
  on(event: 'console', handler: (m: ConsoleMessage) => void): void;
  on(event: 'pageerror', handler: (e: Error) => void): void;
  waitForTimeout(ms: number): Promise<void>;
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
  newContext(): Promise<{ newPage(): Promise<Page>; request: { get(url: string): Promise<{ status(): number; json(): Promise<unknown> }> } }>;
  close(): Promise<void>;
}
interface PlaywrightModule {
  chromium: { launch(options?: { headless?: boolean }): Promise<Browser> };
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const shotsDir = process.env.E2E_SHOTS_DIR ?? '/tmp/claude-1000/s/770483704198/scratchpad/e2e-signin-noplex';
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
        const idToken = await new SignJWT({ nonce: rec.nonce, preferred_username: 'oidcdana', email: 'dana@example.com', groups: ['homelobby-admins'] })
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

async function main(): Promise<void> {
  const probe = createServer();
  const appPort = await listen(probe);
  await new Promise<void>((r) => probe.close(() => r()));
  const origin = `http://127.0.0.1:${appPort}`;
  const idpProbe = createServer();
  const idpPort = await listen(idpProbe);
  await new Promise<void>((r) => idpProbe.close(() => r()));
  const idp = await startMockIdp(idpPort, { deny: false });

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

  // Plex env deliberately empty (the defaults); no plexAuth override either.
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    APP_ORIGIN: origin,
    PLEX_SERVER_URL: '',
    PLEX_SERVER_TOKEN: '',
    FRONTEND_DIST_DIR: path.join(root, 'frontend/dist'),
    OIDC_ISSUER: `http://127.0.0.1:${idpPort}`,
    OIDC_CLIENT_ID: 'e2e-client',
    OIDC_CLIENT_SECRET: 'e2e-secret',
    OIDC_LABEL: 'Mock SSO',
    // No OIDC_ADMIN_GROUPS and no Plex/Jellyfin: the first sign-in becomes the admin.
  });
  const db = openDatabase(':memory:');
  const app = await buildApp({ config, db, logger: false, authProviders: [credentials] });
  await app.listen({ port: appPort, host: '127.0.0.1' });

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const shot = (n: string): Promise<unknown> => page.screenshot({ path: path.join(shotsDir, `${n}.png`) });
  const T = { timeout: 15000 };

  const failures: string[] = [];
  const consoleErrors: string[] = [];
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/') && r.status() >= 500) failures.push(`${r.status()} ${u.pathname}`);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

  try {
    await step('providers endpoint has no plex', async () => {
      const res = await context.request.get(`${origin}/api/auth/providers`);
      const body = (await res.json()) as { providers: Array<{ id: string }> };
      const ids = body.providers.map((p) => p.id);
      if (ids.includes('plex')) throw new Error(`plex listed: ${ids.join(',')}`);
      if (!ids.includes('oidc') || !ids.includes('fake-creds')) throw new Error(`unexpected providers: ${ids.join(',')}`);
    });

    await step('login page shows OIDC and credentials but no Plex button', async () => {
      await page.goto(origin);
      await page.getByRole('button', { name: /Sign in with Mock SSO/ }).waitFor(T);
      await page.getByLabel('Username').waitFor(T);
      await page.getByRole('button', { name: 'Sign in with Fake Login' }).waitFor(T);
      await page.waitForTimeout(500);
      let plexShown = true;
      try {
        await page.getByRole('button', { name: /Plex/ }).first().waitFor({ timeout: 1000 });
      } catch {
        plexShown = false;
      }
      if (plexShown) throw new Error('a Plex button is visible');
      await shot('01-login');
    });

    await step('credentials sign-in works', async () => {
      await page.getByLabel('Username').fill('alice');
      await page.getByLabel('Password').fill('secret');
      await page.getByRole('button', { name: 'Sign in with Fake Login' }).click();
      await page.getByRole('button', { name: 'Sign out' }).waitFor(T);
      await page.getByText('alice').first().waitFor(T);
      await shot('02-credentials-signed-in');
      const row = db.prepare('SELECT role, admin_bootstrap AS sticky FROM users WHERE username = ?').get('alice') as
        | { role: string; sticky: number }
        | undefined;
      if (row?.role !== 'admin' || row.sticky !== 1) {
        throw new Error(`alice should be the bootstrap admin, got ${JSON.stringify(row)}`);
      }
    });

    await step('the first sign-in can open Settings', async () => {
      await page.goto(`${origin}/#/settings`);
      await page.getByRole('navigation', { name: 'Settings sections' }).first().waitFor(T);
      await page.waitForTimeout(1000);
      await shot('02b-settings-first-admin');
    });

    await step('Discover and Account load for the first admin', async () => {
      await page.goto(`${origin}/#/discover`);
      await page.waitForTimeout(1500);
      await shot('03-discover-user');
      await page.goto(`${origin}/#/account`);
      await page.getByRole('tablist', { name: 'Account sections' }).waitFor(T);
      await shot('04-account-user');
    });

    await step('OIDC sign-in works and the second person is a regular user', async () => {
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('button', { name: /Sign in with Mock SSO/ }).click();
      await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 30000 });
      await page.getByText('oidcdana').first().waitFor(T);
      const row = db.prepare('SELECT role FROM users WHERE username = ?').get('oidcdana') as { role: string } | undefined;
      if (row?.role !== 'user') throw new Error(`oidcdana role is ${row?.role ?? 'missing'}`);
      await shot('05-oidc-signed-in');
    });

    await step('no failing /api/ request and no console errors', async () => {
      if (failures.length > 0) throw new Error(`5xx responses: ${[...new Set(failures)].join(', ')}`);
      if (consoleErrors.length > 0) throw new Error(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
    });
  } finally {
    await new Promise<void>((r) => idp.close(() => r()));
    await browser.close();
    await app.close();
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
