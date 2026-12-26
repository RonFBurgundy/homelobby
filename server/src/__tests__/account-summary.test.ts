import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  AccountSummaryResponseSchema,
  LocalNotificationSourcesResponseSchema,
  SeerrAccountDataSchema,
  TrackseerrAccountDataSchema,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { writeSetting } from '../db/appSettings.js';
import type { MediaRequestProvider, MusicRequestProvider } from '../providers/index.js';
import { TrackseerrAccountMissingError } from '../providers/trackseerr.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createAccountDataRegistry,
  loadAccountData,
  type AccountDataProvider,
} from '../services/accountData/index.js';
import { DISABLED_FEATURES_KEY } from '../services/features/index.js';
import {
  createNativeQuotaContext,
  createSeerrQuotaSource,
  createTrackseerrQuotaSource,
  loadNativeQuotaGroups,
  createNativeQuotaRegistry,
} from '../services/quotas/index.js';
import { createSeerrAccountDataProvider } from '../integrations/seerr/accountData.js';
import { createTrackseerrAccountDataProvider } from '../integrations/trackseerr/accountData.js';

const QUOTA_BUCKET = { limit: 10, days: 7, used: 3, remaining: 7, restricted: false };
const SEERR_QUOTA = {
  seerrUserId: 42,
  email: 'alice@example.com',
  requestCount: 5,
  movie: QUOTA_BUCKET,
  tv: { limit: null, days: 7, used: 2, remaining: null, restricted: false },
};
const SEERR_NOTIFICATIONS = {
  emailEnabled: true,
  discordEnabled: false,
  discordIds: null,
  telegramEnabled: false,
  webPushEnabled: false,
  notificationTypes: {},
};

function seerrStub(): MediaRequestProvider & { getUserQuotaAndNotifications: ReturnType<typeof vi.fn> } {
  return {
    isConfigured: true,
    getUserQuotaAndNotifications: vi.fn(async () => ({ quota: SEERR_QUOTA, notifications: SEERR_NOTIFICATIONS })),
  } as unknown as MediaRequestProvider & { getUserQuotaAndNotifications: ReturnType<typeof vi.fn> };
}

type TrackseerrStub = MusicRequestProvider & {
  getScrobbleConfig: ReturnType<typeof vi.fn>;
  getConcertLocation: ReturnType<typeof vi.fn>;
  getAccount: ReturnType<typeof vi.fn>;
};

function trackseerrStub(overrides: Partial<Record<'getScrobbleConfig' | 'getConcertLocation' | 'getAccount', () => Promise<unknown>>> = {}): TrackseerrStub {
  return {
    isConfigured: true,
    getScrobbleConfig: vi.fn(
      overrides.getScrobbleConfig ??
        (async () => ({
          scrobblingEnabled: true,
          lastfmConnected: false,
          lastfmUsername: null,
          listenbrainzConnected: true,
          listenbrainzUsername: 'alice-lb',
        })),
    ),
    getConcertLocation: vi.fn(overrides.getConcertLocation ?? (async () => null)),
    getAccount: vi.fn(
      overrides.getAccount ??
        (async () => ({
          quota: { tracks: 10, albums: null, discographies: 2, windowDays: 7, used: { tracks: 3, albums: 1, discographies: 0 } },
          autoApprove: { tracks: true, albums: false, discographies: false },
        })),
    ),
  } as unknown as TrackseerrStub;
}

const USER = { id: 1, username: 'alice', role: 'user' } as unknown as AuthUser;

function logger(): { warn: Mock<(obj: object, msg: string) => void> } {
  return { warn: vi.fn() };
}

function fake(
  id: string,
  load: AccountDataProvider['load'],
  extra: Partial<AccountDataProvider> = {},
): AccountDataProvider {
  return { id, isConfigured: () => true, schema: z.record(z.string(), z.unknown()), load, ...extra };
}

describe('loadAccountData', () => {
  it('keys every configured provider by id and skips unconfigured ones without calling them', async () => {
    const off = vi.fn(async () => ({ never: true }));
    const registry = createAccountDataRegistry([
      fake('comics', async () => ({ unread: 2 })),
      fake('quiet', off, { isConfigured: () => false }),
    ]);
    const out = await loadAccountData({ registry, user: USER, quotaCtx: createNativeQuotaContext(), log: logger() });
    expect(out).toEqual({ comics: { unread: 2 } });
    expect(off).not.toHaveBeenCalled();
  });

  it('does not call a provider whose features are all switched off, and omits its slug', async () => {
    const load = vi.fn(async () => ({ x: 1 }));
    const registry = createAccountDataRegistry([
      fake('comics', load, { featureIds: ['comics'] }),
      fake('plain', async () => ({ ok: true })),
    ]);
    const out = await loadAccountData({
      registry,
      user: USER,
      quotaCtx: createNativeQuotaContext(),
      log: logger(),
      features: { canUse: (ids) => !ids.includes('comics') },
    });
    expect(Object.keys(out)).toEqual(['plain']);
    expect(load).not.toHaveBeenCalled();
  });

  it('logs a failing provider by id and leaves it out; the others still load', async () => {
    const log = logger();
    const registry = createAccountDataRegistry([
      fake('broken', async () => {
        throw new Error('upstream down');
      }),
      fake('fine', async () => ({ ok: true })),
    ]);
    const out = await loadAccountData({ registry, user: USER, quotaCtx: createNativeQuotaContext(), log });
    expect(out).toEqual({ fine: { ok: true } });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.warn.mock.calls[0])).toContain('broken');
    expect(JSON.stringify(log.warn.mock.calls[0])).toContain('upstream down');
  });

  it('abandons a provider that runs past the timeout', async () => {
    const log = logger();
    const registry = createAccountDataRegistry([
      fake('slow', () => new Promise(() => undefined)),
      fake('fast', async () => ({ ok: true })),
    ]);
    const out = await loadAccountData({
      registry,
      user: USER,
      quotaCtx: createNativeQuotaContext(),
      log,
      timeoutMs: 20,
    });
    expect(out).toEqual({ fast: { ok: true } });
    expect(JSON.stringify(log.warn.mock.calls[0])).toContain('slow');
    expect(JSON.stringify(log.warn.mock.calls[0])).toContain('timed out');
  });

  it('leaves out a provider whose payload fails its own schema, without echoing the bad value', async () => {
    const log = logger();
    const schema = z.object({ unread: z.number() });
    const registry = createAccountDataRegistry([
      fake('comics', async () => schema.parse({ unread: 'secret-token-123' })),
    ]);
    const out = await loadAccountData({ registry, user: USER, quotaCtx: createNativeQuotaContext(), log });
    expect(out).toEqual({});
    const logged = JSON.stringify(log.warn.mock.calls[0]);
    expect(logged).toContain('comics');
    expect(logged).toContain('unread');
    expect(logged).not.toContain('secret-token-123');
  });

  it('strips fields the provider\'s schema does not declare, so an upstream extra never reaches the response', async () => {
    const registry = createAccountDataRegistry([
      fake('comics', async () => ({ unread: 2, apiToken: 'leaky-upstream-secret' }), {
        schema: z.object({ unread: z.number() }),
      }),
    ]);
    const out = await loadAccountData({ registry, user: USER, quotaCtx: createNativeQuotaContext(), log: logger() });
    expect(out).toEqual({ comics: { unread: 2 } });
    expect(JSON.stringify(out)).not.toContain('leaky-upstream-secret');
  });

  it('leaves out a provider whose raw result fails the declared schema, even if load did not validate', async () => {
    const log = logger();
    const registry = createAccountDataRegistry([
      fake('comics', async () => ({ unread: 'many' }), { schema: z.object({ unread: z.number() }) }),
    ]);
    const out = await loadAccountData({ registry, user: USER, quotaCtx: createNativeQuotaContext(), log });
    expect(out).toEqual({});
    expect(JSON.stringify(log.warn.mock.calls[0])).toContain('comics');
    expect(JSON.stringify(log.warn.mock.calls[0])).not.toContain('many');
  });

  it('rejects a duplicate or malformed provider id', () => {
    const registry = createAccountDataRegistry([fake('comics', async () => ({}))]);
    expect(() => registry.register(fake('comics', async () => ({})))).toThrow(/already/);
    expect(() => registry.register(fake('Bad Id', async () => ({})))).toThrow(/Invalid/);
  });
});

describe('built-in account data providers', () => {
  it('seerr and the seerr quota source share one upstream call through the quota context', async () => {
    const seerr = seerrStub();
    const quotaCtx = createNativeQuotaContext();
    const registry = createNativeQuotaRegistry();
    registry.register(createSeerrQuotaSource(seerr));
    const [groups, data] = await Promise.all([
      loadNativeQuotaGroups(registry, USER, logger(), quotaCtx),
      loadAccountData({
        registry: createAccountDataRegistry([createSeerrAccountDataProvider(seerr)]),
        user: USER,
        quotaCtx,
        log: logger(),
      }),
    ]);
    expect(seerr.getUserQuotaAndNotifications).toHaveBeenCalledTimes(1);
    expect(groups[0]?.integration).toBe('seerr');
    expect(SeerrAccountDataSchema.parse(data.seerr).quota?.seerrUserId).toBe(42);
  });

  it('trackseerr and its quota source share one account call through the quota context', async () => {
    const trackseerr = trackseerrStub();
    const quotaCtx = createNativeQuotaContext();
    const registry = createNativeQuotaRegistry();
    registry.register(createTrackseerrQuotaSource(trackseerr));
    await Promise.all([
      loadNativeQuotaGroups(registry, USER, logger(), quotaCtx),
      loadAccountData({
        registry: createAccountDataRegistry([createTrackseerrAccountDataProvider(trackseerr)]),
        user: USER,
        quotaCtx,
        log: logger(),
      }),
    ]);
    expect(trackseerr.getAccount).toHaveBeenCalledTimes(1);
  });

  it('seerr sends null quota and notifications when its upstream call fails', async () => {
    const seerr = seerrStub();
    seerr.getUserQuotaAndNotifications.mockRejectedValue(new Error('boom'));
    const log = logger();
    const out = await loadAccountData({
      registry: createAccountDataRegistry([createSeerrAccountDataProvider(seerr)]),
      user: USER,
      quotaCtx: createNativeQuotaContext(),
      log,
    });
    expect(out.seerr).toEqual({ quota: null, notifications: null });
    expect(log.warn).toHaveBeenCalled();
  });

  it('trackseerr keeps the other fields when one call fails, and flags a missing account', async () => {
    const trackseerr = trackseerrStub({
      getConcertLocation: async () => {
        throw new Error('geo down');
      },
      getAccount: async () => {
        throw new TrackseerrAccountMissingError(401, 'Unknown user');
      },
    });
    const log = logger();
    const out = await loadAccountData({
      registry: createAccountDataRegistry([createTrackseerrAccountDataProvider(trackseerr)]),
      user: USER,
      quotaCtx: createNativeQuotaContext(),
      log,
    });
    const data = TrackseerrAccountDataSchema.parse(out.trackseerr);
    expect(data.accountLinked).toBe(false);
    expect(data.requiresUserAuth).toBe(false);
    expect(data.scrobbles?.listenbrainzUsername).toBe('alice-lb');
    expect(data.location).toBeNull();
    expect(data.quota).toBeNull();
    expect(data.username).toBe('alice');
    // The unexpected failure is logged; the expected "no account" one is not.
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/account/summary integrations', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;
  let lastSources: string[] = [];
  afterEach(async () => {
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
  });

  async function summary(opts: {
    readonly seerr?: MediaRequestProvider;
    readonly trackseerr?: MusicRequestProvider;
    readonly extra?: readonly AccountDataProvider[];
    readonly disabledFeatures?: readonly string[];
    readonly timeoutMs?: number;
    readonly role?: 'admin' | 'user';
  }): Promise<z.infer<typeof AccountSummaryResponseSchema>> {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    db = openDatabase(':memory:');
    if (opts.disabledFeatures) writeSetting(db, DISABLED_FEATURES_KEY, opts.disabledFeatures);
    const user = upsertUser(db, { plexUserId: '9', username: 'alice', email: null, thumb: null, role: opts.role ?? 'user' });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      logger: false,
      quotaEnv: {},
      ...(opts.seerr ? { seerr: opts.seerr } : {}),
      ...(opts.trackseerr ? { trackseerr: opts.trackseerr } : {}),
      ...(opts.extra ? { extraAccountDataProviders: opts.extra } : {}),
      ...(opts.timeoutMs !== undefined ? { accountDataTimeoutMs: opts.timeoutMs } : {}),
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/account/summary',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(res.statusCode).toBe(200);
    const sourcesRes = await app.inject({
      method: 'GET',
      url: '/api/account/notifications/sources',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    expect(sourcesRes.statusCode).toBe(200);
    lastSources = LocalNotificationSourcesResponseSchema.parse(sourcesRes.json()).sources.map((x) => x.source);
    return AccountSummaryResponseSchema.parse(res.json());
  }

  it('has no integration slugs when nothing is configured', async () => {
    const out = await summary({});
    expect(out.integrations).toEqual({});
    expect(out.user.username).toBe('alice');
    expect(out).not.toHaveProperty('seerr');
    expect(out).not.toHaveProperty('trackseerr');
    expect(out).not.toHaveProperty('localQuotas');
  });

  it('has only the configured integration, then both', async () => {
    const one = await summary({ seerr: seerrStub() });
    expect(Object.keys(one.integrations)).toEqual(['seerr']);
    await app?.close();
    db?.close();
    const both = await summary({ seerr: seerrStub(), trackseerr: trackseerrStub() });
    expect(Object.keys(both.integrations).sort()).toEqual(['seerr', 'trackseerr']);
    expect(TrackseerrAccountDataSchema.parse(both.integrations.trackseerr).accountLinked).toBe(true);
    // Each built-in group carries the icon the account page shows for it.
    expect(both.quotas.map((q) => [q.integration, q.icon])).toEqual([
      ['seerr', 'film'],
      ['trackseerr', 'music'],
      ['books', 'book'],
    ]);
  });

  it('asks Seerr once even though the quota source and the account data both need it', async () => {
    const seerr = seerrStub();
    await summary({ seerr });
    expect(seerr.getUserQuotaAndNotifications).toHaveBeenCalledTimes(1);
  });

  it('does not call a switched-off feature\'s provider and leaves its slug out', async () => {
    const trackseerr = trackseerrStub();
    const out = await summary({ seerr: seerrStub(), trackseerr, disabledFeatures: ['music'] });
    expect(Object.keys(out.integrations)).toEqual(['seerr']);
    expect(trackseerr.getScrobbleConfig).not.toHaveBeenCalled();
    expect(trackseerr.getConcertLocation).not.toHaveBeenCalled();
  });

  it('lists a notification source only while one of its features is configured and on', async () => {
    const sources = async (opts: Parameters<typeof summary>[0]): Promise<string[]> => {
      await summary(opts);
      return lastSources;
    };
    expect(await sources({})).toEqual([]);
    await app?.close();
    db?.close();
    expect(await sources({ seerr: seerrStub() })).toEqual(['seerr']);
    await app?.close();
    db?.close();
    expect(await sources({ seerr: seerrStub(), disabledFeatures: ['movies_tv'] })).toEqual([]);
  });

  it('lists an admin-only notification source for admins and hides it from other users', async () => {
    const sources = async (opts: Parameters<typeof summary>[0]): Promise<string[]> => {
      await summary(opts);
      return lastSources;
    };
    expect(await sources({ seerr: seerrStub() })).not.toContain('plex');
    await app?.close();
    db?.close();
    expect(await sources({ seerr: seerrStub(), role: 'admin' })).toContain('plex');
  });

  it('survives a failing, a slow and a malformed provider', async () => {
    const out = await summary({
      timeoutMs: 50,
      extra: [
        fake('failing', async () => {
          throw new Error('nope');
        }),
        fake('slow', () => new Promise(() => undefined)),
        fake('malformed', async () => ({ n: 'x' }), { schema: z.object({ n: z.number() }) }),
        fake('good', async () => ({ fine: true })),
      ],
    });
    expect(out.integrations).toEqual({ good: { fine: true } });
  });

  it('shows a fake integration with no core edit', async () => {
    const out = await summary({
      seerr: seerrStub(),
      extra: [fake('comics', async ({ user }) => ({ unread: 3, owner: user.username }))],
    });
    expect(Object.keys(out.integrations).sort()).toEqual(['comics', 'seerr']);
    expect(out.integrations.comics).toEqual({ unread: 3, owner: 'alice' });
  });
});

describe('the account summary route names no integration', () => {
  it('routes/account.ts carries no integration name (Plex is the sign-in identity, not an integration)', () => {
    const source = readFileSync(new URL('../routes/account.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(
      /seerr|tautulli|shelfmark|jellyfin|sonarr|radarr|lidarr|audiobookshelf|hardcover|calibre|comics|kindle|kobo/i,
    );
  });
});
