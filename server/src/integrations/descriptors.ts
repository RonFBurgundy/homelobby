import {
  createAudiobookshelfClient,
  type AudiobookshelfClient,
} from '../providers/audiobookshelf.js';
import {
  createAudiobookshelfTitleSource,
  createCalibreWebTitleSource,
  createEmbyTitleSources,
  createJellyfinTitleSources,
  JELLYFIN_REF_TMDB_MOVIE,
  JELLYFIN_REF_TMDB_TV,
} from '../services/libraryIndex/sources.js';
import { createUptimeKumaBannerSource } from '../services/banners/uptimeKuma.js';
import { createMediaBackendPersonSource } from '../services/people/sources/mediaBackend.js';
import { createMusicArtistPersonSource } from '../services/people/sources/musicArtists.js';
import { createUptimeKumaUptimeSource } from '../services/status/uptimeKuma.js';
import { createLibraryIndexMediaAvailabilitySource } from '../services/mediaAvailability/libraryIndexSource.js';
import { createBookDiscoverClient, type BookDiscoverProvider } from '../providers/bookDiscover.js';
import { sharedHardcoverLimiter } from '../lib/hardcoverLimiter.js';
import {
  testAudiobookshelf,
  testAudioBookRequest,
  testJellystat,
  testKavita,
  testKomga,
  testOmbi,
  testPlex,
  testSeerr,
  testTautulli,
} from './connectionTests.js';
import { createBookMetadataClient } from '../providers/bookMetadata.js';
import {
  createAudiobookRequestClient,
  type AudiobookRequestClient,
} from '../providers/audiobookrequest.js';
import { createCalibreWebClient } from '../providers/calibreWeb.js';
import { createKavitaClient, type KavitaClient } from '../providers/kavita.js';
import { createKomgaClient, type KomgaClient } from '../providers/komga.js';
import { createAudiobookshelfAudiobookSource } from '../services/bookLibrary/audiobookshelf.js';
import { createCalibreWebEbookSource } from '../services/bookLibrary/calibreWeb.js';
import { createKavitaComicSource } from '../services/comics/kavita.js';
import { createKomgaComicSource } from '../services/comics/komga.js';
import { createNavidromeClient, type NavidromeClient } from '../providers/navidrome.js';
import { createNavidromeMusicSource } from '../services/musicLibrary/navidrome.js';
import { createEmbyClient, type EmbyClient } from '../providers/emby.js';
import { createJellyfinClient, type JellyfinClient } from '../providers/jellyfin.js';
import { APP_VERSION } from '../version.js';
import { createSeerrClient } from '../providers/seerr.js';
import { createJellystatClient, jellyfinUserIdOf, type JellystatClient } from '../providers/jellystat.js';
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
import { createOmbiClient, type OmbiClient } from '../providers/ombi.js';
import { createPlexWatchlistAdapter } from '../providers/plexWatchlist.js';
import {
  createOmbiMediaBackend,
  OMBI_MEDIA_BACKEND_PRIORITY,
  OMBI_PREFERRED_MEDIA_BACKEND_PRIORITY,
  ombiNotLinkedMessage,
} from '../services/mediaBackends/sources/ombi.js';
import { createOmbiIssueProvider } from '../services/issues/sources/ombi.js';
import { createSeerrMediaBackend } from '../services/mediaBackends/sources/seerr.js';
import { createSeerrWatchlistImportSource } from '../services/watchlist/sources/seerrImport.js';
import { createOmbiRequestSource } from '../services/requests/sources/ombi.js';
import { createOmbiQuotaSource } from '../services/quotas/ombi.js';
import { createAudiobookRequestBackend } from '../services/bookFulfilment/sources/audiobookrequest.js';
import { createShelfmarkBackend } from '../services/bookFulfilment/sources/shelfmark.js';
import { describeShelfmarkHealth } from '../providers/shelfmarkHealth.js';
import { createTrackseerrMusicTasteSource } from '../services/musicTaste/sources/trackseerr.js';
import { createShelfmarkGapSource } from '../services/collectionGaps/sources/shelfmark.js';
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
import { createPlexReportsWatcher, plexNotificationSource } from '../services/notifications/plex.js';
import { createPlexIssueProvider } from '../services/issues/sources/plex.js';
import { createPlexReportsClient } from '../providers/plexReports.js';
import { listUsers } from '../db/index.js';
import { ombiNotificationSource } from '../services/notifications/ombi.js';
import {
  adminAuthenticatorTemplate,
  audiobookPlayersTemplate,
  calibreWebEreaderTemplate,
  comicReadersTemplate,
  embyAppsTemplate,
  jellyfinAppsTemplate,
  navidromeAppsTemplate,
  plexPlexampTemplate,
  podcastPlayersTemplate,
  trackseerrListenbrainzTemplate,
  trackseerrPicksTemplate,
} from '../services/onboarding/templates.js';
import { bookQuotaDefinitions } from '../services/quotas/books.js';
import { createSeerrQuotaSource, createTrackseerrQuotaSource } from '../services/quotas/native.js';
import { createBooksRequestSource } from '../services/requests/sources/books.js';
import { createSeerrRequestSource } from '../services/requests/sources/seerr.js';
import { createTrackseerrRequestSource } from '../services/requests/sources/trackseerr.js';
import { createSeerrCandidateSource } from '../services/recommendations/sources/seerr.js';
import { createJellystatTasteSource } from '../services/recommendations/sources/jellystat.js';
import { createTautulliTasteSource } from '../services/recommendations/sources/tautulli.js';
import { createJellystatStatProvider } from '../services/stats/sources/jellystat.js';
import { createTautulliStatProvider } from '../services/stats/sources/tautulli.js';
import { createTrackseerrStatProvider } from '../services/stats/sources/trackseerr.js';
import { createSeerrAccountDataProvider } from './seerr/accountData.js';
import { createTrackseerrAccountDataProvider } from './trackseerr/accountData.js';
import { seerrWebhookAdapter } from '../services/webhooks/adapters/seerr.js';
import { registerHomelobbyRoutes } from './homelobby/routes.js';
import { registerSeerrRoutes } from './seerr/routes.js';
import { registerTrackseerrRoutes } from './trackseerr/routes.js';
import { appriseDescriptor } from './apprise.js';
import { createEmbyAuthProvider } from '../services/auth/embyProvider.js';
import { createJellyfinAuthProvider } from '../services/auth/jellyfinProvider.js';
import { createJellyfinQuickConnectProvider } from '../services/auth/jellyfinQuickConnectProvider.js';
import { createPlexAuthProvider } from '../services/auth/plexProvider.js';
import { parseUrlEnv } from './env.js';
import { createIntegrationRegistry, type IntegrationRegistry } from './registry.js';
import type { CoreServices, IntegrationDescriptor } from './types.js';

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
  testConnection: testPlex,
  optionalEnvKeys: ['PLEX_MACHINE_ID'],
  envKinds: { PLEX_MACHINE_ID: 'text' },
  capabilities: [],
  register: {
    onboarding: (registry) => registry.register(plexPlexampTemplate),
    authProviders: (registry, { core }) =>
      registry.register(
        createPlexAuthProvider(
          core.plexAuth,
          () => core.config.plexServerUrl.length > 0 && core.config.plexServerToken.length > 0,
          { tokens: core.plexUserTokens },
        ),
      ),
    watchlistSources: (registry, { core }) =>
      registry.register(
        createPlexWatchlistAdapter({
          db: core.db,
          tokens: core.plexUserTokens,
          isConfigured: () =>
            core.config.plexServerUrl.length > 0 && core.config.plexServerToken.length > 0,
          clientIdentifier: core.config.plexClientIdentifier,
          logger: core.logger,
          fetchImpl: core.fetchFor?.('plex'),
          readOnly: core.config.readOnly,
        }),
      ),
    issueProviders: (registry, { core }) =>
      registry.register(
        createPlexIssueProvider({
          db: core.db,
          isConfigured: () =>
            core.config.plexServerUrl.length > 0 && core.config.plexServerToken.length > 0,
        }),
      ),
    notificationSources: (registry) => registry.register(plexNotificationSource),
    watchers: (registry, { core }) => {
      const DIRECTORY_TTL_MS = 10 * 60_000;
      const DIRECTORY_FAILURE_TTL_MS = 60_000;
      let directory: { readonly at: number; readonly ttl: number; readonly byName: Map<string, string> } | null =
        null;
      const resolveMember = async (username: string): Promise<string | null> => {
        if (!directory || Date.now() - directory.at > directory.ttl) {
          const byName = new Map<string, string>();
          try {
            for (const member of await core.plexAuth.listDirectoryUsers()) {
              byName.set(member.username.toLowerCase(), member.plexUserId);
            }
            directory = { at: Date.now(), ttl: DIRECTORY_TTL_MS, byName };
          } catch (err) {
            // Cache the failure briefly so one sweep warns once instead of once per report.
            directory = { at: Date.now(), ttl: DIRECTORY_FAILURE_TTL_MS, byName };
            core.logger.warn(
              { err: err instanceof Error ? err.message : 'unknown error' },
              'Plex member lookup for reports failed',
            );
          }
        }
        return directory.byName.get(username.toLowerCase()) ?? null;
      };
      return registry.register(
        createPlexReportsWatcher({
          db: core.db,
          client: createPlexReportsClient({
            serverUrl: core.config.plexServerUrl,
            token: core.config.plexServerToken,
            machineId: async () => {
              if (!core.plexAuth.getMachineId) throw new Error('Plex machine id is unavailable');
              return core.plexAuth.getMachineId();
            },
            fetchImpl: core.fetchFor?.('plex'),
            logger: core.logger,
          }),
          mediaBackends: core.mediaBackends,
          listAdmins: () => listUsers(core.db).filter((user) => user.role === 'admin'),
          isConfigured: () => core.config.plexServerUrl !== '' && core.config.plexServerToken !== '',
          resolveMember,
          logger: core.logger,
        }),
      );
    },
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
  register: {
    onboarding: (registry) => registry.register(jellyfinAppsTemplate),
    authProviders: (registry, { client, core }) => {
      if (!client) return;
      registry.register(createJellyfinAuthProvider(client, core.logger));
      registry.register(createJellyfinQuickConnectProvider(client, { logger: core.logger }));
    },
    // The library is paged into the index (it has no provider-id filter), then movie/TV availability
    // is answered from that index by TMDB id.
    libraryTitleSources: (registry, { client, core }) => {
      if (!client) return;
      for (const source of createJellyfinTitleSources(client, core.logger)) registry.register(source);
    },
    mediaAvailability: (registry, { client, core }) => {
      if (!client) return;
      registry.register(
        createLibraryIndexMediaAvailabilitySource({
          id: 'jellyfin',
          libraryIndex: core.libraryIndex,
          formats: {
            movie: { format: 'movie', scheme: JELLYFIN_REF_TMDB_MOVIE },
            tv: { format: 'tv', scheme: JELLYFIN_REF_TMDB_TV },
          },
          isConfigured: () => client.isConfigured() && client.hasApiKey(),
        }),
      );
    },
  },
  create({ env, logger, overrides }) {
    return {
      provider:
        overrides.jellyfin ?? createJellyfinClient({ env, version: APP_VERSION, ...(logger ? { logger } : {}) }),
    };
  },
};

export const embyDescriptor: IntegrationDescriptor<EmbyClient> = {
  slug: 'emby',
  name: 'Emby',
  description: 'Movies, TV shows, and music library; sign in with Emby',
  categories: ['media'],
  icon: 'tv',
  blueprint: {
    healthProbePath: '/System/Info/Public',
    visibility: 'all_users',
    sortOrder: 13,
    actionLabel: 'Watch',
    getUrl: (_config, env) => env.get('EMBY_URL'),
  },
  envKeys: ['EMBY_URL'],
  optionalEnvKeys: ['EMBY_API_KEY'],
  capabilities: [],
  register: {
    onboarding: (registry) => registry.register(embyAppsTemplate),
    authProviders: (registry, { client, core }) => {
      if (!client) return;
      registry.register(createEmbyAuthProvider(client, core.logger));
    },
    // Same shape as Jellyfin: the library is paged into the index, then movie/TV availability is answered
    // from that index by TMDB id.
    libraryTitleSources: (registry, { client, core }) => {
      if (!client) return;
      for (const source of createEmbyTitleSources(client, core.logger)) registry.register(source);
    },
    mediaAvailability: (registry, { client, core }) => {
      if (!client) return;
      registry.register(
        createLibraryIndexMediaAvailabilitySource({
          id: 'emby',
          libraryIndex: core.libraryIndex,
          formats: {
            movie: { format: 'movie', scheme: JELLYFIN_REF_TMDB_MOVIE },
            tv: { format: 'tv', scheme: JELLYFIN_REF_TMDB_TV },
          },
          isConfigured: () => client.isConfigured() && client.hasApiKey(),
        }),
      );
    },
  },
  create({ env, logger, overrides }) {
    return {
      provider: overrides.emby ?? createEmbyClient({ env, version: APP_VERSION, ...(logger ? { logger } : {}) }),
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
  testConnection: testSeerr,
  capabilities: ['media_requests'],
  summaryOrder: 2,
  register: {
    mediaBackends: (registry, { client }) => {
      if (client) registry.register(createSeerrMediaBackend(client));
    },
    requestSources: (registry, { client }) => {
      if (client) registry.register(createSeerrRequestSource({ seerr: client }));
    },
    issueProviders: (registry, { client, core }) => {
      if (client) {
        registry.register(
          createSeerrIssueProvider({
            seerr: client,
            isActive: () => (core.mediaBackends.active()?.id ?? 'seerr') === 'seerr',
          }),
        );
      }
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
    watchlistImports: (registry, { client }) => {
      if (client) registry.register(createSeerrWatchlistImportSource(client));
    },
    personSources: (registry, { client }) => {
      if (client?.searchPeople && client.getPersonCredits) {
        registry.register(
          createMediaBackendPersonSource({
            id: 'seerr',
            label: 'Seerr',
            provider: client,
            featureIds: ['movies_tv'],
          }),
        );
      }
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
    musicTaste: (registry, { client }) => {
      if (client) registry.register(createTrackseerrMusicTasteSource(client));
    },
    personSources: (registry, { client }) => {
      if (client) {
        registry.register(
          createMusicArtistPersonSource({
            id: 'trackseerr',
            label: 'TrackSeerr',
            provider: client,
            featureIds: ['music'],
          }),
        );
      }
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
      routePrefixes: [
        '/api/requests/music',
        '/api/account/music',
        '/api/account/trackseerr',
        '/api/taste',
        '/api/music/taste',
      ],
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
    ebookLibrarySources: (registry, { client }) => {
      if (client) registry.register(createCalibreWebEbookSource(client));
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
  create({ config, logger, overrides }) {
    const provider = overrides.bookLibrary ?? createCalibreWebClient({ config, logger });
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
  testConnection: testAudiobookshelf,
  capabilities: [],
  register: {
    availabilityCheckers: (registry, { client }) => {
      if (client) registry.register(createAudiobookshelfAvailabilityChecker(client));
    },
    libraryTitleSources: (registry, { client, core }) => {
      if (client) registry.register(createAudiobookshelfTitleSource(client, core.logger));
    },
    audiobookLibrarySources: (registry, { client }) => {
      if (client) registry.register(createAudiobookshelfAudiobookSource(client));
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
    describeHealth: describeShelfmarkHealth,
  },
  envKeys: ['SHELFMARK_URL'],
  optionalEnvKeys: ['SHELFMARK_API_KEY', 'HARDCOVER_API_TOKEN'],
  capabilities: ['book_metadata'],
  summaryOrder: 4,
  register: {
    bookFulfilment: (registry, { client }) => {
      if (client) registry.register(createShelfmarkBackend(client.bookMetadata));
    },
    collectionGaps: (registry, { core }) =>
      registry.register(
        createShelfmarkGapSource({
          baseUrl: core.config.shelfmarkUrl,
          apiKey: core.config.shelfmarkApiKey,
          logger: core.logger,
        }),
      ),
  },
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
    const bookDiscover = overrides.bookDiscover ?? createBookDiscoverClient({ config, hardcoverLimiter: sharedHardcoverLimiter });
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
    testConnection: testAudioBookRequest,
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
    testConnection: testKomga,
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

export interface KavitaDescriptorOptions {
  /** The only way Kavita reaches the network; tests pass a fake. Defaults to global fetch. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Kavita serves comics, manga and ebooks next to Komga as one more comics source: series browsing
 * and per-book downloads through one user-scoped Auth Key (`x-api-key`, Kavita 0.9.x). Give that
 * Kavita user only the Login and Download roles (and the libraries to expose) for a read-only setup.
 */
export function createKavitaDescriptor(
  options: KavitaDescriptorOptions = {},
): IntegrationDescriptor<KavitaClient> {
  return {
    slug: 'kavita',
    name: 'Kavita',
    description: 'Browse and download comics, manga and ebooks',
    categories: ['books'],
    icon: 'book',
    blueprint: {
      healthProbePath: '/api/health',
      visibility: 'admin_only',
      sortOrder: 49,
      actionLabel: 'Open',
      getUrl: (_config, env) => parseUrlEnv(env, 'KAVITA_URL'),
    },
    envKeys: ['KAVITA_URL', 'KAVITA_API_KEY'],
    testConnection: testKavita,
    capabilities: [],
    register: {
      comicSources: (registry, { client }) => {
        if (client) registry.register(createKavitaComicSource(client));
      },
    },
    features: [
      {
        id: 'comics',
        label: 'Comics',
        description: 'Browse and download comics and manga.',
        routePrefixes: ['/api/comics', '/api/library/items/kavita'],
        isConfigured: ({ client }) => client?.isConfigured === true,
      },
    ],
    create({ env, logger }) {
      const baseUrl = parseUrlEnv(env, 'KAVITA_URL', logger);
      const provider = createKavitaClient({
        baseUrl,
        apiKey: env.get('KAVITA_API_KEY'),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      return { provider };
    },
  };
}

export const kavitaDescriptor = createKavitaDescriptor();

export interface OmbiDescriptorOptions {
  /** The only way Ombi reaches the network; tests pass a fake. Defaults to global fetch. */
  readonly fetchImpl?: typeof fetch;
}

const OMBI_TRUE = new Set(['1', 'true', 'yes', 'on']);

/**
 * Ombi takes movie and TV requests. One service API key plus the `UserName` header attributes each
 * request to the Ombi user imported from the same Plex or Jellyfin account as the Home Lobby user (an admin-grade key: env only).
 * With Seerr also configured, Seerr stays the active browse and request backend unless
 * `OMBI_PREFERRED` is set; both keep feeding the recent list, the availability watcher and the quotas.
 */
export function createOmbiDescriptor(
  options: OmbiDescriptorOptions = {},
): IntegrationDescriptor<OmbiClient> {
  return {
    slug: 'ombi',
    name: 'Ombi',
    description: 'Request movies and TV shows',
    categories: ['requests', 'media'],
    icon: 'film',
    blueprint: {
      healthProbePath: '/api/v1/Status/info',
      visibility: 'all_users',
      sortOrder: 21,
      actionLabel: 'Request',
      getUrl: (_config, env) => parseUrlEnv(env, 'OMBI_URL'),
    },
    envKeys: ['OMBI_URL', 'OMBI_API_KEY'],
    testConnection: testOmbi,
    optionalEnvKeys: ['OMBI_PREFERRED'],
    capabilities: ['media_requests'],
    register: {
      mediaBackends: (registry, { client, env, core }) => {
        if (!client) return;
        const preferred = OMBI_TRUE.has(env.get('OMBI_PREFERRED').trim().toLowerCase());
        registry.register(
          createOmbiMediaBackend(client, {
            priority: preferred ? OMBI_PREFERRED_MEDIA_BACKEND_PRIORITY : OMBI_MEDIA_BACKEND_PRIORITY,
            logger: core.logger,
          }),
        );
      },
      requestSources: (registry, { client }) => {
        if (client) registry.register(createOmbiRequestSource({ ombi: client }));
      },
      issueProviders: (registry, { client, core }) => {
        if (client) {
          registry.register(
            createOmbiIssueProvider({ ombi: client, isActive: () => core.mediaBackends.active()?.id === 'ombi' }),
          );
        }
      },
      nativeQuotas: (registry, { client }) => {
        if (client) registry.register(createOmbiQuotaSource(client));
      },
      // Listed in users' notification settings only once Ombi is set up.
      notificationSources: (registry, { client }) => {
        if (client?.isConfigured) registry.register(ombiNotificationSource);
      },
    },
    features: [
      {
        id: 'movies_tv',
        label: 'Movies and TV',
        description: 'Browse, request and track movies and shows.',
        routePrefixes: ['/api/requests/media'],
        isConfigured: ({ client }) => client?.isConfigured === true,
      },
    ],
    create({ env, logger }) {
      const baseUrl = parseUrlEnv(env, 'OMBI_URL', logger);
      const provider = createOmbiClient({
        baseUrl,
        apiKey: env.get('OMBI_API_KEY'),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      });
      return {
        provider,
        linker: {
          service: 'ombi',
          async ensureAccount(user) {
            if (!provider.isConfigured) return { service: 'ombi', status: 'unavailable' };
            const lookup = await provider.lookupUser(user);
            if (lookup.kind === 'linked') {
              return {
                service: 'ombi',
                status: 'linked',
                identity: {
                  externalId: lookup.user.id,
                  username: lookup.user.userName,
                  ...(lookup.user.email ? { email: lookup.user.email } : {}),
                },
              };
            }
            return {
              service: 'ombi',
              status: 'missing',
              detail:
                lookup.kind === 'admin_blocked'
                  ? 'Media-server account is an Ombi administrator'
                  : ombiNotLinkedMessage(),
            };
          },
        },
      };
    },
  };
}

export const ombiDescriptor = createOmbiDescriptor();

export interface NavidromeDescriptorOptions {
  /** The only way Navidrome reaches the network; tests pass a fake. Defaults to global fetch. */
  readonly fetchImpl?: typeof fetch;
  /** Test seam for the per-request token salt. */
  readonly saltFactory?: () => string;
}

/**
 * Navidrome (or any OpenSubsonic server) serves a music library: album and artist browsing plus
 * availability badges on music discovery. Read-only. Give Home Lobby a non-admin Navidrome user and
 * prefer an API key over a password; see docs/INTEGRATIONS_SETUP.md.
 */
export function createNavidromeDescriptor(
  options: NavidromeDescriptorOptions = {},
): IntegrationDescriptor<NavidromeClient> {
  return {
    slug: 'navidrome',
    name: 'Navidrome',
    description: 'Browse your music library',
    categories: ['media'],
    icon: 'music',
    blueprint: {
      healthProbePath: '/rest/getOpenSubsonicExtensions?v=1.16.1&c=HomeLobby&f=json',
      visibility: 'admin_only',
      sortOrder: 48,
      actionLabel: 'Open',
      getUrl: (_config, env) => parseUrlEnv(env, 'NAVIDROME_URL'),
    },
    envKeys: ['NAVIDROME_URL'],
    optionalEnvKeys: ['NAVIDROME_API_KEY', 'NAVIDROME_USERNAME', 'NAVIDROME_PASSWORD'],
    capabilities: [],
    register: {
      musicLibrarySources: (registry, { client }) => {
        if (client) registry.register(createNavidromeMusicSource(client));
      },
      onboarding: (registry) => registry.register(navidromeAppsTemplate),
    },
    features: [
      {
        id: 'music_library',
        label: 'Music library',
        description: 'Browse albums and artists in your music library.',
        routePrefixes: ['/api/music-library'],
        isConfigured: ({ client }) => client?.isConfigured === true,
      },
    ],
    create({ env, logger }) {
      const baseUrl = parseUrlEnv(env, 'NAVIDROME_URL', logger);
      const provider = createNavidromeClient({
        baseUrl,
        username: env.get('NAVIDROME_USERNAME'),
        password: env.get('NAVIDROME_PASSWORD'),
        apiKey: env.get('NAVIDROME_API_KEY'),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(options.saltFactory ? { saltFactory: options.saltFactory } : {}),
      });
      return { provider };
    },
  };
}

export const navidromeDescriptor = createNavidromeDescriptor();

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
  testConnection: testTautulli,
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
    personalStats: (registry, { client, core }) => {
      if (client) {
        registry.register({
          id: 'tautulli',
          serviceSlug: 'tautulli',
          featureIds: ['stats'],
          isConfigured: () =>
            core.config.tautulliUrl.trim().length > 0 && core.config.tautulliApiKey.trim().length > 0,
          // Tautulli keys everything on the Plex user id; an unlinked account gets its own reason.
          handles: (user) => user.plexUserId !== null,
          provider: client,
        });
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

/**
 * Jellystat v2 (the Tautulli equivalent for Jellyfin): a Jellyfin user's own watch stats, history
 * and "Because you watched" taste. The API key is server-wide, so every call filters to the
 * signed-in user; see `providers/jellystat.ts`.
 */
export const jellystatDescriptor: IntegrationDescriptor<JellystatClient> = {
  slug: 'jellystat',
  name: 'Jellystat',
  description: 'Watch statistics for Jellyfin users',
  categories: ['utilities'],
  icon: 'server',
  blueprint: {
    healthProbePath: '/health',
    visibility: 'admin_only',
    sortOrder: 81,
    actionLabel: 'Open',
    getUrl: (_config, env) => parseUrlEnv(env, 'JELLYSTAT_URL'),
  },
  envKeys: ['JELLYSTAT_URL', 'JELLYSTAT_API_KEY'],
  testConnection: testJellystat,
  capabilities: [],
  register: {
    personalStats: (registry, { client }) => {
      if (client) {
        registry.register({
          id: 'jellystat',
          serviceSlug: 'jellystat',
          featureIds: ['stats'],
          isConfigured: () => client.isConfigured(),
          handles: (user) => jellyfinUserIdOf(user) !== null,
          provider: client,
        });
      }
    },
    userStats: (registry, { client, core }) => {
      if (client) {
        registry.register(
          createJellystatStatProvider({
            stats: client,
            configured: client.isConfigured(),
            ...(core.now ? { now: core.now } : {}),
          }),
        );
      }
    },
    tasteSources: (registry, { client, clients, core }) => {
      const jellyfin = clients.get(jellyfinDescriptor);
      if (client && jellyfin) {
        registry.register(createJellystatTasteSource({ jellystat: client, jellyfin, logger: core.logger }));
      }
    },
  },
  // Asked before Tautulli so a Jellyfin account is looked up in Jellystat first.
  registrationOrder: { personalStats: -1 },
  features: [
    {
      id: 'stats',
      label: 'Watch stats',
      description: 'Personal viewing statistics and watch history.',
      isConfigured: ({ client }) => client?.isConfigured() === true,
    },
  ],
  create({ env, logger }) {
    return { provider: createJellystatClient({ env, ...(logger ? { logger } : {}) }) };
  },
};

function kumaFetch(core: CoreServices): { fetchImpl?: typeof fetch } {
  const fetchImpl = core.fetchFor?.('uptime-kuma');
  return fetchImpl ? { fetchImpl } : {};
}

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
  envKinds: { UPTIME_KUMA_URL: 'url', UPTIME_KUMA_SLUG: 'text' },
  capabilities: [],
  register: {
    uptimeSources: (registry, { core }) =>
      registry.register(
        createUptimeKumaUptimeSource({
          getUrl: () => core.config.uptimeKumaUrl,
          getSlug: () => core.config.uptimeKumaSlug,
          timeoutMs: core.config.statusProbeTimeoutMs,
          ...kumaFetch(core),
        }),
      ),
    bannerSources: (registry, { core }) =>
      registry.register(
        createUptimeKumaBannerSource({
          getUrl: () => core.config.uptimeKumaUrl,
          getSlug: () => core.config.uptimeKumaSlug,
          timeoutMs: core.config.statusProbeTimeoutMs,
          ...kumaFetch(core),
          logger: core.logger,
        }),
      ),
  },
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
      registry.register(createBooksRequestSource({
        db: core.db,
        bookReconciler: core.bookReconciler,
        bookCancellation: core.bookCancellation,
      })),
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
    // Downloads (audiobooks, podcasts, comics) are Home Lobby's own surface, whichever server backs them.
    onboarding: (registry) => {
      registry.register(audiobookPlayersTemplate);
      registry.register(podcastPlayersTemplate);
      registry.register(comicReadersTemplate);
      registry.register(adminAuthenticatorTemplate);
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
    embyDescriptor,
    seerrDescriptor,
    ombiDescriptor,
    trackseerrDescriptor,
    calibreWebDescriptor,
    audiobookshelfDescriptor,
    shelfmarkDescriptor,
    audiobookRequestDescriptor,
    komgaDescriptor,
    kavitaDescriptor,
    navidromeDescriptor,
    tautulliDescriptor,
    jellystatDescriptor,
    uptimeKumaDescriptor,
    appriseDescriptor,
    homelobbyDescriptor,
  ]);
}
