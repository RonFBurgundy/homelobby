import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { listAllAdminServices } from '../db/services.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createDefaultAvailabilityCheckerRegistry,
  createDefaultAvailabilityListenerRegistry,
  createDefaultIntegrationRegistry,
  createDefaultIssueProviderRegistry,
  createDefaultNativeQuotaRegistry,
  createDefaultNotificationSourceRegistry,
  createDefaultOnboardingRegistry,
  createDefaultQuotaRegistry,
  createDefaultRequestSourceRegistry,
  createDefaultUserStatProviderRegistry,
  createDefaultWatcherRegistry,
  createDefaultWebhookAdapterRegistry,
  createIntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';
import { createProviderRegistry } from '../providers/registry.js';
import { createAccountLinking } from '../services/accountLinking.js';
import { syncServicesFromEnv } from '../services/envServiceSync.js';
import type { IssueProvider } from '../services/issues/types.js';
import type { RequestSource, SourceRecentRequestItem } from '../services/requests/types.js';

const FULL_ENV = {
  NODE_ENV: 'test',
  COOKIE_SECURE: 'false',
  PLEX_SERVER_URL: 'http://192.168.1.10:32400',
  SEERR_URL: 'https://seerr.example.com/',
  TRACKSEERR_URL: 'http://192.168.1.11:5055',
  CALIBRE_WEB_URL: 'http://192.168.1.12:8083/',
  AUDIOBOOKSHELF_URL: 'http://192.168.1.16:13378',
  SHELFMARK_URL: 'http://192.168.1.13:8084',
  TAUTULLI_URL: 'http://192.168.1.14:8181',
  UPTIME_KUMA_URL: 'http://192.168.1.15:3001/',
};

const user: AuthUser = {
  id: 9,
  plexUserId: '999',
  username: 'bob',
  email: null,
  thumb: null,
  role: 'user',
} as AuthUser;

const fakeflixItem: SourceRecentRequestItem = {
  id: 'fakeflix-1',
  domain: 'media',
  mediaType: 'movie',
  externalId: 'ff-1',
  title: 'Fakeflix Original',
  subtitle: null,
  imageUrl: null,
  status: 'pending',
  requestedBy: 'bob',
  createdAt: '2026-01-01T00:00:00.000Z',
  group: null,
  book: null,
};

const fakeflixRequestSource: RequestSource = {
  id: 'fakeflix',
  label: 'Fakeflix',
  domain: 'media',
  mediaTypes: ['movie'],
  nativeInbox: false,
  isConfigured: () => true,
  listRecent: async () => [fakeflixItem],
};

const fakeflixIssueProvider: IssueProvider = {
  id: 'fakeflix',
  label: 'Fakeflix',
  domain: 'media',
  capabilities: { create: false, threads: false, comment: false, setStatus: false, unread: false },
  issueTypes: [{ id: 'other', label: 'Other' }],
  maxMessageLength: 500,
  isConfigured: () => true,
  isValidId: (id) => id.length > 0,
  list: async () => [
    {
      provider: 'fakeflix',
      id: 'ff-issue-1',
      title: 'Fakeflix Original',
      issueType: 'other',
      status: 'open',
      message: 'Buffering',
      reportedBy: 'bob',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: null,
      commentCount: null,
      unread: null,
      target: null,
    },
  ],
};

function fakeflix(ensure: () => Promise<{ service: string; status: 'linked' }>): IntegrationDescriptor {
  return {
    slug: 'fakeflix',
    name: 'Fakeflix',
    description: 'A fake second integration',
    categories: ['media'],
    icon: 'film',
    blueprint: {
      healthProbePath: '/health',
      visibility: 'all_users',
      sortOrder: 15,
      actionLabel: 'Stream',
      getUrl: () => 'http://192.168.1.99:9000',
    },
    envKeys: ['FAKEFLIX_URL'],
    capabilities: ['media_requests'],
    register: {
      requestSources: (registry) => registry.register(fakeflixRequestSource),
      issueProviders: (registry) => registry.register(fakeflixIssueProvider),
      notificationSources: (registry) =>
        registry.register({ source: 'fakeflix', label: 'Fakeflix', emailByDefault: false }),
      onboarding: (registry) =>
        registry.register({
          id: 'fakeflix.welcome',
          serviceSlug: 'fakeflix',
          placements: ['discover'],
          defaultTitle: 'Welcome to Fakeflix',
          defaultBody: 'Stream everything.',
          actionLabel: 'Open',
          action: { type: 'route', route: '#/account' },
          enabledByDefault: true,
        }),
    },
    create: () => ({
      linker: { service: 'fakeflix', ensureAccount: ensure },
      summaries: () => [
        { id: 'fakeflix', name: 'Fakeflix', capability: 'media_requests', configured: true },
      ],
    }),
  };
}

describe('IntegrationRegistry rules', () => {
  it('rejects duplicate and malformed slugs', () => {
    const registry = createDefaultIntegrationRegistry();
    expect(() => registry.register(fakeflix(async () => ({ service: 'x', status: 'linked' })))).not.toThrow();
    expect(() => registry.register(fakeflix(async () => ({ service: 'x', status: 'linked' })))).toThrow(
      /Duplicate integration slug/,
    );
    expect(() =>
      registry.register({ ...fakeflix(async () => ({ service: 'x', status: 'linked' })), slug: 'Bad Slug' }),
    ).toThrow(/Invalid integration slug/);
    expect(() => createIntegrationRegistry([...registry.list().slice(0, 1), registry.list()[0]!])).toThrow(
      /Duplicate/,
    );
  });

  it('lists the built-in integrations in launchpad order', () => {
    expect(createDefaultIntegrationRegistry().list().map((d) => d.slug)).toEqual([
      'plex',
      'jellyfin',
      'emby',
      'seerr',
      'ombi',
      'trackseerr',
      'calibre-web',
      'audiobookshelf',
      'shelfmark',
      'audiobookrequest',
      'komga',
      'kavita',
      'navidrome',
      'tautulli',
      'jellystat',
      'uptime-kuma',
      'apprise',
      'homelobby',
    ]);
  });

  it('keeps secrets out of descriptor public data (env key names only)', () => {
    for (const d of createDefaultIntegrationRegistry().list()) {
      for (const key of [...d.envKeys, ...(d.optionalEnvKeys ?? [])]) {
        expect(key).toMatch(/^[A-Z][A-Z0-9_]*$/);
      }
      const overlap = d.envKeys.filter((key) => d.optionalEnvKeys?.includes(key));
      expect(overlap).toEqual([]);
    }
  });
});

describe('behaviour parity with the pre-descriptor implementation', () => {
  it('seeds the same launchpad services as the baseline snapshot', () => {
    const baseline: unknown = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('./fixtures/integration-blueprints.baseline.json', import.meta.url)),
        'utf8',
      ),
    );
    const { created } = syncServicesFromEnv(openDatabase(':memory:'), loadConfig(FULL_ENV));
    const stripped = created.map(({ id: _id, createdAt: _c, updatedAt: _u, ...rest }) => rest);
    expect(stripped).toEqual(baseline);
  });

  it('lists the same provider summaries and linkers as the baseline', () => {
    const configured = createProviderRegistry(loadConfig(FULL_ENV));
    expect(configured.listSummaries()).toEqual([
      { id: 'calibre-web', name: 'Calibre-Web (OPDS)', capability: 'book_library', configured: true },
      { id: 'seerr', name: 'Seerr', capability: 'media_requests', configured: false },
      { id: 'trackseerr', name: 'TrackSeerr', capability: 'music_requests', configured: false },
      { id: 'book-metadata', name: 'Shelfmark', capability: 'book_metadata', configured: true },
      { id: 'tautulli', name: 'Tautulli', capability: 'stats', configured: false },
    ]);
    expect(configured.accountLinkers.map((l) => l.service)).toEqual(['seerr', 'ombi', 'trackseerr']);

    const empty = createProviderRegistry(loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }));
    expect(empty.listSummaries()).toEqual([
      { id: 'calibre-web', name: 'Calibre-Web (OPDS)', capability: 'book_library', configured: false },
      { id: 'seerr', name: 'Seerr', capability: 'media_requests', configured: false },
      { id: 'trackseerr', name: 'TrackSeerr', capability: 'music_requests', configured: false },
      { id: 'book-metadata', name: 'Open Library', capability: 'book_metadata', configured: true },
      { id: 'tautulli', name: 'Tautulli', capability: 'stats', configured: false },
    ]);

    const keyed = createProviderRegistry(
      loadConfig({ ...FULL_ENV, TAUTULLI_API_KEY: 'k', SEERR_API_KEY: 'k' }),
    );
    expect(keyed.listSummaries().filter((s) => s.configured).map((s) => s.id)).toEqual([
      'calibre-web',
      'seerr',
      'book-metadata',
      'tautulli',
    ]);
  });
});

describe('default capability registries keep their pre-descriptor registration order', () => {
  it('request sources, issue providers, native and local quotas', () => {
    const shared = createTestShared();
    expect(
      createDefaultRequestSourceRegistry(shared)
        .list()
        .map((s) => s.id),
    ).toEqual(['seerr', 'ombi', 'trackseerr', 'books']);
    expect(
      createDefaultIssueProviderRegistry(shared)
        .list()
        .map((p) => p.id),
    ).toEqual(['plex', 'seerr', 'ombi', 'trackseerr', 'books']);
    expect(
      createDefaultNativeQuotaRegistry(shared)
        .list()
        .map((s) => s.integration),
    ).toEqual(['seerr', 'ombi', 'trackseerr']);
    expect(
      createDefaultQuotaRegistry(shared)
        .list()
        .map((d) => `${d.integration}:${d.kind}`),
    ).toEqual(['books:ebook', 'books:audiobook']);
  });

  it('notification sources, watchers, webhook adapters, availability listeners', () => {
    const shared = createTestShared();
    expect(createDefaultNotificationSourceRegistry(shared).list().map((s) => s.source)).toEqual(['books', 'plex', 'seerr']);
    expect(
      createDefaultWatcherRegistry(shared)
        .list()
        .map((w) => w.id),
    ).toEqual(['plex-reports', 'books-availability', 'book-fulfilment', 'request-status']);
    expect(createDefaultWebhookAdapterRegistry(shared).list().map((a) => a.integration)).toEqual(['seerr']);
    expect(
      createDefaultAvailabilityListenerRegistry(shared)
        .list()
        .map((l) => l.id),
    ).toEqual(['book-notification', 'library-index-refresh']);
  });

  it('availability checkers and onboarding templates', () => {
    const shared = createTestShared();
    expect(
      createDefaultAvailabilityCheckerRegistry(shared)
        .list()
        .map((c) => c.id),
    ).toEqual(['calibre-web', 'audiobookshelf']);
    expect(createDefaultAvailabilityCheckerRegistry(shared, []).list()).toEqual([]);
    expect(
      createDefaultOnboardingRegistry(shared)
        .list()
        .map((t) => t.id),
    ).toEqual([
      'trackseerr.discover-picks',
      'trackseerr.listenbrainz',
      'plex.plexamp',
      'jellyfin.apps',
      'emby.apps',
      'calibre-web.ereader-email',
      'navidrome.subsonic-apps',
      'homelobby.audiobook-players',
      'homelobby.podcast-players',
      'homelobby.comic-readers',
      'homelobby.authenticator-setup',
    ]);
  });

  it('user stats keep the core request counter last', () => {
    expect(
      createDefaultUserStatProviderRegistry(createTestShared())
        .list()
        .map((p) => p.id),
    ).toEqual(['trackseerr', 'tautulli', 'jellystat', 'homelobby-requests']);
  });
});

describe('fakeflix: a second integration with no core edits', () => {
  const ensure = vi.fn(async () => ({ service: 'fakeflix', status: 'linked' as const }));

  it('appears in service sync, summaries and account linking', async () => {
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fakeflix(ensure));
    const config = loadConfig(FULL_ENV);

    const { created } = syncServicesFromEnv(openDatabase(':memory:'), config, integrations);
    const flix = created.find((s) => s.slug === 'fakeflix');
    expect(flix).toMatchObject({
      name: 'Fakeflix',
      actionLabel: 'Stream',
      launchUrl: 'http://192.168.1.99:9000',
      healthProbeUrl: 'http://192.168.1.99:9000/health',
      sortOrder: 15,
    });

    const providers = createProviderRegistry(config, {}, undefined, integrations);
    const summaries = providers.listSummaries();
    expect(summaries.at(-1)).toEqual({
      id: 'fakeflix',
      name: 'Fakeflix',
      capability: 'media_requests',
      configured: true,
    });
    expect(providers.accountLinkers.map((l) => l.service)).toEqual(['seerr', 'ombi', 'trackseerr', 'fakeflix']);

    const linking = createAccountLinking({
      linkers: providers.accountLinkers.filter((l) => l.service === 'fakeflix'),
      logger: { warn: vi.fn(), info: vi.fn() },
    });
    const results = await linking.ensureAll(user);
    expect(results).toEqual([{ service: 'fakeflix', status: 'linked' }]);
    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it('is seeded at startup when passed to buildApp', async () => {
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fakeflix(ensure));
    const db = openDatabase(':memory:');
    const app = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' }),
      db,
      logger: false,
      integrations,
    });
    try {
      expect(listAllAdminServices(db).map((s) => s.slug)).toEqual(['fakeflix']);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('contributes a request source, issue provider, notification source and onboarding card', async () => {
    const integrations = createDefaultIntegrationRegistry();
    integrations.register(fakeflix(ensure));
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const db = openDatabase(':memory:');
    const alice = upsertUser(db, {
      plexUserId: '55501',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const headers = {
      cookie: `${SESSION_COOKIE_NAME}=${createSession(db, { userId: alice.id, ttlDays: 7 }, config.sessionSecret).rawToken}`,
    };
    const app = await buildApp({ config, db, logger: false, integrations });
    try {
      const recent = await app.inject({ method: 'GET', url: '/api/requests/recent', headers });
      expect(recent.statusCode).toBe(200);
      expect(recent.json<{ items: { id: string }[] }>().items.map((i) => i.id)).toContain('fakeflix-1');

      const issues = await app.inject({ method: 'GET', url: '/api/issues', headers });
      expect(issues.statusCode).toBe(200);
      expect(issues.json<{ items: { provider: string; id: string }[] }>().items).toEqual(
        expect.arrayContaining([expect.objectContaining({ provider: 'fakeflix', id: 'ff-issue-1' })]),
      );

      const sources = await app.inject({ method: 'GET', url: '/api/account/notifications/sources', headers });
      expect(sources.statusCode).toBe(200);
      expect(sources.json<{ sources: { source: string }[] }>().sources.map((x) => x.source)).toEqual([
        'fakeflix',
      ]);

      const cards = await app.inject({ method: 'GET', url: '/api/onboarding/cards?placement=discover', headers });
      expect(cards.statusCode).toBe(200);
      expect(cards.json<{ cards: { id: string }[] }>().cards.map((c) => c.id)).toContain('fakeflix.welcome');
    } finally {
      await app.close();
      db.close();
    }
  });
});
