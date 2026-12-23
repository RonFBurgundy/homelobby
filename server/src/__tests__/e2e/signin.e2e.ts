/**
 * Browser check for sign-in: real Fastify routes + the real built frontend + Chromium.
 * Not part of `pnpm test` (needs a browser). Run:
 *   pnpm --filter @homelobby/frontend build
 *   LD_LIBRARY_PATH=$HOME/.cache/ms-playwright/extra-libs/usr/lib/x86_64-linux-gnu \
 *     pnpm --filter @homelobby/server exec tsx src/__tests__/e2e/signin.e2e.ts
 */
import { createServer, type Server } from 'node:http';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../../app.js';
import { loadConfig } from '../../config.js';
import { openDatabase } from '../../db/index.js';
import type { PlexAuthClient } from '../../services/plexAuth.js';
import type { AuthProviderAdapter } from '../../services/auth/index.js';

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

  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    APP_ORIGIN: origin,
    PLEX_SERVER_URL: 'http://plex.invalid:32400',
    PLEX_SERVER_TOKEN: 'server-token',
    FRONTEND_DIST_DIR: path.join(root, 'frontend/dist'),
  });
  const db = openDatabase(':memory:');
  const app = await buildApp({ config, db, logger: false, plexAuth, authProviders: [credentials] });
  await app.listen({ port: appPort, host: '127.0.0.1' });

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext()).newPage();
  const shot = (n: string): Promise<unknown> => page.screenshot({ path: path.join(shotsDir, `${n}.png`) });
  const T = { timeout: 15000 };

  try {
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
  } finally {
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
