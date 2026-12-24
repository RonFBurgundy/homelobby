import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, isRefusedInReadOnly } from '../app.js';
import { loadConfig } from '../config.js';
import { createDefaultIntegrationRegistry } from '../integrations/descriptors.js';
import {
  createLibraryTitleSourceRegistry,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';
import { suppressDelivery } from '../services/notifications/channels.js';
import type {
  ChannelContext,
  NotificationChannel,
  StoredNotification,
} from '../services/notifications/types.js';

const BASE_ENV = {
  NODE_ENV: 'test',
  SESSION_SECRET: 'test-session-secret-0123456789abcdef',
} as const;

const apps: FastifyInstance[] = [];

async function build(
  env: Record<string, string>,
  extra: Partial<Parameters<typeof buildApp>[0]> = {},
): Promise<FastifyInstance> {
  const app = await buildApp({
    config: loadConfig({ ...BASE_ENV, ...env }),
    logger: false,
    integrations: createDefaultIntegrationRegistry(),
    ...extra,
  });
  apps.push(app);
  return app;
}

afterEach(async () => {
  while (apps.length > 0) {
    await apps.pop()?.close();
  }
});

describe('READ_ONLY config', () => {
  it('defaults to false and accepts true/1', () => {
    expect(loadConfig(BASE_ENV).readOnly).toBe(false);
    expect(loadConfig({ ...BASE_ENV, READ_ONLY: 'true' }).readOnly).toBe(true);
    expect(loadConfig({ ...BASE_ENV, READ_ONLY: '1' }).readOnly).toBe(true);
    expect(loadConfig({ ...BASE_ENV, READ_ONLY: '' }).readOnly).toBe(false);
  });
});

describe('isRefusedInReadOnly', () => {
  it('refuses writes and sign-in, keeps the allowlist and reads open', () => {
    expect(isRefusedInReadOnly('POST', '/api/requests/media')).toBe(true);
    expect(isRefusedInReadOnly('PUT', '/api/account/preferences')).toBe(true);
    expect(isRefusedInReadOnly('PATCH', '/api/admin/services/x')).toBe(true);
    expect(isRefusedInReadOnly('DELETE', '/api/saved/a/b')).toBe(true);
    expect(isRefusedInReadOnly('POST', '/api/auth/plex/pin')).toBe(true);
    expect(isRefusedInReadOnly('POST', '/api/auth/oidc/credentials')).toBe(true);
    expect(isRefusedInReadOnly('POST', '/api/auth/mfa/verify')).toBe(true);
    expect(isRefusedInReadOnly('POST', '/api/hooks/seerr')).toBe(true);
    expect(isRefusedInReadOnly('GET', '/api/auth/oidc/callback?code=1')).toBe(true);
    expect(isRefusedInReadOnly('POST', '/api/requests/media?x=1')).toBe(true);
    expect(isRefusedInReadOnly('POST', '/api/auth/logout')).toBe(false);
    expect(isRefusedInReadOnly('POST', '/api/auth/logout-all')).toBe(false);
    expect(isRefusedInReadOnly('POST', '/api/library/formats')).toBe(false);
    expect(isRefusedInReadOnly('GET', '/api/library/genres')).toBe(false);
    expect(isRefusedInReadOnly('GET', '/api/health')).toBe(false);
  });
});

describe('read-only app', () => {
  it('reports readOnly on /api/health, and false by default', async () => {
    const ro = await build({ READ_ONLY: 'true' });
    const roBody = (await ro.inject({ method: 'GET', url: '/api/health' })).json<{ readOnly: boolean }>();
    expect(roBody.readOnly).toBe(true);
    const rw = await build({});
    const rwBody = (await rw.inject({ method: 'GET', url: '/api/health' })).json<{ readOnly: boolean }>();
    expect(rwBody.readOnly).toBe(false);
  });

  it('refuses request writes with 403 read_only before any upstream is reached', async () => {
    const upstream = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    try {
      const app = await build({ READ_ONLY: 'true' });
      for (const [method, url] of [
        ['POST', '/api/requests/media'],
        ['POST', '/api/requests/music'],
        ['POST', '/api/requests/books'],
        ['PUT', '/api/admin/general-settings'],
        ['POST', '/api/auth/plex/pin'],
        ['POST', '/api/account/notifications/webhooks'],
      ] as const) {
        const res = await app.inject({ method, url, payload: {} });
        expect(res.statusCode, `${method} ${url}`).toBe(403);
        expect(res.json()).toEqual({ error: 'This copy is read-only.', code: 'read_only' });
      }
      expect(upstream).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lets allowlisted POSTs reach their routes and keeps GET routes working', async () => {
    const app = await build({ READ_ONLY: 'true' });
    // Reaches the route's own auth gate (401), not the read-only refusal (403).
    const formats = await app.inject({ method: 'POST', url: '/api/library/formats', payload: {} });
    expect(formats.statusCode).toBe(401);
    const logout = await app.inject({ method: 'POST', url: '/api/auth/logout' });
    expect(logout.statusCode).not.toBe(403);
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
  });

  it('does not refuse the same writes when READ_ONLY is unset', async () => {
    const app = await build({});
    const res = await app.inject({ method: 'POST', url: '/api/requests/media', payload: {} });
    expect(res.statusCode).toBe(401);
  });

  it('starts no background workers even when asked to', async () => {
    const listAllTitles = vi.fn(async function* () {
      yield { externalId: '1', title: 'Book', authors: ['A. Author'] };
    });
    const source: LibraryTitleSource = {
      id: 'calibre-web',
      format: 'ebook',
      isConfigured: () => true,
      listAllTitles,
    };
    const timing = { startupDelayMs: 5, intervalMs: 60_000 };
    const ro = await build(
      { READ_ONLY: 'true' },
      {
        startBackgroundWorkers: true,
        libraryTitleSources: createLibraryTitleSourceRegistry([source]),
        libraryIndexTiming: timing,
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(listAllTitles).not.toHaveBeenCalled();
    await ro.close();
    apps.pop();

    // Control: the same setup without READ_ONLY does sweep, so the assertion above is meaningful.
    await build(
      {},
      {
        startBackgroundWorkers: true,
        libraryTitleSources: createLibraryTitleSourceRegistry([source]),
        libraryIndexTiming: timing,
      },
    );
    await vi.waitFor(() => expect(listAllTitles).toHaveBeenCalled(), { timeout: 3000 });
  });
});

describe('suppressDelivery', () => {
  it('turns channel delivery into a logged no-op and keeps the rest of the channel', async () => {
    const deliver = vi.fn(async () => undefined);
    const channel: NotificationChannel = {
      id: 'email',
      label: 'Email',
      preferenceKey: 'notificationEmail',
      resolvePreference: () => true,
      isAvailable: () => true,
      isEnabled: () => true,
      deliver,
    };
    const debug = vi.fn();
    const wrapped = suppressDelivery(channel, { debug });
    expect(wrapped.id).toBe('email');
    expect(wrapped.isAvailable()).toBe(true);
    await wrapped.deliver({} as ChannelContext, { source: 'requests' } as StoredNotification);
    expect(deliver).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledTimes(1);
  });
});
