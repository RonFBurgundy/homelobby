import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AccountSummaryResponseSchema,
  type AuthUser,
  type QuotaBucket,
  type TrackseerrAutoApprove,
  type TrackseerrQuota,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import type { MediaRequestProvider, MusicRequestProvider } from '../providers/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createNativeQuotaContext,
  createNativeQuotaRegistry,
  createSeerrQuotaSource,
  createTrackseerrQuotaSource,
  loadNativeQuotaGroups,
  type NativeQuotaSource,
} from '../services/quotas/index.js';

const bucket = (used: number, limit: number | null = 5): QuotaBucket => ({
  limit,
  days: 7,
  used,
  remaining: limit === null ? null : Math.max(0, limit - used),
  restricted: limit !== null && used >= limit,
});

const USER = { id: 1, role: 'user' } as unknown as AuthUser;

function fakeSource(
  integration: string,
  load: NativeQuotaSource['load'],
  configured = true,
): NativeQuotaSource {
  return { integration, label: integration.toUpperCase(), isConfigured: () => configured, load };
}

describe('native quota sources', () => {
  it('seerr source maps movie and tv buckets and returns null without a linked user', async () => {
    const quota = {
      seerrUserId: 1,
      email: null,
      requestCount: 3,
      movie: bucket(2),
      tv: bucket(1, null),
    };
    const seerr = {
      isConfigured: true,
      getUserQuotaAndNotifications: vi
        .fn()
        .mockResolvedValueOnce({ quota, notifications: null })
        .mockResolvedValueOnce({ quota: null, notifications: null }),
    } as unknown as MediaRequestProvider;
    const source = createSeerrQuotaSource(seerr);
    const loaded = await source.load(USER);
    expect(loaded?.map((b) => [b.kind, b.label])).toEqual([
      ['movie', 'Movies Quota'],
      ['tv', 'TV Series Quota'],
    ]);
    expect(await source.load(USER)).toBeNull();
  });

  it('trackseerr source maps buckets with approval notes', async () => {
    const quota: TrackseerrQuota = {
      tracks: 50,
      albums: null,
      discographies: 2,
      windowDays: 30,
      used: { tracks: 12, albums: 4, discographies: 2 },
    };
    const autoApprove: TrackseerrAutoApprove = { tracks: true, albums: false, discographies: true };
    const trackseerr = {
      isConfigured: true,
      getAccount: vi.fn().mockResolvedValue({ quota, autoApprove }),
    } as unknown as MusicRequestProvider;
    const loaded = await createTrackseerrQuotaSource(trackseerr).load(USER);
    expect(loaded).toEqual([
      { kind: 'tracks', label: 'Tracks', bucket: { limit: 50, days: 30, used: 12, remaining: 38, restricted: false }, note: 'Auto-approved' },
      { kind: 'albums', label: 'Albums', bucket: { limit: null, days: 30, used: 4, remaining: null, restricted: false }, note: 'Needs approval' },
      { kind: 'discographies', label: 'Discographies', bucket: { limit: 2, days: 30, used: 2, remaining: 0, restricted: true }, note: 'Auto-approved' },
    ]);
  });

  it('shares one upstream call through the per-request context', async () => {
    const getAccount = vi.fn().mockResolvedValue({ quota: null, autoApprove: null });
    const source = createTrackseerrQuotaSource({ isConfigured: true, getAccount } as unknown as MusicRequestProvider);
    const ctx = createNativeQuotaContext();
    await source.load(USER, ctx);
    await source.load(USER, ctx);
    expect(getAccount).toHaveBeenCalledTimes(1);
  });

  it('isolates a failing source, skips unconfigured and empty ones, and keeps registration order', async () => {
    const registry = createNativeQuotaRegistry();
    registry.register(fakeSource('alpha', async () => [{ kind: 'a', label: 'A', bucket: bucket(1) }]));
    registry.register(fakeSource('broken', async () => { throw new Error('boom'); }));
    registry.register(fakeSource('off', async () => [{ kind: 'x', label: 'X', bucket: bucket(0) }], false));
    registry.register(fakeSource('empty', async () => null));
    registry.register(fakeSource('omega', async () => [{ kind: 'o', label: 'O', bucket: bucket(2), note: 'hi' }]));
    const warn = vi.fn();
    const groups = await loadNativeQuotaGroups(registry, USER, { warn });
    expect(groups.map((g) => g.integration)).toEqual(['alpha', 'omega']);
    expect(groups.every((g) => g.source === 'native')).toBe(true);
    expect(groups[1]?.buckets[0]?.note).toBe('hi');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain('broken');
  });

  it('rejects duplicate and non-slug integrations', () => {
    const registry = createNativeQuotaRegistry();
    registry.register(fakeSource('ok', async () => null));
    expect(() => registry.register(fakeSource('ok', async () => null))).toThrow(/already/);
    expect(() => registry.register(fakeSource('Bad Slug', async () => null))).toThrow(/slug/);
  });
});

describe('GET /api/account/summary quotas', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    db?.close();
  });

  it('lists native groups (including a fake integration) before local groups; failures are omitted', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    db = openDatabase(':memory:');
    const user = upsertUser(db, { plexUserId: '9', username: 'u9', email: null, thumb: null, role: 'user' });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      logger: false,
      quotaEnv: {},
      extraNativeQuotaSources: [
        fakeSource('fakeflix', async () => [
          { kind: 'episodes', label: 'Episodes', bucket: bucket(1, 4), note: 'Auto-approved' },
        ]),
        fakeSource('flaky', async () => {
          throw new Error('upstream down');
        }),
      ],
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/account/summary',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    const parsed = AccountSummaryResponseSchema.parse(res.json());
    expect(parsed.quotas.map((q) => `${q.source}:${q.integration}`)).toEqual([
      'native:fakeflix',
      'local:books',
    ]);
    expect(parsed.quotas[0]?.buckets[0]).toMatchObject({ kind: 'episodes', note: 'Auto-approved' });
    expect(parsed.quotas.filter((q) => q.source === 'local').map((q) => q.integration)).toEqual(['books']);
  });
});
