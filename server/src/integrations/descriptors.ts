import {
  createAudiobookshelfClient,
  type AudiobookshelfClient,
} from '../providers/audiobookshelf.js';
import {
  createAudiobookshelfTitleSource,
  createCalibreWebTitleSource,
} from '../services/libraryIndex/sources.js';
import { createBookDiscoverClient, type BookDiscoverProvider } from '../providers/bookDiscover.js';
import { createBookMetadataClient } from '../providers/bookMetadata.js';
import {
  createAudiobookRequestClient,
  type AudiobookRequestClient,
} from '../providers/audiobookrequest.js';
import { createCalibreWebClient } from '../providers/calibreWeb.js';
import { createKomgaClient, type KomgaClient } from '../providers/komga.js';
import { createKomgaComicSource } from '../services/comics/komga.js';
import { createJellyfinClient, type JellyfinClient } from '../providers/jellyfin.js';
import { APP_VERSION } from '../version.js';
import { createSeerrClient } from '../providers/seerr.js';
import { createTautulliClient } from '../providers/tautulli.js';
import { createTrackseerrClient } from '../providers/trackseerr.js';
import type {
  BookLibraryProvider,
  BookMetadataProvider,
  MediaRequestProvider,
  MusicRequestProvider,
  StatsProvider,
} from '../providers/types.js';
import {
  createAudiobookshelfAvailabilityChecker,
  createCalibreWebAvailabilityChecker,
} from '../services/availability/checkers.js';
import { createAudiobookRequestBackend } from '../services/bookFulfilment/sources/audiobookrequest.js';
import { createBookFulfilmentWatcher } from '../services/bookFulfilment/watcher.js';
import { createBooksIssueProvider } from '../services/issues/sources/books.js';
import { createSeerrIssueProvider } from '../services/issues/sources/seerr.js';
import { createTrackseerrIssueProvider } from '../services/issues/sources/trackseerr.js';
import { createLibraryIndexRefreshListener } from '../services/libraryIndex/listener.js';
import {
  bookNotificationSource,
  createBookNotificationListener,
  createBooksAvailabilityWatcher,
} from '../services/notifications/books.js';
import { seerrNotificationSource } from '../services/notifications/seerr.js';
import {
  calibreWebEreaderTemplate,
  plexPlexampTemplate,
  trackseerrListenbrainzTemplate,
  trackseerrPicksTemplate,
} from '../services/onboarding/templates.js';
import { bookQuotaDefinitions } from '../services/quotas/books.js';
import { createSeerrQuotaSource, createTrackseerrQuotaSource } from '../services/quotas/native.js';
import { createBooksRequestSource } from '../services/requests/sources/books.js';
import { createSeerrRequestSource } from '../services/requests/sources/seerr.js';
import { createTrackseerrRequestSource } from '../services/requests/sources/trackseerr.js';
import { createSeerrCandidateSource } from '../services/recommendations/sources/seerr.js';
import { createTautulliTasteSource } from '../services/recommendations/sources/tautulli.js';
import { createTautulliStatProvider } from '../services/stats/sources/tautulli.js';
import { createTrackseerrStatProvider } from '../services/stats/sources/trackseerr.js';
import { createSeerrAccountDataProvider } from './seerr/accountData.js';
import { createTrackseerrAccountDataProvider } from './trackseerr/accountData.js';
import { seerrWebhookAdapter } from '../services/webhooks/adapters/seerr.js';
import { registerHomelobbyRoutes } from './homelobby/routes.js';
import { registerSeerrRoutes } from './seerr/routes.js';
import { registerTrackseerrRoutes } from './trackseerr/routes.js';
import { parseUrlEnv } from './env.js';
import { createIntegrationRegistry, type IntegrationRegistry } from './registry.js';
import type { IntegrationDescriptor } from './types.js';

export interface BookToolsProvider {
  readonly bookMetadata: BookMetadataProvider;
  readonly bookDiscover: BookDiscoverProvider;
}

export const plexDescriptor: IntegrationDescriptor = {
  slug: 'plex',
  name: 'Plex',
  description: 'Movies, TV shows, and music library',
  categories: ['media'],
  icon: 'tv',
  blueprint: {
    healthProbePath: '/identity',
    visibility: 'all_users',
    sortOrder: 10,
    actionLabel: 'Watch',
    getUrl: (config) => config.plexServerUrl,
  },
  envKeys: ['PLEX_SERVER_URL', 'PLEX_SERVER_TOKEN'],
  optionalEnvKeys: ['PLEX_MACHINE_ID'],
  capabilities: [],
  register: {
    onboarding: (registry) => registry.register(plexPlexampTemplate),
  },
  create: () => ({}),
};

export const jellyfinDescriptor: IntegrationDescriptor<JellyfinClient> = {
  slug: 'jellyfin',
  name: 'Jellyfin',
  description: 'Movies, TV shows, and music library; sign in with Jellyfin',
  categories: ['media'],
  icon: 'tv',
  blueprint: {
    healthProbePath: '/System/Info/Public',
    visibility: 'all_users',
    sortOrder: 12,
    actionLabel: 'Watch',
    getUrl: (_config, env) => env.get('JELLYFIN_URL'),
  },
  envKeys: ['JELLYFIN_URL'],
  optionalEnvKeys: ['JELLYFIN_API_KEY'],
  capabilities: [],
  create({ env, logger, overrides }) {
    return {
      provider:
        overrides.jellyfin ?? createJellyfinClient({ env, version: APP_VERSION, ...(logger ? { logger } : {}) }),
    };
  },
};

export const seerrDescriptor: IntegrationDescriptor<MediaRequestProvider> = {
  slug: 'seerr',
  name: 'Seerr',
  description: 'Request movies and TV shows',
  categories: ['requests', 'media'],
  icon: 'film',
  blueprint: {
    healthProbePath: '/api/v1/status',
    visibility: 'all_users',
    sortOrder: 20,
    actionLabel: 'Request',
    getUrl: (config) => config.seerrUrl,
  },
  envKeys: ['SEERR_URL', 'SEERR_API_KEY'],
  capabilities: ['media_requests'],
  summaryOrder: 2,
  register: {
    requestSources: (registry, { client }) => {
      if (client) registry.register(createSeerrRequestSource({ seerr: client }));
    },
    issueProviders: (registry, { client }) => {
      if (client) registry.register(createSeerrIssueProvider({ seerr: client }));
    },
    nativeQuotas: (registry, { client }) => {
      if (client) registry.register(createSeerrQuotaSource(client));
    },
    accountData: (registry, { client }) => {
      if (client) registry.register(createSeerrAccountDataProvider(client));
    },
    candidateSources: (registry, { client }) => {
      if (client) registry.register(createSeerrCandidateSource({ seerr: client }));
    },
    notificationSources: (registry) => registry.register(seerrNotificationSource),
    webhookAdapters: (registry) => registry.register(seerrWebhookAdapter),
  },
  registerRoutes: registerSeerrRoutes,
  features: [
    {
      id: 'movies_tv',
      label: 'Movies and TV',
      description: 'Browse, request and track movies and shows.',
      routePrefixes: ['/api/requests/media', '/api/account/seerr', '/api/discover/recommendations'],
      isConfigured: ({ client }) => client?.isConfigured === true,
    },
  ],
  create({ config, logger, overrides }) {
    const provider = overrides.mediaRequests ?? createSeerrClient({ config, logger });
    return {
      provider,
      ...(typeof provider.ensureAccount === 'function'
        ? { linker: { service: 'seerr', ensureAccount: provider.ensureAccount.bind(provider) } }
        : {}),
      summaries: () => [
        { id: 'seerr', name: 'Seerr', capability: 'media_requests', configured: provider.isConfigured },
      ],
    };
  },
};

export const trackseerrDescriptor: IntegrationDescriptor<MusicRequestProvider> = {
  slug: 'trackseerr',
  name: 'TrackSeerr',
  description: 'Discover and request music',
  categories: ['requests', 'music'],
  icon: 'music',
  blueprint: {
    healthProbePath: '/api/health',
    visibility: 'all_users',
    sortOrder: 30,
    actionLabel: 'Open',
    getUrl: (config) => config.trackseerrUrl,
  },
  envKeys: ['TRACKSEERR_URL', 'TRACKSEERR_API_KEY'],
  optionalEnvKeys: ['TRACKSEERR_INTERNAL_SECRET'],
  capabilities: ['music_requests'],
  summaryOrder: 3,
  register: {
    requestSources: (registry, { client, core }) => {
      if (client) registry.register(createTrackseerrRequestSource({ trackseerr: client, db: core.db }));
    },
    issueProviders: (registry, { client }) => {
      if (client) registry.register(createTrackseerrIssueProvider({ trackseerr: client }));
    },
    nativeQuotas: (registry, { client }) => {
      if (client) registry.register(createTrackseerrQuotaSource(client));
    },
    accountData: (registry, { client }) => {
      if (client) registry.register(createTrackseerrAccountDataProvider(client));
    },
    onboarding: (registry) => {
      registry.register(trackseerrPicksTemplate);
      registry.register(trackseerrListenbrainzTemplate);
    },
    userStats: (registry, { client, core }) => {
      if (client) {
        registry.register(
          createTrackseerrStatProvider({
            trackseerr: client,
            ...(core.now ? { now: core.now } : {}),
          }),
        );
      }
    },
  },
  registerRoutes: registerTrackseerrRoutes,
  // Onboarding cards have always listed TrackSeerr's before Plex's.
  registrationOrder: { onboarding: -1 },
  features: [
    {
      id: 'music',
      label: 'Music',
      description: 'Discover, request and track music, playlists and concerts.',
      routePrefixes: ['/api/requests/music', '/api/account/music', '/api/account/trackseerr'],
      isConfigured: ({ client }) => client?.isConfigured === true,
    },
  ],
  create({ config, logger, overrides }) {
    const provider = overrides.musicRequests ?? createTrackseerrClient({ config, logger });
    return {
      provider,
      ...(typeof provider.ensureAccount === 'function'
        ? { linker: { service: 'trackseerr', ensureAccount: provider.ensureAccount.bind(provider) } }
        : {}),
      summaries: () => [
        {
          id: 'trackseerr',
          name: 'TrackSeerr',
          capability: 'music_requests',
          configured: provider.isConfigured,
        },
      ],
    };
  },
};

export const calibreWebDescriptor: IntegrationDescriptor<BookLibraryProvider> = {
  slug: 'calibre-web',
  name: 'Calibre-Web',
  description: 'Browse and download ebooks',
  categories: ['books'],
  icon: 'book',
  blueprint: {
    healthProbePath: '',
    visibility: 'all_users',
    sortOrder: 40,
    actionLabel: 'Read',
    getUrl: (config) => config.calibreWebUrl,
  },
  envKeys: ['CALIBRE_WEB_URL'],
  optionalEnvKeys: ['CALIBRE_WEB_USERNAME', 'CALIBRE_WEB_PASSWORD'],
  capabilities: ['book_library'],
  summaryOrder: 1,
  register: {
    availabilityCheckers: (registry, { client }) => {
      if (client) registry.register(createCalibreWebAvailabilityChecker(client));
    },
    libraryTitleSources: (registry, { client, core }) => {
      if (client) registry.register(createCalibreWebTitleSource(client, core.logger));
    },
    onboarding: (registry) => registry.register(calibreWebEreaderTemplate),
  },
  features: [
    {
      id: 'books',
      label: 'Books',
      description: 'Browse, download and request ebooks.',
      routePrefixes: ['/api/books', '/api/library/items/calibre-web', '/api/requests/books'],
      isConfigured: ({ client }) => client?.isConfigured === true,
    },
  ],
  create({ config, overrides }) {
    const provider = overrides.bookLibrary ?? createCalibreWebClient({ config });
    return {
      provider,
      summaries: () => [
        {
          id: 'calibre-web',
          name: 'Calibre-Web (OPDS)',
          capability: 'book_library',
          configured: provider.isConfigured,
        },
      ],
    };
  },
};

export const audiobookshelfDescriptor: IntegrationDescriptor<AudiobookshelfClient> = {
  slug: 'audiobookshelf',
  name: 'Audiobookshelf',
  description: 'Browse and download audiobooks',
  categories: ['audiobooks'],
  icon: 'headphones',
  blueprint: {
    healthProbePath: '',
    visibility: 'all_users',
    sortOrder: 45,
    actionLabel: 'Listen',
    getUrl: (config) => config.audiobookshelfUrl,
  },
  envKeys: ['AUDIOBOOKSHELF_URL', 'AUDIOBOOKSHELF_API_KEY'],
  capabilities: [],
  register: {
    availabilityCheckers: (registry, { client }) => {
      if (client) registry.register(createAudiobookshelfAvailabilityChecker(client));
    },
    libraryTitleSources: (registry, { client, core }) => {
      if (client) registry.register(createAudiobookshelfTitleSource(client, core.logger));
    },
  },
  features: [
    {
      id: 'audiobooks',
      label: 'Audiobooks',
      description: 'Browse, download and request audiobooks.',
      routePrefixes: ['/api/audiobooks', '/api/library/items/audiobookshelf', '/api/requests/books'],
      isConfigured: ({ client }) => client?.isConfigured() === true,
    },
  ],
  create({ config, logger, overrides }) {
    return { provider: overrides.audiobookshelf ?? createAudiobookshelfClient({ config, logger }) };
  },
};

/** Shelfmark also owns book metadata and discovery (Open Library / Hardcover fallbacks). */
export const shelfmarkDescriptor: IntegrationDescriptor<BookToolsProvider> = {
  slug: 'shelfmark',
  name: 'Shelfmark',
  description: 'Book and audiobook metadata and downloads',
  categories: ['books', 'audiobooks', 'requests'],
  icon: 'headphones',
  blueprint: {
    healthProbePath: '/api/health',
    visibility: 'admin_only',
    sortOrder: 50,
    actionLabel: 'Open',
    getUrl: (config) => config.shelfmarkUrl,
  },
  envKeys: ['SHELFMARK_URL'],
  optionalEnvKeys: ['SHELFMARK_API_KEY', 'HARDCOVER_API_TOKEN'],
  capabilities: ['book_metadata'],
  summaryOrder: 4,
  features: [
    {
      id: 'books',
      label: 'Books',
      description: 'Browse, download and request ebooks.',
      isConfigured: ({ config }) => config.shelfmarkUrl.trim() !== '',
    },
    {
      id: 'audiobooks',
      label: 'Audiobooks',
      description: 'Browse, download and request audiobooks.',
      isConfigured: ({ config }) => config.shelfmarkUrl.trim() !== '',
    },
  ],
  create({ config, logger, overrides }) {
    const bookMetadata = overrides.bookMetadata ?? createBookMetadataClient({ config, logger });
    const bookDiscover = overrides.bookDiscover ?? createBookDiscoverClient({ config });
    return {
      provider: { bookMetadata, bookDiscover },
      summaries: () => [
        {
          id: 'book-metadata',
          name: bookMetadata.shelfmarkUrl ? 'Shelfmark' : 'Open Library',
          capability: 'book_metadata',
          configured: true,
        },
      ],
    };
  },
};

export interface AudiobookRequestDescriptorOptions {
  /** The only way AudioBookRequest reaches the network; tests pass a fake. Defaults to global fetch. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * AudioBookRequest fulfils audiobook requests: one service API key, with the requesting Home Lobby
 * user kept in Home Lobby's own request record. Configured, it takes audiobook requests ahead of the
 * built-in Shelfmark path; unset, nothing changes.
 */
export function createAudiobookRequestDescriptor(
  options: AudiobookRequestDescriptorOptions = {},
): IntegrationDescriptor<AudiobookRequestClient> {
  return {
    slug: 'audiobookrequest',
    name: 'AudioBookRequest',
    description: 'Audiobook request fulfilment',
    categories: ['audiobooks', 'requests'],
    icon: 'headphones',
    blueprint: {
      healthProbePath: '/api/health',
      visibility: 'admin_only',
      sortOrder: 55,
      actionLabel: 'Open',
      getUrl: (_config, env) => parseUrlEnv(env, 'AUDIOBOOKREQUEST_URL'),
    },
    envKeys: ['AUDIOBOOKREQUEST_URL', 'AUDIOBOOKREQUEST_API_KEY'],
    capabilities: ['book_requests'],
    register: {
      bookFulfilment: (registry, { client }) => {
        if (client) registry.register(createAudiobookRequestBackend(client));
      },
    },
    features: [
      {
        id: 'audiobooks',
        label: 'Audiobooks',
        description: 'Browse, download and request audiobooks.',
        isConfigured: ({ client }) => client?.isConfigured === true,
      },
    ],
    create({ env, logger }) {
      const baseUrl = parseUrlEnv(env, 'AUDIOBOOKREQUEST_URL', logger);
      const provider = createAudiobookRequestClient({
        baseUrl,
        apiKey: env.get('AUDIOBOOKREQUEST_API_KEY'),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      return { provider };
    },
  };
}

export const audiobookRequestDescriptor = createAudiobookRequestDescriptor();

export interface KomgaDescriptorOptions {
  /** The only way Komga reaches the network; tests pass a fake. Defaults to global fetch. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Komga serves comics and manga: series browsing and per-book downloads through one user-scoped API
 * key. Give that Komga user only the FILE_DOWNLOAD role (and shared libraries) for a read-only setup.
 * Booklore exposes the same API under `/komga`; see docs/INTEGRATIONS_SETUP.md.
 */
export function createKomgaDescriptor(
  options: KomgaDescriptorOptions = {},
): IntegrationDescriptor<KomgaClient> {
  return {
    slug: 'komga',
    name: 'Komga',
    description: 'Browse and download comics and manga',
    categories: ['books'],
    icon: 'book',
    blueprint: {
      healthProbePath: '/api/v1/claim',
      visibility: 'admin_only',
      sortOrder: 47,
      actionLabel: 'Open',
      getUrl: (_config, env) => parseUrlEnv(env, 'KOMGA_URL'),
    },
    envKeys: ['KOMGA_URL', 'KOMGA_API_KEY'],
    capabilities: [],
    register: {
      comicSources: (registry, { client }) => {
        if (client) registry.register(createKomgaComicSource(client));
      },
    },
    features: [
      {
        id: 'comics',
        label: 'Comics',
        description: 'Browse and download comics and manga.',
        routePrefixes: ['/api/comics', '/api/library/items/komga'],
        isConfigured: ({ client }) => client?.isConfigured === true,
      },
    ],
    create({ env, logger }) {
      const baseUrl = parseUrlEnv(env, 'KOMGA_URL', logger);
      const provider = createKomgaClient({
        baseUrl,
        apiKey: env.get('KOMGA_API_KEY'),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      return { provider };
    },
  };
}

export const komgaDescriptor = createKomgaDescriptor();

export const tautulliDescriptor: IntegrationDescriptor<StatsProvider> = {
  slug: 'tautulli',
  name: 'Tautulli',
  description: 'Plex monitoring and playback analytics',
  categories: ['utilities'],
  icon: 'server',
  blueprint: {
    healthProbePath: '/status',
    visibility: 'admin_only',
    sortOrder: 80,
    actionLabel: 'Open',
    getUrl: (config) => config.tautulliUrl,
  },
  envKeys: ['TAUTULLI_URL', 'TAUTULLI_API_KEY'],
  capabilities: ['stats'],
  summaryOrder: 5,
  register: {
    tasteSources: (registry, { client, core }) => {
      if (client) {
        registry.register(
          createTautulliTasteSource({
            stats: client,
            configured:
              core.config.tautulliUrl.trim().length > 0 && core.config.tautulliApiKey.trim().length > 0,
          }),
        );
      }
    },
    userStats: (registry, { client, core }) => {
      if (client) {
        registry.register(
          createTautulliStatProvider({
            stats: client,
            configured:
              core.config.tautulliUrl.trim().length > 0 && core.config.tautulliApiKey.trim().length > 0,
            ...(core.now ? { now: core.now } : {}),
          }),
        );
      }
    },
  },
  features: [
    {
      id: 'stats',
      label: 'Watch stats',
      description: 'Personal viewing statistics and watch history.',
      routePrefixes: ['/api/stats/me'],
      isConfigured: ({ config }) =>
        config.tautulliUrl.trim().length > 0 && config.tautulliApiKey.trim().length > 0,
    },
  ],
  create({ config, logger, overrides }) {
    const provider = overrides.stats ?? createTautulliClient({ config, logger });
    const configured =
      config.tautulliUrl.trim().length > 0 && config.tautulliApiKey.trim().length > 0;
    return {
      provider,
      summaries: () => [{ id: 'tautulli', name: 'Tautulli', capability: 'stats', configured }],
    };
  },
};

export const uptimeKumaDescriptor: IntegrationDescriptor = {
  slug: 'uptime-kuma',
  name: 'Uptime Kuma',
  description: 'Service uptime monitoring',
  categories: ['utilities'],
  icon: 'sparkles',
  blueprint: {
    healthProbePath: '',
    visibility: 'admin_only',
    sortOrder: 90,
    actionLabel: 'Open',
    getUrl: (config) => config.uptimeKumaUrl,
  },
  envKeys: ['UPTIME_KUMA_URL', 'UPTIME_KUMA_SLUG'],
  capabilities: [],
  create: () => ({}),
};

/**
 * Home Lobby's own capabilities. It is not an upstream service (no blueprint, no client): it
 * registers the local fallbacks that cover integrations without native equivalents (book requests,
 * issues, quotas, notifications, availability sweeps) and the listeners that react to a book request
 * becoming available. Listed last so its adapters follow the integrations' in every registry.
 */
export const homelobbyDescriptor: IntegrationDescriptor = {
  slug: 'homelobby',
  name: 'Home Lobby',
  description: 'Home Lobby-owned books, requests and notifications',
  categories: ['utilities'],
  icon: 'sparkles',
  envKeys: [],
  capabilities: [],
  register: {
    requestSources: (registry, { core }) =>
      registry.register(createBooksRequestSource({ db: core.db, bookReconciler: core.bookReconciler })),
    issueProviders: (registry, { core }) => registry.register(createBooksIssueProvider({ db: core.db })),
    quotas: (registry) => {
      for (const def of bookQuotaDefinitions) {
        registry.register(def);
      }
    },
    notificationSources: (registry) => registry.register(bookNotificationSource),
    watchers: (registry, { core }) => {
      registry.register(createBooksAvailabilityWatcher({ reconciler: core.bookReconciler }));
      registry.register(
        createBookFulfilmentWatcher({
          db: core.db,
          backends: core.bookFulfilment,
          reconciler: core.bookReconciler,
        }),
      );
    },
    availabilityListeners: (registry, { core }) => {
      registry.register(createBookNotificationListener({ notify: core.notifications.notify }));
      registry.register(
        createLibraryIndexRefreshListener({ libraryIndex: core.libraryIndex, logger: core.logger }),
      );
    },
  },
  registerRoutes: (app, deps) => {
    const books = deps.clients.get(shelfmarkDescriptor);
    if (!books) {
      throw new Error('Home Lobby book routes need the Shelfmark book tools');
    }
    return registerHomelobbyRoutes(app, { ...deps, books });
  },
  // The books notification source has always been listed ahead of Seerr's.
  registrationOrder: { notificationSources: -1 },
  create: () => ({}),
};

export function createDefaultIntegrationRegistry(): IntegrationRegistry {
  return createIntegrationRegistry([
    plexDescriptor,
    jellyfinDescriptor,
    seerrDescriptor,
    trackseerrDescriptor,
    calibreWebDescriptor,
    audiobookshelfDescriptor,
    shelfmarkDescriptor,
    audiobookRequestDescriptor,
    komgaDescriptor,
    tautulliDescriptor,
    uptimeKumaDescriptor,
    homelobbyDescriptor,
  ]);
}
