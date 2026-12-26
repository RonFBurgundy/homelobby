import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type Database from 'better-sqlite3';
import type { AuthUser, RequestStatus } from '@homelobby/shared';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient } from '../providers/index.js';
import { getIdentity, resolveUser, upsertIdentity } from '../services/identity/index.js';
import {
  createNotificationService,
  createNotificationSourceRegistry,
  listNotifications,
  type AvailabilityWatcher,
  type NotificationLogger,
} from '../services/notifications/index.js';
import {
  createRequestSourceRegistry,
  createRequestStatusWatcher,
  createSeerrRequestSource,
  pruneRequestStatusSnapshots,
  resolveRequestWatchIntervalMs,
  type RequestSource,
  type WatchedRequest,
} from '../services/requests/index.js';
import { createDefaultNotificationSourceRegistry, createDefaultWatcherRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

const log: NotificationLogger & { debug: Mock<(obj: object, msg: string) => void>; warn: Mock<(obj: object, msg: string) => void> } = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

function watched(id: string, status: RequestStatus, owner: Partial<WatchedRequest['owner']> = {}): WatchedRequest {
  return {
    externalId: id,
    owner: { integration: 'fakeflix', username: 'alice', externalId: '1000', ...owner },
    title: `Title ${id}`,
    status,
    link: '#/requests',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

function fakeSource(
  id: string,
  items: () => WatchedRequest[] | Promise<WatchedRequest[]>,
  extra: Partial<RequestSource> = {},
): RequestSource & { listForWatch: Mock<() => Promise<WatchedRequest[]>> } {
  const listForWatch = vi.fn(async () => items());
  return {
    id,
    label: id,
    domain: 'media',
    mediaTypes: ['movie'],
    nativeInbox: false,
    isConfigured: () => true,
    listRecent: vi.fn(async () => []),
    listForWatch,
    ...extra,
  } as RequestSource & { listForWatch: Mock<() => Promise<WatchedRequest[]>> };
}

describe('request status watcher', () => {
  let db: Database.Database;
  let alice: AuthUser;

  beforeEach(() => {
    vi.clearAllMocks();
    db = openDatabase(':memory:');
    alice = upsertUser(db, {
      plexUserId: '9100',
      username: 'Alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    upsertIdentity(db, { userId: alice.id, integration: 'fakeflix', externalId: '1000' });
  });
  afterEach(() => db.close());

  function build(
    sources: RequestSource[],
    ids: string[] = sources.map((s) => s.id),
    resolve: typeof resolveUser = resolveUser,
  ) {
    const notifSources = createNotificationSourceRegistry();
    for (const id of new Set(ids)) notifSources.register({ source: id, label: id, emailByDefault: false });
    const service = createNotificationService({
      db,
      sources: notifSources,
      channels: [],
      prefs: () => ({ notificationEmail: {} }),
      logger: log,
    } as unknown as Parameters<typeof createNotificationService>[0]);
    const watcher = createRequestStatusWatcher({
      db,
      sources: () => sources,
      notify: service.notify,
      resolveUser: resolve,
      log,
      intervalMs: 180_000,
    });
    const run = (): Promise<void> => watcher.run({ notify: service.notify, logger: log });
    return { watcher, run };
  }

  it('seeds silently on first run, then notifies once on pending -> processing', async () => {
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [watched('1', status)]);
    const { run } = build([src]);
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(0);

    status = 'processing';
    await run();
    await run();
    const list = listNotifications(db, alice.id, { limit: 50 }).items;
    expect(list).toHaveLength(1);
    expect(list[0]?.title).toBe('Title 1: Approved');
    expect(list[0]?.kind).toBe('request_processing');
    expect(list[0]?.link).toBe('#/requests');
  });

  it('notifies on processing -> available but not pending -> downloading', async () => {
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [watched('1', status)]);
    const { run } = build([src]);
    await run();
    status = 'downloading';
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(0);
    status = 'available';
    await run();
    const list = listNotifications(db, alice.id, { limit: 50 }).items;
    expect(list).toHaveLength(1);
    expect(list[0]?.kind).toBe('request_available');
  });

  it('inserts unknown non-notifiable requests after seeding without notifying', async () => {
    let items = [watched('1', 'pending')];
    const src = fakeSource('fakeflix', () => items);
    const { run } = build([src]);
    await run();
    items = [watched('2', 'downloading'), ...items];
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM request_status_snapshots').get()).toEqual({ n: 2 });
  });

  it('notifies once for a request first seen already in a notifiable status', async () => {
    let items = [watched('1', 'pending')];
    const src = fakeSource('fakeflix', () => items);
    const { run } = build([src]);
    await run();
    items = [watched('2', 'processing', { alternates: [] }), ...items];
    await run();
    await run();
    const list = listNotifications(db, alice.id, { limit: 50 }).items;
    expect(list).toHaveLength(1);
    expect(list[0]?.kind).toBe('request_processing');
  });

  it('skips notify for an unknown owner but still updates the snapshot', async () => {
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [watched('1', status, { username: 'nobody', externalId: '2000' })]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM user_notifications').get()).toEqual({ n: 0 });
    // The transition is not consumed: the previous status is kept so it can be retried.
    expect(db.prepare("SELECT status FROM request_status_snapshots WHERE external_id = '1'").get()).toEqual({
      status: 'pending',
    });
    expect(log.debug).toHaveBeenCalled();
  });

  it('delivers a transition once the owner becomes resolvable (unresolved owner is retried)', async () => {
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [watched('1', status, { username: 'ghost', externalId: '55' })]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(0);
    upsertIdentity(db, { userId: alice.id, integration: 'fakeflix', externalId: '55', username: 'ghost' });
    await run();
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(1);
  });

  it('keeps the previous status when notify throws and retries on the next run', async () => {
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [watched('1', status, { externalId: '55' })]);
    upsertIdentity(db, { userId: alice.id, integration: 'fakeflix', externalId: '55' });
    const notifSources = createNotificationSourceRegistry();
    notifSources.register({ source: 'fakeflix', label: 'fakeflix', emailByDefault: false });
    const service = createNotificationService({
      db,
      sources: notifSources,
      channels: [],
      prefs: () => ({ notificationEmail: {} }),
      logger: log,
    } as unknown as Parameters<typeof createNotificationService>[0]);
    let fail = true;
    const notify: typeof service.notify = async (...args) => {
      if (fail) throw new Error('boom');
      return service.notify(...args);
    };
    const watcher = createRequestStatusWatcher({ db, sources: () => [src], notify, resolveUser, log, intervalMs: 180_000 });
    const run = (): Promise<void> => watcher.run({ notify, logger: log });
    await run();
    status = 'available';
    await run();
    expect(db.prepare("SELECT status FROM request_status_snapshots WHERE external_id = '1'").get()).toEqual({
      status: 'pending',
    });
    fail = false;
    await run();
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(1);
    expect(db.prepare("SELECT status FROM request_status_snapshots WHERE external_id = '1'").get()).toEqual({
      status: 'available',
    });
  });

  it('notifies again when a request repeats a notifiable status (distinct dedupe per transition)', async () => {
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [watched('1', status, { externalId: '55' })]);
    upsertIdentity(db, { userId: alice.id, integration: 'fakeflix', externalId: '55' });
    const { run } = build([src]);
    await run();
    for (const next of ['available', 'processing', 'available'] as RequestStatus[]) {
      status = next;
      await run();
      await run();
    }
    const kinds = listNotifications(db, alice.id, { limit: 50 }).items.map((n) => n.kind).sort();
    expect(kinds).toEqual(['request_available', 'request_available', 'request_processing']);
  });

  it('falls back to a case-insensitive username match without persisting an identity', async () => {
    db.prepare('DELETE FROM external_identities').run();
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [
      watched('1', status, {
        username: 'ALICE',
        externalId: '77',
        alternates: [{ integration: 'plex', externalId: 'unknown-plex' }],
      }),
    ]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(1);
    expect(getIdentity(db, alice.id, 'fakeflix')).toBeNull();
    expect(resolveUser(db, 'fakeflix', { externalId: '77' })).toBeNull();
  });

  it('does not use the username fallback for a non-Plex upstream user', async () => {
    db.prepare('DELETE FROM external_identities').run();
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [watched('1', status, { username: 'ALICE', externalId: '77' })]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(0);
    expect(getIdentity(db, alice.id, 'fakeflix')).toBeNull();
  });

  it('resolves by plex id first, even when the upstream username matches someone else', async () => {
    const bob = upsertUser(db, { plexUserId: '9200', username: 'bobby', email: null, thumb: null, role: 'user' });
    upsertIdentity(db, { userId: alice.id, integration: 'plex', externalId: '9100', username: 'Alice' });
    upsertIdentity(db, { userId: bob.id, integration: 'plex', externalId: '9200', username: 'bobby' });
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [
      watched('1', status, {
        username: 'bobby',
        externalId: '12',
        alternates: [{ integration: 'plex', externalId: '9100' }],
      }),
    ]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(1);
    expect(listNotifications(db, bob.id, { limit: 50 }).items).toHaveLength(0);
  });

  it('never overwrites a different existing identity through the username fallback', async () => {
    upsertIdentity(db, { userId: alice.id, integration: 'fakeflix', externalId: '11', username: 'Alice' });
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [
      watched('1', status, {
        username: 'zzz-other',
        externalId: '99',
        alternates: [{ integration: 'plex', externalId: 'unknown-plex' }],
      }),
    ]);
    db.prepare('UPDATE users SET username = ? WHERE id = ?').run('zzz-other', alice.id);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(getIdentity(db, alice.id, 'fakeflix')?.externalId).toBe('11');
  });

  it('does not bind the request to a user whose stored identity is a different upstream account', async () => {
    upsertIdentity(db, { userId: alice.id, integration: 'fakeflix', externalId: '11', username: 'Someone Else' });
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [
      watched('1', status, {
        username: 'alice',
        externalId: '99',
        alternates: [{ integration: 'plex', externalId: 'unknown-plex' }],
      }),
    ]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(0);
    expect(getIdentity(db, alice.id, 'fakeflix')?.externalId).toBe('11');
  });

  it('does not steal an upstream id that is already mapped to another user', async () => {
    const bob = upsertUser(db, { plexUserId: '9300', username: 'bobby', email: null, thumb: null, role: 'user' });
    db.prepare('DELETE FROM external_identities').run();
    upsertIdentity(db, { userId: bob.id, integration: 'fakeflix', externalId: '99', username: 'bobby' });
    let status: RequestStatus = 'pending';
    // resolveUser misses (stub), so only the username fallback could bind this request to alice.
    const src = fakeSource('fakeflix', () => [
      watched('1', status, {
        username: 'alice',
        externalId: '99',
        alternates: [{ integration: 'plex', externalId: 'unknown-plex' }],
      }),
    ]);
    const { run } = build([src], ['fakeflix'], () => null);
    await run();
    status = 'available';
    await run();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(0);
    expect(
      db.prepare("SELECT user_id FROM external_identities WHERE integration = 'fakeflix'").get(),
    ).toEqual({ user_id: bob.id });
  });

  it('never persists a username-fallback match as an identity', async () => {
    db.prepare('DELETE FROM external_identities').run();
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [
      watched('1', status, {
        username: 'alice',
        externalId: '77',
        alternates: [{ integration: 'plex', externalId: 'unknown-plex' }],
      }),
    ]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM external_identities WHERE integration = 'fakeflix'").get()).toEqual({ n: 0 });
  });

  it('a stale poll result never moves a pushed-available snapshot backwards or double-notifies', async () => {
    const src = fakeSource('fakeflix', () => []);
    const { watcher } = build([src]);
    const fetchedAt = new Date(Date.now() - 5).toISOString();
    await watcher.applyObservation(src, watched('1', 'pending'), { mode: 'push' });
    expect(await watcher.applyObservation(src, watched('1', 'processing'), { mode: 'poll' })).toBe('notified');
    expect(await watcher.applyObservation(src, watched('1', 'available'), { mode: 'push' })).toBe('notified');
    // A poll that fetched before the webhook arrived is applied after it.
    expect(
      await watcher.applyObservation(src, watched('1', 'processing'), { mode: 'poll', fetchedAt }),
    ).toBe('stale');
    expect(
      await watcher.applyObservation(src, watched('1', 'available'), { mode: 'poll', fetchedAt }),
    ).toBe('recorded');
    const kinds = listNotifications(db, alice.id, { limit: 50 })
      .items.map((n) => n.kind)
      .sort();
    expect(kinds).toEqual(['request_available', 'request_processing']);
  });

  it('does not guess when the username matches several users', async () => {
    db.prepare('UPDATE users SET username = ? WHERE id = ?').run('alice', alice.id);
    upsertUser(db, { plexUserId: '9101', username: 'ALICE', email: null, thumb: null, role: 'user' });
    let status: RequestStatus = 'pending';
    const src = fakeSource('fakeflix', () => [
      watched('1', status, {
        externalId: '3000',
        alternates: [{ integration: 'plex', externalId: 'unknown-plex' }],
      }),
    ]);
    const { run } = build([src]);
    await run();
    status = 'available';
    await run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM user_notifications').get()).toEqual({ n: 0 });
  });

  it('never polls nativeInbox, selfNotifies, unconfigured or listForWatch-less sources', async () => {
    const native = fakeSource('native', () => [], { nativeInbox: true });
    const selfie = fakeSource('selfie', () => [], { selfNotifies: true });
    const off = fakeSource('off', () => [], { isConfigured: () => false });
    const none: RequestSource = {
      id: 'none',
      label: 'none',
      domain: 'media',
      mediaTypes: [],
      nativeInbox: false,
      isConfigured: () => true,
      listRecent: async () => [],
    };
    const { run } = build([native, selfie, off, none]);
    await run();
    expect(native.listForWatch).not.toHaveBeenCalled();
    expect(selfie.listForWatch).not.toHaveBeenCalled();
    expect(off.listForWatch).not.toHaveBeenCalled();
  });

  it('a failing source does not block another', async () => {
    const bad = fakeSource('bad', () => Promise.reject(new Error('upstream down')));
    let status: RequestStatus = 'pending';
    const good = fakeSource('good', () => [watched('1', status)]);
    const { run } = build([bad, good]);
    await run();
    status = 'available';
    await run();
    expect(log.warn).toHaveBeenCalled();
    expect(listNotifications(db, alice.id, { limit: 50 }).items).toHaveLength(1);
  });

  it('a fakeflix source registered through the registry notifies end to end with default registries', async () => {
    const registry = createRequestSourceRegistry();
    let status: RequestStatus = 'processing';
    registry.register(fakeSource('fakeflix', () => [watched('9', status)]));
    const notifSources = createDefaultNotificationSourceRegistry(createTestShared());
    notifSources.register({ source: 'fakeflix', label: 'Fakeflix', emailByDefault: false });
    expect(notifSources.get('seerr')?.label).toBe('Movies & TV');
    const service = createNotificationService({
      db,
      sources: notifSources,
      channels: [],
      prefs: () => ({ notificationEmail: {} }),
      logger: log,
    } as unknown as Parameters<typeof createNotificationService>[0]);
    const watcher = createRequestStatusWatcher({
      db,
      sources: () => registry.list(),
      notify: service.notify,
      resolveUser,
      log,
    });
    const reg = createDefaultWatcherRegistry(
      createTestShared({ core: { requestStatusWatcher: watcher as AvailabilityWatcher } }),
    );
    const found = reg.list().find((w) => w.id === 'request-status');
    expect(found).toBeDefined();
    await found?.run({ notify: service.notify, logger: log });
    status = 'declined';
    await found?.run({ notify: service.notify, logger: log });
    const list = listNotifications(db, alice.id, { limit: 50 }).items;
    expect(list).toHaveLength(1);
    expect(list[0]?.source).toBe('fakeflix');
    expect(list[0]?.title).toBe('Title 9: Declined');
  });

  it('lazy titles: zero detail calls without transitions, one when notifying', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      const json = (b: unknown): Response =>
        new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.pathname === '/api/v1/request') {
        return json({
          results: Array.from({ length: 20 }, (_, i) => ({
            id: i + 1,
            status: i === 0 ? approved : 1,
            createdAt: '2026-12-01T00:00:00.000Z',
            requestedBy: { id: 12, plexId: 9100, plexUsername: 'Alice' },
            media: { mediaType: 'movie', tmdbId: 100 + i, status: 1 },
          })),
        });
      }
      return json({ id: 100, title: 'Resolved Movie' });
    });
    let approved = 1;
    const config = loadConfig({
      NODE_ENV: 'test',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    const source = createSeerrRequestSource({ seerr: createSeerrClient({ config, fetchImpl }) });
    upsertIdentity(db, { userId: alice.id, integration: 'plex', externalId: '9100', username: 'Alice' });
    const { run } = build([source], ['seerr']);
    await run();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await run();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    approved = 2;
    fetchImpl.mockClear();
    await run();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const list = listNotifications(db, alice.id, { limit: 50 }).items;
    expect(list).toHaveLength(1);
    expect(list[0]?.title).toBe('Resolved Movie: Approved');
  });

  it('keeps a 100-day-old snapshot so a re-touched fulfilled request is not re-notified', () => {
    const old = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO request_status_snapshots (source, external_id, user_id, status, updated_at) VALUES (?,?,?,?,?)',
    ).run('s', 'fulfilled', null, 'available', old);
    expect(pruneRequestStatusSnapshots(db)).toBe(0);
    expect(db.prepare('SELECT external_id FROM request_status_snapshots').all()).toEqual([
      { external_id: 'fulfilled' },
    ]);
  });

  it('prunes snapshots not seen for 180 days', () => {
    db.prepare(
      "INSERT INTO request_status_snapshots (source, external_id, user_id, status, updated_at) VALUES ('s','old',NULL,'pending','2020-01-01T00:00:00.000Z')",
    ).run();
    db.prepare(
      'INSERT INTO request_status_snapshots (source, external_id, user_id, status, updated_at) VALUES (?,?,?,?,?)',
    ).run('s', 'new', null, 'pending', new Date().toISOString());
    expect(pruneRequestStatusSnapshots(db)).toBe(1);
    expect(db.prepare('SELECT external_id FROM request_status_snapshots').all()).toEqual([
      { external_id: 'new' },
    ]);
  });

  it('bounds the interval env', () => {
    expect(resolveRequestWatchIntervalMs({})).toBe(180_000);
    expect(resolveRequestWatchIntervalMs({ REQUEST_WATCH_INTERVAL_MS: '1000' })).toBe(60_000);
    expect(resolveRequestWatchIntervalMs({ REQUEST_WATCH_INTERVAL_MS: '300000' })).toBe(300_000);
    expect(resolveRequestWatchIntervalMs({ REQUEST_WATCH_INTERVAL_MS: 'abc' })).toBe(180_000);
  });

  it('the seerr source makes one admin call sorted by modification and maps owner and status', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              id: 5,
              status: 2,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-02T00:00:00.000Z',
              requestedBy: { id: 12, plexUsername: 'Alice', email: 'a@example.com' },
              media: { mediaType: 'movie', tmdbId: 603, title: 'The Matrix', status: 3 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const config = loadConfig({
      NODE_ENV: 'test',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    const source = createSeerrRequestSource({ seerr: createSeerrClient({ config, fetchImpl }) });
    const items = (await source.listForWatch?.({ take: 50, log })) ?? [];
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetchImpl.mock.calls[0]?.[0])).searchParams.get('sort')).toBe('modified');
    expect(items).toEqual([
      {
        externalId: '5',
        owner: { integration: 'seerr', externalId: '12', username: 'Alice', email: 'a@example.com' },
        title: 'The Matrix',
        status: 'processing',
        link: '#/requests',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    ]);
  });

  it('the seerr source passes the requester plex id as an alternate owner reference', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              id: 6,
              status: 2,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-02T00:00:00.000Z',
              requestedBy: { id: 12, plexId: 9100, plexUsername: 'Alice' },
              media: { mediaType: 'movie', tmdbId: 603, title: 'The Matrix', status: 3 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const config = loadConfig({
      NODE_ENV: 'test',
      SEERR_URL: 'http://192.168.1.10:5055',
      SEERR_API_KEY: 'seerr-secret-key',
    });
    const source = createSeerrRequestSource({ seerr: createSeerrClient({ config, fetchImpl }) });
    const items = (await source.listForWatch?.({ take: 50, log })) ?? [];
    expect(items[0]?.owner.alternates).toEqual([{ integration: 'plex', externalId: '9100' }]);
  });
});
