import { describe, expect, it, vi } from 'vitest';
import { CreateServiceRequestSchema } from '@homelobby/shared';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createService } from '../db/services.js';
import { createStatusEngine } from '../services/statusEngine.js';
import { createUptimeSourceRegistry, createUptimeKumaUptimeSource } from '../services/status/index.js';
import type { UptimeSource } from '../services/status/index.js';

function makeTestConfig(overrides: Record<string, string | undefined> = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    STATUS_PROBE_INTERVAL_MS: '60000',
    STATUS_PROBE_TIMEOUT_MS: '2000',
    ...overrides,
  });
}

function kumaSource(config: ReturnType<typeof makeTestConfig>, fetchImpl: typeof fetch): UptimeSource {
  return createUptimeKumaUptimeSource({
    getUrl: () => config.uptimeKumaUrl,
    getSlug: () => config.uptimeKumaSlug,
    timeoutMs: config.statusProbeTimeoutMs,
    fetchImpl,
  });
}

describe('statusEngine', () => {
  it('classifies 200/401 as online, 503 as degraded, network error as offline, and missing probe URL as unknown', async () => {
    const db = openDatabase(':memory:');
    try {
      const admin = upsertUser(db, {
        plexUserId: 'admin-1',
        username: 'admin',
        email: null,
        thumb: null,
        role: 'admin',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'plex',
          name: 'Plex',
          category: 'media',
          launchUrl: 'https://plex.example.com',
          healthProbeUrl: 'http://192.168.1.10:32400/identity',
          sortOrder: 10,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'radarr',
          name: 'Radarr',
          category: 'utilities',
          launchUrl: 'https://radarr.example.com',
          healthProbeUrl: 'http://192.168.1.10:7878/ping',
          sortOrder: 20,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'sonarr',
          name: 'Sonarr',
          category: 'utilities',
          launchUrl: 'https://sonarr.example.com',
          healthProbeUrl: 'http://192.168.1.10:8989/ping',
          sortOrder: 30,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'tautulli',
          name: 'Tautulli',
          category: 'utilities',
          launchUrl: 'https://tautulli.example.com',
          healthProbeUrl: 'http://192.168.1.10:8181/status',
          sortOrder: 40,
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'notes',
          name: 'Notes',
          category: 'other',
          launchUrl: 'https://notes.example.com',
          healthProbeUrl: null,
          sortOrder: 50,
        }),
      );

      const mockFetch = vi.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes(':32400')) {
          return new Response('ok', { status: 200 });
        }
        if (url.includes(':7878')) {
          return new Response('unauthorized', { status: 401 });
        }
        if (url.includes(':8989')) {
          return new Response('unavailable', { status: 503 });
        }
        if (url.includes(':8181')) {
          throw new Error('ECONNREFUSED');
        }
        return new Response('not found', { status: 404 });
      });

      const engine = createStatusEngine({
        db,
        config: makeTestConfig(),
        fetchImpl: mockFetch,
      });

      await engine.runOnce();
      const status = engine.getStatusForUser(admin);

      expect(status.uptimeProviders).toEqual([]);
      expect(status.incident).toBeNull();
      expect(status.summary).toEqual({
        overall: 'offline',
        onlineCount: 2,
        degradedCount: 1,
        offlineCount: 1,
        unknownCount: 1,
        totalCount: 5,
      });

      const bySlug = new Map(status.services.map((s) => [s.slug, s]));
      expect(bySlug.get('plex')).toMatchObject({ state: 'online', statusCode: 200 });
      expect(bySlug.get('plex')?.latencyMs).toEqual(expect.any(Number));
      expect(bySlug.get('plex')?.checkedAt).toEqual(expect.any(String));

      expect(bySlug.get('radarr')).toMatchObject({ state: 'online', statusCode: 401 });
      expect(bySlug.get('sonarr')).toMatchObject({ state: 'degraded', statusCode: 503 });
      expect(bySlug.get('tautulli')).toMatchObject({
        state: 'offline',
        statusCode: null,
        latencyMs: null,
      });
      expect(bySlug.get('notes')).toMatchObject({
        state: 'unknown',
        statusCode: null,
        latencyMs: null,
        checkedAt: null,
      });
    } finally {
      db.close();
    }
  });

  it('blocks SSRF-unsafe healthProbeUrl without calling fetch', async () => {
    const db = openDatabase(':memory:');
    try {
      const admin = upsertUser(db, {
        plexUserId: 'admin-1',
        username: 'admin',
        email: null,
        thumb: null,
        role: 'admin',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'metadata-probe',
          name: 'Metadata Probe',
          category: 'other',
          launchUrl: 'https://example.com',
          healthProbeUrl: 'http://169.254.169.254/latest/meta-data/',
        }),
      );

      const mockFetch = vi.fn<typeof fetch>(async () => new Response('ok', { status: 200 }));
      const warn = vi.fn();

      const engine = createStatusEngine({
        db,
        config: makeTestConfig(),
        fetchImpl: mockFetch,
        logger: { warn },
      });

      await engine.runOnce();
      const status = engine.getStatusForUser(admin);

      expect(mockFetch).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(status.services[0]).toMatchObject({
        slug: 'metadata-probe',
        state: 'offline',
        statusCode: null,
        latencyMs: null,
      });
      expect(status.services[0]?.checkedAt).toEqual(expect.any(String));
    } finally {
      db.close();
    }
  });

  it('merges Uptime Kuma 24h uptime percentage and active incident when configured', async () => {
    const db = openDatabase(':memory:');
    try {
      const admin = upsertUser(db, {
        plexUserId: 'admin-1',
        username: 'admin',
        email: null,
        thumb: null,
        role: 'admin',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'plex',
          name: 'Plex Media',
          category: 'media',
          launchUrl: 'https://plex.example.com',
          healthProbeUrl: 'http://192.168.1.10:32400/identity',
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'overseerr',
          name: 'Overseerr',
          category: 'requests',
          launchUrl: 'https://requests.example.com',
          healthProbeUrl: 'http://192.168.1.10:5055/api/v1/status',
        }),
      );

      const mockFetch = vi.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === 'http://192.168.1.20:3001/api/status-page/homelobby') {
          return new Response(
            JSON.stringify({
              incident: {
                title: 'Scheduled NAS Maintenance',
                content: 'Array scrub running until 04:00 UTC.',
                style: 'warning',
                createdDate: '2026-12-14T02:00:00.000Z',
              },
              publicGroupList: [
                {
                  monitorList: [
                    { id: 1, name: 'Plex Media' },
                    { id: 2, name: 'overseerr' },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === 'http://192.168.1.20:3001/api/status-page/heartbeat/homelobby') {
          return new Response(
            JSON.stringify({
              uptimeList: {
                '1_24': 0.99874,
                '2_24': 99.5,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('ok', { status: 200 });
      });

      const config = makeTestConfig({
          UPTIME_KUMA_URL: 'http://192.168.1.20:3001/',
          UPTIME_KUMA_SLUG: 'homelobby',
        });
      const engine = createStatusEngine({
        db,
        config,
        uptimeSources: () => [kumaSource(config, mockFetch)],
        fetchImpl: mockFetch,
      });

      await engine.runOnce();
      const status = engine.getStatusForUser(admin);

      expect(status.uptimeProviders).toEqual([{ id: 'uptime-kuma', name: 'Uptime Kuma' }]);
      expect(status.incident).toEqual({
        title: 'Scheduled NAS Maintenance',
        content: 'Array scrub running until 04:00 UTC.',
        style: 'warning',
        createdDate: '2026-12-14T02:00:00.000Z',
      });

      const bySlug = new Map(status.services.map((s) => [s.slug, s]));
      expect(bySlug.get('plex')?.uptime24h).toBe(99.87);
      expect(bySlug.get('overseerr')?.uptime24h).toBe(99.5);
    } finally {
      db.close();
    }
  });

  it('degrades gracefully when Uptime Kuma is unreachable', async () => {
    const db = openDatabase(':memory:');
    try {
      const admin = upsertUser(db, {
        plexUserId: 'admin-1',
        username: 'admin',
        email: null,
        thumb: null,
        role: 'admin',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'plex',
          name: 'Plex',
          category: 'media',
          launchUrl: 'https://plex.example.com',
          healthProbeUrl: 'http://192.168.1.10:32400/identity',
        }),
      );

      const mockFetch = vi.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes(':3001/api/status-page')) {
          throw new Error('Uptime Kuma offline');
        }
        return new Response('ok', { status: 200 });
      });
      const warn = vi.fn();

      const config = makeTestConfig({
          UPTIME_KUMA_URL: 'http://192.168.1.20:3001',
          UPTIME_KUMA_SLUG: 'homelobby',
        });
      const engine = createStatusEngine({
        db,
        config,
        uptimeSources: () => [kumaSource(config, mockFetch)],
        fetchImpl: mockFetch,
        logger: { warn },
      });

      await expect(engine.runOnce()).resolves.toBeUndefined();
      const status = engine.getStatusForUser(admin);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(status.uptimeProviders).toEqual([]);
      expect(status.incident).toBeNull();
      expect(status.summary.overall).toBe('online');
      expect(status.services[0]?.uptime24h).toBeNull();
    } finally {
      db.close();
    }
  });

  it('getStatusForUser filters admin_only services out for regular users and computes summary over visible services only', async () => {
    const db = openDatabase(':memory:');
    try {
      const admin = upsertUser(db, {
        plexUserId: 'admin-1',
        username: 'admin',
        email: null,
        thumb: null,
        role: 'admin',
      });
      const regularUser = upsertUser(db, {
        plexUserId: 'user-1',
        username: 'viewer',
        email: null,
        thumb: null,
        role: 'user',
      });

      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'plex',
          name: 'Plex',
          category: 'media',
          launchUrl: 'https://plex.example.com',
          healthProbeUrl: 'http://192.168.1.10:32400/identity',
          visibility: 'all_users',
        }),
      );
      createService(
        db,
        CreateServiceRequestSchema.parse({
          slug: 'prowlarr',
          name: 'Prowlarr',
          category: 'utilities',
          launchUrl: 'https://prowlarr.example.com',
          healthProbeUrl: 'http://192.168.1.10:9696/ping',
          visibility: 'admin_only',
        }),
      );

      const mockFetch = vi.fn<typeof fetch>(async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes(':9696')) {
          throw new Error('offline');
        }
        return new Response('ok', { status: 200 });
      });

      const engine = createStatusEngine({
        db,
        config: makeTestConfig(),
        fetchImpl: mockFetch,
      });

      await engine.runOnce();

      const adminStatus = engine.getStatusForUser(admin);
      expect(adminStatus.summary).toEqual({
        overall: 'offline',
        onlineCount: 1,
        degradedCount: 0,
        offlineCount: 1,
        unknownCount: 0,
        totalCount: 2,
      });
      expect(adminStatus.services.map((s) => s.slug)).toEqual(['plex', 'prowlarr']);

      const userStatus = engine.getStatusForUser(regularUser);
      expect(userStatus.summary).toEqual({
        overall: 'online',
        onlineCount: 1,
        degradedCount: 0,
        offlineCount: 0,
        unknownCount: 0,
        totalCount: 1,
      });
      expect(userStatus.services.map((s) => s.slug)).toEqual(['plex']);
      expect('healthProbeUrl' in (userStatus.services[0] ?? {})).toBe(false);
    } finally {
      db.close();
    }
  });

  it('merges several registered uptime sources: first value wins, throwing sources are skipped', async () => {
    const db = openDatabase(':memory:');
    try {
      const admin = upsertUser(db, {
        plexUserId: 'admin-1',
        username: 'admin',
        email: null,
        thumb: null,
        role: 'admin',
      });
      for (const [slug, name] of [
        ['plex', 'Plex'],
        ['overseerr', 'Overseerr'],
      ] as const) {
        createService(
          db,
          CreateServiceRequestSchema.parse({
            slug,
            name,
            category: 'media',
            launchUrl: `https://${slug}.example.com`,
            healthProbeUrl: `http://192.168.1.10:${slug === 'plex' ? 32400 : 5055}/`,
          }),
        );
      }
      const fixedIncident = { title: 'Late', content: 'c', style: 'info', createdDate: null };
      const registry = createUptimeSourceRegistry();
      registry.register({
        id: 'first',
        name: 'First',
        isConfigured: () => true,
        fetch: async () => ({ uptimeByKey: new Map([['plex', 90]]), incident: null }),
      });
      registry.register({
        id: 'fake-uptime',
        name: 'Fake Uptime',
        isConfigured: () => true,
        fetch: async () => ({
          uptimeByKey: new Map([
            ['plex', 10],
            ['overseerr', 42],
          ]),
          incident: fixedIncident,
        }),
      });
      registry.register({
        id: 'broken',
        name: 'Broken',
        isConfigured: () => true,
        fetch: async () => {
          throw new Error('boom');
        },
      });
      registry.register({
        id: 'off',
        name: 'Off',
        isConfigured: () => false,
        fetch: async () => {
          throw new Error('must not be called');
        },
      });
      const warn = vi.fn();
      const engine = createStatusEngine({
        db,
        config: makeTestConfig(),
        fetchImpl: vi.fn<typeof fetch>(async () => new Response('ok', { status: 200 })),
        uptimeSources: () => registry.sources(),
        logger: { warn },
      });

      await expect(engine.runOnce()).resolves.toBeUndefined();
      const status = engine.getStatusForUser(admin);

      const bySlug = new Map(status.services.map((s) => [s.slug, s]));
      expect(bySlug.get('plex')?.uptime24h).toBe(90);
      expect(bySlug.get('overseerr')?.uptime24h).toBe(42);
      expect(status.incident).toEqual(fixedIncident);
      expect(status.uptimeProviders).toEqual([
        { id: 'first', name: 'First' },
        { id: 'fake-uptime', name: 'Fake Uptime' },
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatchObject({ sourceId: 'broken' });
    } finally {
      db.close();
    }
  });
});
