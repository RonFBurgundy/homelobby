import { Writable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { AuthUser, RequestStatus } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { getIdentity, resolveUser, upsertIdentity } from '../services/identity/index.js';
import {
  createNotificationService,
  createNotificationSourceRegistry,
  listNotifications,
  type NotificationLogger,
} from '../services/notifications/index.js';
import {
  createRequestSourceRegistry,
  createRequestStatusWatcher,
  type RequestSource,
  type RequestStatusWatcher,
  type WatchedRequest,
} from '../services/requests/index.js';
import {
  createWebhookAdapterRegistry,
  isWebhookSlug,
  type WebhookAdapter,
} from '../services/webhooks/index.js';
import {
  INBOUND_WEBHOOK_BODY_LIMIT,
  inboundWebhookSecretEnvName,
  registerHooksRoutes,
  secretsMatch,
} from '../routes/hooks.js';
import { createDefaultWebhookAdapterRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

const SECRET = 'a'.repeat(8) + 'b'.repeat(8) + 'c1d2e3f4';
const FAKE_SECRET = 'fakeflix-secret-0123456789abcdef';
const silent: NotificationLogger & { debug: () => void } = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

function seerrBody(
  event: string,
  over: { id?: string; username?: string; email?: string; mediaStatus?: string; subject?: string } = {},
): Record<string, unknown> {
  return {
    notification_type: event,
    subject: over.subject ?? 'Dune (2021)',
    notifyuser_username: 'someone-else',
    notifyuser_email: 'someone-else@example.com',
    media: { media_type: 'movie', tmdbId: '438631', status: over.mediaStatus ?? 'PROCESSING' },
    request: {
      request_id: over.id ?? '42',
      requestedBy_username: over.username ?? 'alice',
      requestedBy_email: over.email ?? 'alice@example.com',
    },
  };
}

const fakeflixAdapter: WebhookAdapter = {
  integration: 'fakeflix',
  sourceId: 'fakeflix',
  parse(body) {
    const b = body as { id?: unknown; state?: unknown; user?: unknown };
    if (typeof b.id !== 'string' || typeof b.state !== 'string') throw new Error('bad payload');
    if (b.state === 'noop') return { ignored: 'noop' };
    return [
      {
        externalId: b.id,
        owner: { integration: 'fakeflix', externalId: String(b.user ?? '') },
        title: 'Fake Movie',
        status: b.state as RequestStatus,
        link: '#/requests',
        updatedAt: new Date().toISOString(),
      },
    ];
  },
};

function source(id: string, items: () => WatchedRequest[] = () => []): RequestSource {
  return {
    id,
    label: id,
    domain: 'media',
    mediaTypes: ['movie'],
    nativeInbox: false,
    isConfigured: () => true,
    listRecent: async () => [],
    listForWatch: async () => items(),
  };
}

describe('inbound webhooks', () => {
  let db: Database.Database;
  let app: FastifyInstance;
  let alice: AuthUser;
  let watcher: RequestStatusWatcher;
  let pollItems: WatchedRequest[];
  const logLines: string[] = [];

  async function setup(
    env: Record<string, string | undefined> = {
      INBOUND_WEBHOOK_SECRET_SEERR: SECRET,
      INBOUND_WEBHOOK_SECRET_FAKEFLIX: FAKE_SECRET,
    },
  ): Promise<void> {
    const notifSources = createNotificationSourceRegistry();
    for (const id of ['seerr', 'fakeflix']) {
      notifSources.register({ source: id, label: id, emailByDefault: false });
    }
    const service = createNotificationService({
      db,
      sources: notifSources,
      channels: [],
      prefs: () => ({ notificationEmail: {} }),
      logger: silent,
    } as unknown as Parameters<typeof createNotificationService>[0]);
    const requestSources = createRequestSourceRegistry();
    requestSources.register(source('seerr', () => pollItems));
    requestSources.register(source('fakeflix'));
    watcher = createRequestStatusWatcher({
      db,
      sources: () => requestSources.list(),
      notify: service.notify,
      resolveUser,
      log: silent,
      intervalMs: 180_000,
    });
    const adapters = createDefaultWebhookAdapterRegistry(createTestShared());
    adapters.register(fakeflixAdapter);
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb): void {
        logLines.push(chunk.toString('utf8'));
        cb();
      },
    });
    app = Fastify({ logger: { level: 'debug', stream: sink } });
    await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
    await registerHooksRoutes(app, { adapters, requestSources, watcher, env });
    await app.ready();
  }

  const poll = (): Promise<void> => watcher.run({ notify: vi.fn(), logger: silent });

  function post(
    integration: string,
    body: unknown,
    headers: Record<string, string> = { authorization: `Bearer ${SECRET}` },
  ) {
    return app.inject({
      method: 'POST',
      url: `/api/hooks/${integration}`,
      headers: { 'content-type': 'application/json', ...headers },
      payload: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  const notifications = (): ReturnType<typeof listNotifications>['items'] =>
    listNotifications(db, alice.id, { limit: 50 }).items;

  const seerrItem = (status: RequestStatus): WatchedRequest => ({
    externalId: '42',
    owner: { integration: 'seerr', username: 'alice' },
    title: 'Dune (2021)',
    status,
    link: '#/requests',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  beforeEach(() => {
    vi.clearAllMocks();
    logLines.length = 0;
    pollItems = [];
    db = openDatabase(':memory:');
    alice = upsertUser(db, {
      plexUserId: '9100',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    upsertIdentity(db, {
      userId: alice.id,
      integration: 'seerr',
      externalId: '7',
      username: 'alice',
      email: 'alice@example.com',
    });
    upsertIdentity(db, { userId: alice.id, integration: 'fakeflix', externalId: '1000' });
  });
  afterEach(async () => {
    await app.close();
    db.close();
  });

  describe('security', () => {
    it('returns 404 for an integration whose secret is unset, and for unknown integrations', async () => {
      await setup({});
      expect((await post('seerr', seerrBody('MEDIA_AVAILABLE'))).statusCode).toBe(404);
      expect((await post('nope', seerrBody('MEDIA_AVAILABLE'))).statusCode).toBe(404);
      expect((await post('..%2Fadmin', {})).statusCode).toBe(404);
      expect(notifications()).toHaveLength(0);
    });

    it('treats a too-short secret as not configured', async () => {
      await setup({ INBOUND_WEBHOOK_SECRET_SEERR: 'short' });
      const res = await post('seerr', seerrBody('MEDIA_AVAILABLE'), { authorization: 'Bearer short' });
      expect(res.statusCode).toBe(404);
    });

    it('returns 401 for a missing, wrong, or malformed Authorization header', async () => {
      await setup();
      const body = seerrBody('MEDIA_AVAILABLE');
      expect((await post('seerr', body, {})).statusCode).toBe(401);
      expect((await post('seerr', body, { authorization: 'Bearer wrong' })).statusCode).toBe(401);
      expect((await post('seerr', body, { authorization: SECRET })).statusCode).toBe(401);
      expect((await post('seerr', body, { authorization: `Basic ${SECRET}` })).statusCode).toBe(401);
      expect((await post('seerr', body, { authorization: `Bearer ${SECRET}x` })).statusCode).toBe(401);
      expect((await post('seerr', body, { authorization: `Bearer ${FAKE_SECRET}` })).statusCode).toBe(401);
      expect(notifications()).toHaveLength(0);
    });

    it('authenticates before parsing: a bad secret with malformed JSON is 401, not 400', async () => {
      await setup();
      const res = await post('seerr', '{not json', { authorization: 'Bearer wrong' });
      expect(res.statusCode).toBe(401);
    });

    it('compares secrets in constant time on equal-length digests', () => {
      expect(secretsMatch(SECRET, SECRET)).toBe(true);
      expect(secretsMatch('x', SECRET)).toBe(false);
      expect(secretsMatch(`${SECRET}extra`, SECRET)).toBe(false);
      expect(secretsMatch('', SECRET)).toBe(false);
    });

    it('rejects bodies over 32 KB with 413', async () => {
      await setup();
      const body = { ...seerrBody('MEDIA_AVAILABLE'), padding: 'x'.repeat(INBOUND_WEBHOOK_BODY_LIMIT + 10) };
      const res = await post('seerr', body);
      expect(res.statusCode).toBe(413);
      expect(res.body).not.toContain('xxxx');
    });

    it('returns a generic 400 for malformed JSON and invalid payloads without echoing input', async () => {
      await setup();
      const bad = await post('seerr', '{"leaky-marker": ');
      expect(bad.statusCode).toBe(400);
      expect(bad.body).not.toContain('leaky-marker');
      const invalid = await post('seerr', {
        notification_type: 'MEDIA_AVAILABLE',
        request: { request_id: 'leaky-marker-id' },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json()).toEqual({ error: 'Bad request' });
      expect((await post('seerr', 'null')).statusCode).toBe(400);
      expect((await post('seerr', '[]')).statusCode).toBe(400);
    });

    it('rate limits to 60 requests per minute per IP', async () => {
      await setup();
      const codes: number[] = [];
      for (let i = 0; i < 62; i += 1) {
        codes.push((await post('seerr', seerrBody('MEDIA_PENDING', { id: String(i + 1) }))).statusCode);
      }
      expect(codes.slice(0, 60).every((c) => c === 200)).toBe(true);
      expect(codes[60]).toBe(429);
      expect(codes[61]).toBe(429);
    });

    it('never logs payload values, emails, or the secret', async () => {
      await setup();
      await post(
        'seerr',
        seerrBody('MEDIA_AVAILABLE', {
          username: 'leaky-marker-user',
          email: 'leaky-marker@example.org',
          subject: 'leaky-marker-title',
        }),
      );
      await post('seerr', '{"leaky-marker": ');
      await post('seerr', seerrBody('MEDIA_AVAILABLE'), { authorization: 'Bearer leaky-marker-wrong' });
      const logs = logLines.join('\n');
      expect(logs).toContain('Inbound webhook');
      expect(logs).not.toContain('leaky-marker');
      expect(logs).not.toContain(SECRET);
    });

    it('does not resolve a user matched only through the username fallback', async () => {
      await setup();
      // Bob signed in via Plex (has a users row) but has no Seerr identity; "bob" is a username guess.
      const bob = upsertUser(db, {
        plexUserId: '9200',
        username: 'bob',
        email: 'bob@example.com',
        thumb: null,
        role: 'user',
      });
      const res = await post('seerr', seerrBody('MEDIA_AVAILABLE', { username: 'bob', email: 'bob@example.com' }));
      expect(res.statusCode).toBe(200);
      expect(listNotifications(db, bob.id, { limit: 50 }).items).toHaveLength(0);
      expect(getIdentity(db, bob.id, 'seerr') ?? null).toBeNull();
    });

    it('does not resolve a seerr identity row written by the fallback', async () => {
      await setup();
      const carol = upsertUser(db, {
        plexUserId: '9300',
        username: 'carol',
        email: 'carol@example.com',
        thumb: null,
        role: 'user',
      });
      upsertIdentity(db, {
        userId: carol.id,
        integration: 'seerr',
        externalId: '55',
        username: 'carol',
        email: 'carol@example.com',
        source: 'fallback',
      });
      await post('seerr', seerrBody('MEDIA_AVAILABLE', { username: 'carol', email: 'carol@example.com' }));
      expect(listNotifications(db, carol.id, { limit: 50 }).items).toHaveLength(0);
    });
  });

  describe('seerr adapter', () => {
    it('notifies the linked requester on MEDIA_AVAILABLE and maps the title', async () => {
      await setup();
      const res = await post('seerr', seerrBody('MEDIA_AVAILABLE'));
      expect(res.statusCode).toBe(200);
      const list = notifications();
      expect(list).toHaveLength(1);
      expect(list[0]?.kind).toBe('request_available');
      expect(list[0]?.title).toBe('Dune (2021): Available');
    });

    it('attributes by requestedBy, never by notifyuser', async () => {
      await setup();
      const body = seerrBody('MEDIA_APPROVED');
      body['notifyuser_username'] = 'alice';
      (body['request'] as Record<string, unknown>)['requestedBy_username'] = 'stranger';
      (body['request'] as Record<string, unknown>)['requestedBy_email'] = 'stranger@example.com';
      await post('seerr', body);
      expect(notifications()).toHaveLength(0);
    });

    it.each([
      ['MEDIA_APPROVED', 'processing'],
      ['MEDIA_AUTO_APPROVED', 'processing'],
      ['MEDIA_DECLINED', 'declined'],
      ['MEDIA_FAILED', 'failed'],
    ])('maps %s to %s', async (event, status) => {
      await setup();
      await post('seerr', seerrBody(event));
      expect(notifications()[0]?.kind).toBe(`request_${status}`);
    });

    it('maps a partially available event', async () => {
      await setup();
      await post('seerr', seerrBody('MEDIA_AVAILABLE', { mediaStatus: 'PARTIALLY_AVAILABLE' }));
      expect(notifications()[0]?.kind).toBe('request_partially_available');
    });

    it('ignores unsupported events and ownerless payloads with 200', async () => {
      await setup();
      const other = await post('seerr', seerrBody('ISSUE_CREATED'));
      expect(other.statusCode).toBe(200);
      expect(other.json()).toEqual({ status: 'ignored' });
      const ownerless = await post('seerr', seerrBody('MEDIA_AVAILABLE', { username: '', email: '' }));
      expect(ownerless.json()).toEqual({ status: 'ignored' });
      expect(notifications()).toHaveLength(0);
    });

    it('does not notify on MEDIA_PENDING but records a snapshot', async () => {
      await setup();
      await post('seerr', seerrBody('MEDIA_PENDING'));
      expect(notifications()).toHaveLength(0);
      const row = db.prepare('SELECT status FROM request_status_snapshots WHERE source = ?').get('seerr');
      expect(row).toEqual({ status: 'pending' });
    });
  });

  describe('poll and push consistency', () => {
    it('push then poll of the same status yields one notification', async () => {
      await setup();
      await post('seerr', seerrBody('MEDIA_AVAILABLE'));
      pollItems = [seerrItem('available')];
      await poll();
      await poll();
      expect(notifications()).toHaveLength(1);
    });

    it('poll then push yields one notification', async () => {
      await setup();
      pollItems = [seerrItem('pending')];
      await poll(); // seeds
      pollItems = [seerrItem('available')];
      await poll();
      expect(notifications()).toHaveLength(1);
      await post('seerr', seerrBody('MEDIA_AVAILABLE'));
      await post('seerr', seerrBody('MEDIA_AVAILABLE'));
      expect(notifications()).toHaveLength(1);
    });

    it('push then poll across a transition notifies each distinct status once', async () => {
      await setup();
      pollItems = [seerrItem('pending')];
      await poll();
      await post('seerr', seerrBody('MEDIA_APPROVED'));
      pollItems = [seerrItem('processing')];
      await poll();
      await post('seerr', seerrBody('MEDIA_AVAILABLE'));
      pollItems = [seerrItem('available')];
      await poll();
      expect(notifications().map((n) => n.kind).sort()).toEqual(['request_available', 'request_processing']);
    });

    it('a stale push does not regress a newer polled snapshot', async () => {
      await setup();
      pollItems = [seerrItem('pending')];
      await poll();
      pollItems = [seerrItem('available')];
      await poll();
      expect(notifications()).toHaveLength(1);
      await post('seerr', seerrBody('MEDIA_APPROVED'));
      await post('seerr', seerrBody('MEDIA_PENDING'));
      const row = db
        .prepare('SELECT status, transition_seq AS seq FROM request_status_snapshots WHERE source = ?')
        .get('seerr');
      expect(row).toEqual({ status: 'available', seq: 1 });
      pollItems = [seerrItem('available')];
      await poll();
      expect(notifications()).toHaveLength(1);
    });

    it('a stale pending push after processing does not cause a duplicate approval', async () => {
      await setup();
      await post('seerr', seerrBody('MEDIA_APPROVED'));
      await post('seerr', seerrBody('MEDIA_PENDING'));
      pollItems = [seerrItem('processing')];
      await poll();
      expect(notifications()).toHaveLength(1);
    });

    it('a push for a never-polled request creates its snapshot and notifies (first-seen rules)', async () => {
      await setup();
      await post('seerr', seerrBody('MEDIA_AVAILABLE', { id: '77' }));
      const row = db
        .prepare('SELECT status, user_id AS userId FROM request_status_snapshots WHERE external_id = ?')
        .get('77');
      expect(row).toEqual({ status: 'available', userId: alice.id });
      expect(notifications()).toHaveLength(1);
    });

    it('a fake adapter works end to end with no core edits', async () => {
      await setup();
      const headers = { authorization: `Bearer ${FAKE_SECRET}` };
      const res = await post('fakeflix', { id: 'ff-1', state: 'available', user: '1000' }, headers);
      expect(res.statusCode).toBe(200);
      expect(notifications()).toHaveLength(1);
      expect(notifications()[0]?.title).toBe('Fake Movie: Available');
      await post('fakeflix', { id: 'ff-1', state: 'available', user: '1000' }, headers);
      expect(notifications()).toHaveLength(1);
      expect((await post('fakeflix', { id: 'ff-2', state: 'noop' }, headers)).json()).toEqual({ status: 'ignored' });
      expect((await post('fakeflix', { nope: true }, headers)).statusCode).toBe(400);
      // The seerr secret does not open the fakeflix hook.
      expect((await post('fakeflix', { id: 'x', state: 'available' })).statusCode).toBe(401);
    });
  });

  describe('registry', () => {
    it('validates slugs and rejects duplicates', () => {
      const registry = createWebhookAdapterRegistry();
      registry.register(fakeflixAdapter);
      expect(() => registry.register(fakeflixAdapter)).toThrow(/already registered/);
      expect(() => registry.register({ ...fakeflixAdapter, integration: 'Bad-Slug' })).toThrow(/Invalid/);
      expect(isWebhookSlug('seerr')).toBe(true);
      expect(isWebhookSlug('a/b')).toBe(false);
      expect(registry.get('fakeflix')).toBe(fakeflixAdapter);
      expect(createDefaultWebhookAdapterRegistry(createTestShared()).get('seerr')?.sourceId).toBe('seerr');
      expect(inboundWebhookSecretEnvName('seerr')).toBe('INBOUND_WEBHOOK_SECRET_SEERR');
    });
  });
});

describe('inbound webhooks in the full app', () => {
  it('is mounted, needs no session or CSRF, and is disabled (404) without a secret', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const db = openDatabase(':memory:');
    const app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
      inboundWebhookEnv: { INBOUND_WEBHOOK_SECRET_SEERR: SECRET },
    });
    try {
      const noAuth = await app.inject({ method: 'POST', url: '/api/hooks/seerr', payload: {} });
      expect(noAuth.statusCode).toBe(401);
      const ok = await app.inject({
        method: 'POST',
        url: '/api/hooks/seerr',
        headers: { authorization: `Bearer ${SECRET}` },
        payload: seerrBody('MEDIA_PENDING'),
      });
      expect(ok.statusCode).toBe(200);
      const disabled = await app.inject({ method: 'POST', url: '/api/hooks/fakeflix', payload: {} });
      expect(disabled.statusCode).toBe(404);
    } finally {
      await app.close();
      db.close();
    }
  });
});
