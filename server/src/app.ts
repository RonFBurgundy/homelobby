import type {
  AudiobookLibrarySourceRegistry,
  EbookLibrarySourceRegistry,
} from './services/bookLibrary/types.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import type { LookupAllFn, WebhookTransport } from './security/publicUrl.js';
import fastifyStatic from '@fastify/static';
import type Database from 'better-sqlite3';
import { createUntrustedProxyWarner } from './security/proxyWarning.js';
import { checkSealedSecrets } from './security/secretHealth.js';
import { isPublicHostRequest, requestCookieSecurity } from './security/cookieOptions.js';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import {
  FEATURE_IDS,
  HealthResponseSchema,
  type HealthResponse,
  SAVED_ITEM_KINDS,
} from '@homelobby/shared';
import { createPrettyStream } from './logging/prettyStream.js';
import { registerRequestLog } from './logging/requestLog.js';
import { buildStartupReport, type StartupReport } from './services/startupReport.js';
import type { AppConfig } from './config.js';
import { createRateLimitOptions } from './security/rateLimit.js';
import { createUpstreamCaches } from './lib/upstreamCaches.js';
import { getUserPreferences, openDatabase } from './db/index.js';
import type { AccountDataProvider } from './services/accountData/index.js';
import { createQuotaService, createQuotaSettings, resolveQuotaLimits, type NativeQuotaSource, type QuotaRegistry } from './services/quotas/index.js';
import {
  createOnboardingService,
  resolveOnboardingLinkHosts,
  type OnboardingRegistry,
} from './services/onboarding/index.js';
import { registerIssuesRoutes } from './routes/issues.js';
import { registerOnboardingRoutes } from './routes/onboarding.js';
import {
  createEmailChannel,
  createNotificationDefaults,
  createWebhookChannel,
  suppressDelivery,
  createWebhookService,
  createNotificationService,
  createWatcherScheduler,
  pruneNotifications,
  type NotificationSourceRegistry,
} from './services/notifications/index.js';
import { createBookReconciler } from './services/bookReconcile.js';
import type { AvailabilityCheckerRegistry } from './services/availability/index.js';
import {
  createAudiobookshelfItemResolver,
  createCalibreItemResolver,
  createComicItemResolver,
  createComicTitleSource,
  createMusicLibraryTitleSource,
  canSeeLibraryFormat,
  createViewerLibraryLookup,
  createPodcastTitleSources,
  createLibraryIndexService,
  createLibraryItemResolverRegistry,
  type LibraryItemResolver,
  type LibraryTitleSourceRegistry,
} from './services/libraryIndex/index.js';
import { registerAccountRoutes } from './routes/account.js';
import { registerAudiobooksRoutes } from './routes/audiobooks.js';
import { registerPodcastsRoutes } from './routes/podcasts.js';
import { registerComicsRoutes } from './routes/comics.js';
import { registerMusicLibraryRoutes } from './routes/musicLibrary.js';
import {
  createAudiobookshelfPodcastSource,
  createPodcastSourceRegistry,
  type PodcastSource,
} from './services/podcasts/index.js';
import { createMediaAvailabilityService } from './services/mediaAvailability/index.js';
import { registerLibraryIndexRoutes } from './routes/libraryIndex.js';
import { registerTitleLinksRoutes } from './routes/titleLinks.js';
import {
  createDefaultTitleLinkRegistry,
  type TitleLinkAdapter,
} from './services/titleLinks/index.js';
import { registerCollectionGapsRoutes } from './routes/collectionGaps.js';
import { createCollectionGapsService, type CollectionGapSource } from './services/collectionGaps/index.js';
import { registerMusicTasteRoutes } from './routes/musicTaste.js';
import { createMusicTasteService, type MusicTasteSource } from './services/musicTaste/index.js';
import { listLiveBookRequestExternalIds } from './db/bookRequests.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerAuthProviderAdminRoutes } from './routes/authProviders.js';
import { registerTotpRoutes } from './routes/totp.js';
import { createTotpService } from './services/totp/index.js';
import { createPlexUserTokenStore } from './services/plexUserTokens/index.js';
import { registerBooksRoutes } from './routes/books.js';
import { registerSavedRoutes } from './routes/saved.js';
import { registerWatchlistRoutes } from './routes/watchlist.js';
import { createCollectService } from './services/collect/index.js';
import {
  createLocalWatchlistAdapter,
  createWatchlistService,
  type WatchlistImportRegistry,
  type WatchlistSourceRegistry,
} from './services/watchlist/index.js';
import { registerFeaturesRoutes } from './routes/features.js';
import { registerUserDirectoryRoutes } from './routes/userDirectory.js';
import {
  createEmbyUserDirectoryAdapter,
  createJellyfinUserDirectoryAdapter,
  createPlexUserDirectoryAdapter,
  createUserDirectory,
  type UserDirectoryAdapter,
  type UserDirectoryRegistry,
} from './services/userDirectory/index.js';
import { registerNotificationDefaultsRoutes } from './routes/notificationDefaults.js';
import { registerQuotaSettingsRoutes } from './routes/quotaSettings.js';
import { registerBookRoutingRoutes } from './routes/bookRouting.js';
import { createBookRoutingSettings } from './services/bookFulfilment/index.js';
import { createBookCancellation } from './services/requests/bookCancel.js';
import { registerGeneralSettingsRoutes } from './routes/generalSettings.js';
import { createGeneralSettings } from './services/generalSettings.js';
import { registerConnectionsRoutes } from './routes/connections.js';
import { createConnectionService } from './services/connections.js';
import { createConnectionTester } from './services/connectionTest.js';
import {
  createFeatureService,
  type ExtraFeature,
  type FeatureService,
} from './services/features/index.js';
import { collectFeatureRules, installFeatureGuard } from './security/featureGuard.js';
import { registerGuidesRoutes } from './routes/guides.js';
import type { IssueProviderRegistry } from './services/issues/index.js';
import {
  createRequestStatusWatcher,
  pruneRequestStatusSnapshots,
  type RequestSourceRegistry,
} from './services/requests/index.js';
import { registerRequestsRoutes } from './routes/requests.js';
import { registerServiceRoutes } from './routes/services.js';
import { registerThemeRoutes } from './routes/theme.js';
import { registerBrandingRoutes } from './routes/branding.js';
import { createBrandingAssets } from './services/brandingAssets.js';
import { registerRecommendationsRoutes } from './routes/recommendations.js';
import { registerActivityRoutes } from './routes/activity.js';
import { registerPeopleRoutes } from './routes/people.js';
import { registerStatsRoutes } from './routes/stats.js';
import {
  createPeopleService,
  type PersonSource,
  type PersonSourceRegistry,
} from './services/people/index.js';
import {
  createActivityService,
  createActivitySourceRegistry,
  createLocalActivitySource,
  createRequestActivitySource,
  createWatchActivitySource,
  type ActivitySource,
} from './services/activity/index.js';
import {
  createLinkedAccountsSetupSource,
  createLocalSetupSource,
  createOnboardingSetupSource,
  createSetupService,
  createSetupSourceRegistry,
  type SetupSource,
} from './services/setup/index.js';
import {
  createRecommendationsService,
  type CandidateSourceRegistry,
  type TasteSourceRegistry,
} from './services/recommendations/index.js';
import {
  createPersonalStatsProvider,
  createUserStatsService,
  type PersonalStatsSourceRegistry,
  type UserStatProviderRegistry,
} from './services/stats/index.js';
import { registerBannerRoutes } from './routes/banners.js';
import {
  createAnnouncementBannerSource,
  type BannerSource,
} from './services/banners/index.js';
import { registerStatusRoutes } from './routes/status.js';
import { registerUpgradesRoutes } from './routes/upgrades.js';
import { registerHooksRoutes } from './routes/hooks.js';
import type { WebhookAdapterRegistry } from './services/webhooks/index.js';
import { createAuthPreHandlers, pruneExpiredSessions } from './security/sessions.js';
import {
  createProviderRegistryFromInstances,
  type AudiobookshelfClient,
  type BookDiscoverProvider,
  type BookLibraryProvider,
  type BookMetadataProvider,
  type MediaRequestProvider,
  type MusicRequestProvider,
  type ProviderOverrides,
  type ProviderRegistry,
  type StatsProvider,
} from './providers/index.js';
import {
  createOidcAuthProvider,
  createOidcSettingsStore,
  oidcRedirectUri,
  type AuthProviderAdapter,
} from './services/auth/index.js';
import { APP_VERSION } from './version.js';
import { embyDescriptor, jellyfinDescriptor } from './integrations/descriptors.js';
import type { EmbyClient } from './providers/emby.js';
import type { JellyfinClient } from './providers/jellyfin.js';
import { createPlexAuthClient, type PlexAuthClient } from './services/plexAuth.js';
import { createAccountLinking } from './services/accountLinking.js';
import { resolveUser } from './services/identity/index.js';
import { createSmtpMailer, type SmtpMailer } from './services/smtpClient.js';
import {
  createCapabilityRegistries,
  createDefaultIntegrationRegistry,
  registerIntegrationRoutes,
  validateDeclaredEnv,
  type CoreServices,
  type IntegrationRegistry,
} from './integrations/index.js';
import { syncServicesFromEnv } from './services/envServiceSync.js';
import { createStatusEngine, type StatusEngine } from './services/statusEngine.js';

const SESSION_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PODCAST_PROBE_INTERVAL_MS = 5 * 60 * 1000;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * The only writes a read-only copy still answers. Everything else under /api/ that is not a GET
 * is refused, including every sign-in route: the copy is entered with a pre-minted session, never
 * by signing in to the real providers.
 *  - POST /api/auth/logout and /api/auth/logout-all end the caller's own session in the cloned
 *    database; they call no upstream.
 *  - POST /api/library/formats is a lookup carried in a POST body; it only reads the local index.
 *  - POST /api/admin/connections/:slug/test tries typed values against an upstream and stores nothing.
 */
const READ_ONLY_ALLOWED_POSTS: ReadonlySet<string> = new Set([
  '/api/auth/logout',
  '/api/auth/logout-all',
  '/api/library/formats',
  '/api/title-links/resolve',
]);

/** The admin connection test sends typed values to an upstream once and writes nothing. */
const CONNECTION_TEST_PATH = /^\/api\/admin\/connections\/[a-z0-9-]+\/test$/;

export function isRefusedInReadOnly(method: string, url: string): boolean {
  const upper = method.toUpperCase();
  const path = (url.split('?')[0] ?? '').replace(/\/+$/, '');
  if (!path.startsWith('/api/')) return false;
  // The browser return from an external identity provider is a GET that mints a session.
  if (upper === 'GET' && /^\/api\/auth\/[^/]+\/callback$/.test(path)) return true;
  if (!STATE_CHANGING_METHODS.has(upper)) return false;
  if (upper === 'POST' && CONNECTION_TEST_PATH.test(path)) return false;
  return !(upper === 'POST' && READ_ONLY_ALLOWED_POSTS.has(path));
}

export interface BuildAppOptions {
  readonly config: AppConfig;
  readonly logger?: boolean;
  /** Receives the log lines instead of stdout (tests capture them); ignored when `logger` is false. */
  readonly logStream?: { write(line: string): void };
  readonly db?: Database.Database;
  readonly plexAuth?: PlexAuthClient;
  /** Extra sign-in provider adapters (tests register fakes); Plex is always registered first. */
  readonly authProviders?: readonly AuthProviderAdapter[];
  /** Fetch used for OIDC discovery, JWKS, token and userinfo calls (tests inject a stub). */
  readonly oidcFetch?: typeof fetch;
  readonly statusEngine?: StatusEngine;
  readonly providers?: ProviderRegistry;
  /** Override the integration descriptor registry (tests register extra integrations). */
  readonly integrations?: IntegrationRegistry;
  readonly tautulli?: StatsProvider;
  readonly calibreWeb?: BookLibraryProvider;
  readonly audiobookshelf?: AudiobookshelfClient;
  readonly jellyfin?: JellyfinClient;
  readonly emby?: EmbyClient;
  /** Override the library availability checker registry (tests register extra libraries). */
  readonly availabilityCheckers?: AvailabilityCheckerRegistry;
  /** Library catalogues the cross-format index covers; defaults to every descriptor's adapters. */
  readonly libraryTitleSources?: LibraryTitleSourceRegistry;
  /** Extra by-id library item resolvers registered after the built-in ones (tests, embedding). */
  readonly libraryItemResolvers?: readonly LibraryItemResolver[];
  /** Extra podcast sources registered after Audiobookshelf (tests register fake sources). */
  readonly extraPodcastSources?: readonly PodcastSource[];
  /** Overrides the sweep cadence (tests). */
  readonly libraryIndexTiming?: { readonly startupDelayMs?: number; readonly intervalMs?: number };
  readonly seerr?: MediaRequestProvider;
  readonly trackseerr?: MusicRequestProvider;
  readonly bookMetadata?: BookMetadataProvider;
  readonly bookDiscover?: BookDiscoverProvider;
  readonly smtpMailer?: SmtpMailer;
  /** Env source for REQUEST_LIMIT_* quota variables (defaults to process.env). */
  readonly quotaEnv?: Readonly<Record<string, string | undefined>>;
  /** Override the quota registry (tests register extra integrations). */
  readonly quotaRegistry?: QuotaRegistry;
  /** Extra native quota sources registered after the built-ins (tests register fakes). */
  readonly extraNativeQuotaSources?: readonly NativeQuotaSource[];
  /** Extra missing-volume sources (tests register a fake second one). */
  readonly extraCollectionGapSources?: readonly CollectionGapSource[];
  readonly extraMusicTasteSources?: readonly MusicTasteSource[];
  /** Account data providers added after the descriptors' own (tests, embedding). */
  readonly extraAccountDataProviders?: readonly AccountDataProvider[];
  /** Per-provider time limit for `GET /api/account/summary`, in milliseconds. */
  readonly accountDataTimeoutMs?: number;
  /** Override the onboarding template registry (tests register extra templates). */
  readonly onboardingRegistry?: OnboardingRegistry;
  /** Override the onboarding check cache TTL (tests pass 0 to observe upstream changes immediately). */
  readonly onboardingCacheTtlMs?: number;
  /** Env read for `ONBOARDING_LINK_HOSTS`; defaults to `process.env`. */
  readonly onboardingEnv?: Readonly<Record<string, string | undefined>>;
  /** Override the notification source registry (tests register extra sources). */
  readonly notificationSources?: NotificationSourceRegistry;
  /** Test seams for personal webhooks: DNS lookup and the pinned HTTPS transport. */
  readonly webhookLookup?: LookupAllFn;
  readonly webhookTransport?: WebhookTransport;
  /** The only way Apprise reaches the network; tests pass a fake. Defaults to global fetch. */
  readonly appriseFetch?: typeof fetch;
  /** Override the recent-requests source registry (tests register extra sources). */
  readonly requestSources?: RequestSourceRegistry;
  /** Override the Discover footer stat providers (tests register extra integrations). */
  readonly userStatProviders?: UserStatProviderRegistry;
  /** Override the personal stats source registry (tests register extra integrations). */
  readonly personalStatsSources?: PersonalStatsSourceRegistry;
  /** Per-provider timeout for the footer stats (tests). */
  readonly userStatsTimeoutMs?: number;
  /** Override the recommendation taste/candidate source registries (tests register extra sources). */
  readonly tasteSources?: TasteSourceRegistry;
  readonly candidateSources?: CandidateSourceRegistry;
  /** Override the issue provider registry (tests register extra providers). */
  readonly issueProviders?: IssueProviderRegistry;
  /** fetch used by the admin connection check (tests inject one so nothing leaves the process). */
  readonly connectionFetch?: typeof fetch;
  readonly startBackgroundWorkers?: boolean;
  /** Override the inbound webhook adapter registry (tests register extra adapters). */
  readonly webhookAdapters?: WebhookAdapterRegistry;
  /** Override the ebook / audiobook library registries (tests register extra sources). */
  readonly ebookLibrarySources?: EbookLibrarySourceRegistry;
  readonly audiobookLibrarySources?: AudiobookLibrarySourceRegistry;
  /** Override the watchlist source registry (tests register extra adapters). */
  readonly watchlistSources?: WatchlistSourceRegistry;
  /** Override the watchlist import registry (tests register extra import sources). */
  readonly watchlistImports?: WatchlistImportRegistry;
  /** Env read for `INBOUND_WEBHOOK_SECRET_*`; defaults to `process.env`. */
  readonly inboundWebhookEnv?: Record<string, string | undefined>;
  /** Override the collect kind list (tests register extra kinds). */
  readonly collectKinds?: readonly string[];
  /** Override the user directory registry (tests register extra adapters). */
  readonly userDirectory?: UserDirectoryRegistry;
  /** Extra user directory adapters registered after the built-in Plex adapter (tests). */
  readonly extraUserDirectoryAdapters?: readonly UserDirectoryAdapter[];
  /** Extra banner sources registered after the built-in announcements and Uptime Kuma ones (tests). */
  readonly extraBannerSources?: readonly BannerSource[];
  /** Extra activity sources registered after the built-in local, request, and watch ones (tests). */
  readonly extraActivitySources?: readonly ActivitySource[];
  /** Override the person source registry (tests register extra sources). */
  readonly personSources?: PersonSourceRegistry;
  /** Extra person sources registered after the built-in integration adapters (tests). */
  readonly extraPersonSources?: readonly PersonSource[];
  /** Extra setup sources registered after the built-in onboarding, linked-accounts, and local ones (tests). */
  readonly extraSetupSources?: readonly SetupSource[];
  /** Extra title-link adapters registered after the built-in ones (tests register fakes). */
  readonly extraTitleLinkAdapters?: readonly TitleLinkAdapter[];
  /** fetch used by the Uptime Kuma banner source (tests inject one so nothing leaves the process). */
  readonly bannerFetch?: typeof fetch;
  /** fetch used by the Plex watchlist adapter (tests inject one so nothing leaves the process). */
  readonly plexWatchlistFetch?: typeof fetch;
  /** Clock override for the upstream SWR response caches (tests). */
  readonly upstreamCacheNow?: () => number;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Read-only summary of configured integrations and risky settings, printed at startup. */
    readonly startupReport: StartupReport;
  }
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config } = options;
  const allowedOrigins = new Set<string>([
    new URL(config.appOrigin).origin,
    ...config.additionalOrigins,
  ]);

  const app = Fastify({
    trustProxy: config.trustProxy,
    // People ids are encoded names and may be 300 characters; the router's default cap is 100.
    routerOptions: { maxParamLength: 300 },
    logController: new LogController({ disableRequestLogging: true }),
    logger:
      options.logger === false
        ? false
        : {
            level: config.logLevel,
            ...(options.logStream
              ? { stream: options.logStream }
              : config.logFormat === 'pretty'
                ? { stream: createPrettyStream({ logLevel: config.logLevel }) }
                : {}),
            redact: {
              paths: [
                'req.headers.cookie',
                'req.headers.authorization',
                'req.headers["x-csrf-token"]',
                'res.headers["set-cookie"]',
                '*.token',
                '*.apiKey',
                '*.secret',
                '*.password',
                '*.csrfToken',
                '*.rawToken',
                '*.authToken',
                '*.plexServerToken',
                '*.tautulliApiKey',
                '*.calibreWebPassword',
                '*.seerrApiKey',
                '*.trackseerrApiKey',
                '*.trackseerrInternalSecret',
                '*.shelfmarkApiKey',
                '*.audiobookshelfApiKey',
                '*.hardcoverApiToken',
                '*.smtpPass',
                '*.sessionSecret',
              ],
              censor: '[REDACTED]',
            },
          },
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    // Plex sign-in uses a same-tab redirect, so no popup needs an opener handle.
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    // HSTS is sent per request (public host only) by the onSend hook below.
    hsts: false,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    // Never pin HSTS on a LAN/additional-origin response: that would force https on a host with no TLS.
    if (isPublicHostRequest(request, config) && requestCookieSecurity(request, config).secure) {
      reply.header('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }
    return payload;
  });

  const warnIfProxyUntrusted = createUntrustedProxyWarner(config.trustProxy, app.log);
  app.addHook('onRequest', async (request) => {
    warnIfProxyUntrusted(request.headers);
  });

  if (config.readOnly) {
    app.addHook('onRequest', async (request, reply) => {
      if (!isRefusedInReadOnly(request.method, request.url)) {
        return;
      }
      return reply.code(403).send({ error: 'This copy is read-only.', code: 'read_only' });
    });
  }

  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/')) {
      return;
    }
    if (!STATE_CHANGING_METHODS.has(request.method.toUpperCase())) {
      return;
    }
    const originHeader = request.headers.origin;
    if (originHeader !== undefined) {
      if (typeof originHeader !== 'string' || !allowedOrigins.has(originHeader)) {
        return reply.code(403).send({ error: 'Cross-origin request blocked' });
      }
    }
  });

  app.setErrorHandler((err, request, reply) => {
    const rawStatus = (err as { readonly statusCode?: unknown }).statusCode;
    const statusCode =
      typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    if (statusCode >= 500) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      request.log.error({ err: message, statusCode }, 'Unhandled server error');
      return reply.code(500).send({ error: 'Internal server error' });
    }
    const message = err instanceof Error && err.message.length > 0 ? err.message : 'Request failed';
    return reply.code(statusCode).send({ error: message });
  });

  await app.register(cookie, {
    secret: config.sessionSecret,
  });

  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

  const ownsDb = options.db === undefined;
  const db = options.db ?? openDatabase(path.join(config.dataDir, 'homelobby.db'));

  await app.register(rateLimit, createRateLimitOptions(db, config.sessionSecret));

  await app.register(compress, {
    global: true,
    threshold: 1024,
    encodings: ['br', 'gzip'],
    brotliOptions: {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
      },
    },
    customTypes: (contentType: string) => {
      const mime = contentType.split(';', 1)[0]?.trim() ?? '';
      return /^(?:text\/(?!event-stream\b)|application\/(?:json|javascript|manifest\+json)\b|image\/svg\+xml\b)/i.test(
        mime,
      );
    },
  });

  const integrations = options.integrations ?? createDefaultIntegrationRegistry();
  const descriptors = integrations.list();
  validateDeclaredEnv(descriptors);
  app.decorate('startupReport', buildStartupReport(config, descriptors));
  registerRequestLog(app);

  // Filled once the provider clients exist; the `podcasts` feature reads it lazily.
  const podcastSources = createPodcastSourceRegistry();
  // App-owned features no integration provides; the three always-configured ones are core pages.
  const extraFeatures: readonly ExtraFeature[] = [
    {
      id: FEATURE_IDS.podcasts,
      label: 'Podcasts',
      description: 'Browse and download podcast episodes.',
      routePrefixes: ['/api/podcasts'],
      isConfigured: () => podcastSources.anyAvailable(),
    },
    {
      id: FEATURE_IDS.ereaderDelivery,
      label: 'E-reader delivery',
      description: 'Send ebooks to a personal e-reader by email.',
      routePrefixes: ['/api/books/ereaders', '/api/books/:id/send'],
      isConfigured: () => smtpMailer.isConfigured,
    },
    {
      id: FEATURE_IDS.status,
      label: 'Service status',
      description: 'Live status of the services on this server.',
      routePrefixes: ['/api/status'],
      isConfigured: () => true,
    },
    {
      id: FEATURE_IDS.upgrades,
      label: 'Upgrades',
      description: 'Upgrade goals and donations.',
      routePrefixes: ['/api/upgrades'],
      isConfigured: () => true,
    },
    {
      id: FEATURE_IDS.issues,
      label: 'Issue reports',
      description: 'Report and follow problems with media.',
      routePrefixes: ['/api/issues'],
      isConfigured: () => true,
    },
  ];
  // Registered before any route so every route's own preHandlers run first; the service is built
  // later, hence the getter.
  let featureService: FeatureService | undefined;
  installFeatureGuard(app, {
    features: () => {
      if (!featureService) throw new Error('Feature service used before it was created');
      return featureService;
    },
    rules: collectFeatureRules(descriptors, extraFeatures),
  });

  try {
    syncServicesFromEnv(db, config, integrations);
  } catch (err) {
    app.log.warn(
      { err: err instanceof Error ? err.message : 'Unknown error' },
      'Failed to sync services from environment',
    );
  }

  const plexAuth = options.plexAuth ?? createPlexAuthClient(config);
  // Every integration builds its own client once; the capability hooks look clients up by slug.
  const overrides: ProviderOverrides = options.providers
    ? {
        bookLibrary: options.providers.bookLibrary,
        audiobookshelf: options.providers.audiobookshelf,
        jellyfin: options.jellyfin,
        emby: options.emby,
        mediaRequests: options.providers.mediaRequests,
        musicRequests: options.providers.musicRequests,
        bookMetadata: options.providers.bookMetadata,
        bookDiscover: options.providers.bookDiscover,
        stats: options.providers.stats,
      }
    : {
        bookLibrary: options.calibreWeb,
        audiobookshelf: options.audiobookshelf,
        jellyfin: options.jellyfin,
        emby: options.emby,
        mediaRequests: options.seerr,
        musicRequests: options.trackseerr,
        bookMetadata: options.bookMetadata,
        bookDiscover: options.bookDiscover,
        stats: options.tautulli,
      };
  const instances = integrations.instantiate({ config, logger: app.log, overrides });
  const providers = options.providers ?? createProviderRegistryFromInstances(instances);

  const accountLinking = createAccountLinking({
    linkers: providers.accountLinkers,
    logger: app.log,
    db,
  });
  const jellyfin = instances.clients.get(jellyfinDescriptor);
  const emby = instances.clients.get(embyDescriptor);
  const oidcSettings = createOidcSettingsStore({
    db,
    sessionSecret: config.sessionSecret,
    readEnv: config.readEnv,
    logger: app.log,
  });
  oidcSettings.warnIfOpenRegistration();
  const oidcProvider = createOidcAuthProvider({
    settings: oidcSettings,
    redirectUri: () => oidcRedirectUri(config.appOrigin),
    logger: app.log,
    allowLoopback: config.nodeEnv === 'test',
    ...(options.oidcFetch ? { fetchImpl: options.oidcFetch } : {}),
  });
  const generalSettings = createGeneralSettings({ db, fallbackAppName: config.appName, logger: app.log });
  const totpService = createTotpService({
    db,
    sessionSecret: config.sessionSecret,
    issuer: () => generalSettings.appName(),
    logger: app.log,
  });
  await registerServiceRoutes(app, { db, config, sessionSecret: config.sessionSecret, integrations });

  const smtpMailer = options.smtpMailer ?? createSmtpMailer(config);
  const webhookService = createWebhookService({
    db,
    enabled: config.userWebhooksEnabled,
    allowedHosts: config.userWebhookAllowedHosts,
    sessionSecret: config.sessionSecret,
    logger: app.log,
    ...(options.webhookLookup ? { lookup: options.webhookLookup } : {}),
    ...(options.webhookTransport ? { transport: options.webhookTransport } : {}),
  });

  const bookRoutingSettings = createBookRoutingSettings({ db, logger: app.log });

  // Capability registries start empty (or are the caller's); descriptors fill them below, once the
  // core services they may use exist. Services hold the registries by reference.
  const onboardingLinkHosts = resolveOnboardingLinkHosts(options.onboardingEnv ?? process.env);
  const capabilities = createCapabilityRegistries({
    onboarding: { linkHosts: onboardingLinkHosts, log: app.log },
    bannerLogger: app.log,
    bookFulfilment: { getRouting: () => bookRoutingSettings.current() },
    provided: {
      quotas: options.quotaRegistry,
      notificationSources: options.notificationSources,
      availabilityCheckers: options.availabilityCheckers,
      libraryTitleSources: options.libraryTitleSources,
      requestSources: options.requestSources,
      userStats: options.userStatProviders,
      personalStats: options.personalStatsSources,
      tasteSources: options.tasteSources,
      candidateSources: options.candidateSources,
      issueProviders: options.issueProviders,
      webhookAdapters: options.webhookAdapters,
      ebookLibrarySources: options.ebookLibrarySources,
      audiobookLibrarySources: options.audiobookLibrarySources,
      watchlistSources: options.watchlistSources,
      watchlistImports: options.watchlistImports,
      onboarding: options.onboardingRegistry,
      personSources: options.personSources,
    },
  });
  const { registries } = capabilities;
  const brandingAssets = createBrandingAssets({
    db,
    dataDir: config.dataDir,
    fallbackLogoUrl: config.appLogoUrl,
    logger: app.log,
  });
  const notificationDefaults = createNotificationDefaults({
    db,
    sources: registries.notificationSources,
    logger: app.log,
  });
  const notificationService = createNotificationService({
    db,
    sources: registries.notificationSources,
    channels: () => {
      const list = registries.notificationChannels.list();
      return config.readOnly ? list.map((channel) => suppressDelivery(channel, app.log)) : list;
    },
    prefs: (userId) => getUserPreferences(db, userId),
    logger: app.log,
  });
  const upstreamCaches = createUpstreamCaches({
    logger: app.log,
    ...(options.upstreamCacheNow ? { now: options.upstreamCacheNow } : {}),
  });
  const libraryIndex = createLibraryIndexService({
    db,
    sources: registries.libraryTitleSources,
    bookMetadata: providers.bookMetadata,
    logger: app.log,
    onRebuild: ({ format }) => {
      if (format === 'ebook' || format === 'audiobook') {
        upstreamCaches.invalidateBooks();
      }
    },
    ...options.libraryIndexTiming,
  });
  const bookReconciler = createBookReconciler({
    db,
    checkers: registries.availabilityCheckers,
    logger: app.log,
    onAvailable: (record) => {
      upstreamCaches.invalidateRecentRequests();
      return registries.availabilityListeners.notify(record);
    },
  });
  const requestStatusWatcher = createRequestStatusWatcher({
    db,
    sources: () => registries.requestSources.list(),
    notify: notificationService.notify,
    resolveUser,
    log: app.log,
  });
  const features = createFeatureService({
    descriptors,
    clients: instances.clients,
    config,
    db,
    logger: app.log,
    extra: extraFeatures,
    onChange: () => {
      upstreamCaches.invalidateRecentRequests();
    },
  });
  // Saved item ids for multi-source kinds are source-qualified (`<sourceId>:<seriesId>` for
  // comics, `<sourceId>:<podcastId>` for podcasts); books use the plain library book id.
  const collect = createCollectService({
    db,
    kinds: options.collectKinds ?? SAVED_ITEM_KINDS,
    log: app.log,
  });
  featureService = features;
  const coreFetches: Readonly<Record<string, typeof fetch | undefined>> = {
    apprise: options.appriseFetch,
    'uptime-kuma': options.bannerFetch,
    plex: options.plexWatchlistFetch,
  };
  const mediaAvailability = createMediaAvailabilityService({
    sources: registries.mediaAvailability,
    logger: app.log,
  });
  const plexUserTokens = createPlexUserTokenStore({
    sessionSecret: config.sessionSecret,
    logger: app.log,
  });
  const core: CoreServices = {
    config,
    db,
    logger: app.log,
    bookReconciler,
    bookCancellation: createBookCancellation({
      db,
      backends: registries.bookFulfilment,
      logger: app.log,
    }),
    libraryIndex,
    bookMetadata: providers.bookMetadata,
    notifications: notificationService,
    requestSources: registries.requestSources,
    bookFulfilment: registries.bookFulfilment,
    mediaBackends: registries.mediaBackends,
    mediaAvailability,
    watchlist: createWatchlistService({
      registry: registries.watchlistSources,
      imports: registries.watchlistImports,
      local: createLocalWatchlistAdapter(db),
      db,
      mediaBackends: registries.mediaBackends,
      mediaAvailability,
      logger: app.log,
      readOnly: config.readOnly,
    }),
    requestStatusWatcher,
    features,
    plexAuth,
    plexUserTokens,
    upstreamCaches,
    fetchFor: (slug) => coreFetches[slug],
  };
  // Core delivery channels come first, ahead of every integration's channels.
  registries.notificationChannels.register(
    createEmailChannel({
      mailer: smtpMailer,
      appOrigin: config.appOrigin,
      appName: () => generalSettings.appName(),
      emailDefaultFor: notificationDefaults.emailDefaultFor,
    }),
  );
  registries.notificationChannels.register(
    createWebhookChannel({ service: webhookService, appOrigin: config.appOrigin }),
  );
  // Announcements are Home Lobby's own and come first, ahead of every integration's banners.
  registries.bannerSources.register(createAnnouncementBannerSource(db));
  capabilities.populate(descriptors, { clients: instances.clients, core });
  const authProviders = registries.authProviders;
  // OIDC is Home Lobby's own sign-in method: it follows the integrations' providers on the login page.
  authProviders.register(oidcProvider);
  for (const adapter of options.authProviders ?? []) authProviders.register(adapter);
  await registerAuthRoutes(app, {
    db,
    config,
    plexAuth,
    plexUserTokens,
    authProviders,
    totp: totpService,
    onSignIn: (user, providerId) => {
      authProviders.get(providerId)?.onSignIn?.(user, { db, logger: app.log });
      void accountLinking.ensureAll(user);
    },
  });
  await registerAuthProviderAdminRoutes(app, {
    db,
    config,
    registry: authProviders,
    oidcSettings,
    oidcClient: oidcProvider.client,
  });
  // Register podcast sources before building library title sources so every registered source
  // (including test/extra sources) is indexed automatically with no core edit.
  podcastSources.register(createAudiobookshelfPodcastSource(providers.audiobookshelf));
  for (const source of options.extraPodcastSources ?? []) podcastSources.register(source);

  // Every comics source is also an indexed library format; registered here so a new source needs no core edit.
  for (const source of registries.comicSources.list()) {
    registries.libraryTitleSources.register(createComicTitleSource(source, app.log));
  }
  // Every podcast source is indexed in the `podcast` format.
  for (const titleSource of createPodcastTitleSources(podcastSources, app.log)) {
    registries.libraryTitleSources.register(titleSource);
  }
  // Likewise every music library source is indexed in the `music` format.
  for (const source of registries.musicLibrarySources.list()) {
    registries.libraryTitleSources.register(createMusicLibraryTitleSource(source, app.log));
  }
  for (const source of options.extraCollectionGapSources ?? []) {
    registries.collectionGaps.register(source);
  }
  for (const source of options.extraMusicTasteSources ?? []) {
    registries.musicTaste.register(source);
  }
  for (const source of options.extraNativeQuotaSources ?? []) {
    registries.nativeQuotas.register(source);
  }
  for (const provider of options.extraAccountDataProviders ?? []) {
    registries.accountData.register(provider);
  }

  const quotaSettings = createQuotaSettings({
    registry: registries.quotas,
    envLimits: resolveQuotaLimits(registries.quotas, options.quotaEnv ?? process.env, app.log),
    db,
    logger: app.log,
  });
  const quotaService = createQuotaService({
    registry: registries.quotas,
    limits: quotaSettings,
    db,
  });
  const userStats = createUserStatsService({
    registry: registries.userStats,
    logger: app.log,
    features,
    ...(options.userStatsTimeoutMs !== undefined ? { timeoutMs: options.userStatsTimeoutMs } : {}),
  });
  const recommendations = createRecommendationsService({
    tasteSources: registries.tasteSources,
    candidateSources: registries.candidateSources,
    logger: app.log,
    features,
  });
  const watcherScheduler = createWatcherScheduler({
    watchers: registries.watchers.list(),
    notify: notificationService.notify,
    logger: app.log,
    prune: () => {
      pruneNotifications(db);
      pruneRequestStatusSnapshots(db);
    },
  });

  const statusEngine = options.statusEngine ?? createStatusEngine({
      db,
      config,
      logger: app.log,
      uptimeSources: () => registries.uptimeSources.sources(),
    });
  // A read-only copy never runs background jobs, whatever the caller asked for.
  const shouldStartWorkers =
    !config.readOnly && (options.startBackgroundWorkers ?? config.nodeEnv !== 'test');
  let pruneTimer: NodeJS.Timeout | null = null;
  let podcastProbeTimer: NodeJS.Timeout | null = null;
  if (shouldStartWorkers) {
    // The `podcasts` feature reads a cached probe: warm it now and refresh it so a library added
    // later appears without a restart. The probe never rejects and logs its own failures.
    void providers.audiobookshelf.refreshPodcastLibraries?.();
    podcastProbeTimer = setInterval(() => {
      void providers.audiobookshelf.refreshPodcastLibraries?.();
    }, PODCAST_PROBE_INTERVAL_MS);
    podcastProbeTimer.unref();
    pruneExpiredSessions(db);
    pruneTimer = setInterval(() => {
      try {
        pruneExpiredSessions(db);
      } catch (err) {
        app.log.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to prune expired sessions',
        );
      }
    }, SESSION_PRUNE_INTERVAL_MS);
    pruneTimer.unref();

    statusEngine.start();
    watcherScheduler.start();
    libraryIndex.start();
  }

  checkSealedSecrets(db, config.sessionSecret, app.log);

  // Fastify runs onClose hooks in reverse registration order, so shutdown is one ordered hook:
  // stop every writer, drain in-flight work, and only then close the database.
  app.addHook('onClose', async () => {
    if (pruneTimer) clearInterval(pruneTimer);
    if (podcastProbeTimer) clearInterval(podcastProbeTimer);
    if (shouldStartWorkers) {
      await watcherScheduler.stop();
      await statusEngine.stop();
    }
    // Notification callbacks (fired by sweeps) may start index refreshes, so drain them before
    // stopping the index, which in turn waits for those refreshes.
    await bookReconciler.idle();
    if (shouldStartWorkers) await libraryIndex.stop();
    if (ownsDb) db.close();
  });

  await registerStatusRoutes(app, { db, statusEngine, sessionSecret: config.sessionSecret });

  const banners = registries.bannerSources;
  for (const source of options.extraBannerSources ?? []) banners.register(source);
  await registerBannerRoutes(app, { db, banners, sessionSecret: config.sessionSecret });

  const onboardingService = createOnboardingService({
    registry: registries.onboarding,
    db,
    providers: {
      ...(providers.musicRequests ? { trackseerr: providers.musicRequests } : {}),
      ...(providers.bookLibrary ? { bookLibrary: providers.bookLibrary } : {}),
    },
    log: app.log,
    features,
    ...(options.onboardingCacheTtlMs !== undefined ? { cacheTtlMs: options.onboardingCacheTtlMs } : {}),
  });

  const activityRegistry = createActivitySourceRegistry();
  activityRegistry.register(createLocalActivitySource({ db }));
  activityRegistry.register(
    createRequestActivitySource({
      requestSources: registries.requestSources,
      features,
      log: app.log,
    }),
  );
  activityRegistry.register(
    createWatchActivitySource({ personalStats: registries.personalStats }),
  );
  for (const source of options.extraActivitySources ?? []) {
    activityRegistry.register(source);
  }
  const activity = createActivityService({ registry: activityRegistry, log: app.log });

  const setupRegistry = createSetupSourceRegistry();
  setupRegistry.register(createOnboardingSetupSource({ onboarding: onboardingService }));
  setupRegistry.register(createLinkedAccountsSetupSource({ db }));
  setupRegistry.register(createLocalSetupSource({ db, features }));
  for (const source of options.extraSetupSources ?? []) {
    setupRegistry.register(source);
  }
  const setup = createSetupService({ registry: setupRegistry, log: app.log });

  await registerActivityRoutes(app, { db, activity, setup, sessionSecret: config.sessionSecret });

  for (const source of options.extraPersonSources ?? []) {
    registries.personSources.register(source);
  }
  const people = createPeopleService({ registry: registries.personSources, log: app.log, features });
  await registerPeopleRoutes(app, { db, people, sessionSecret: config.sessionSecret });

  await registerStatsRoutes(app, {
    db,
    stats: createPersonalStatsProvider(registries.personalStats),
    userStats,
    sessionSecret: config.sessionSecret,
  });
  await registerRecommendationsRoutes(app, {
    db,
    recommendations,
    sessionSecret: config.sessionSecret,
  });
  await registerUpgradesRoutes(app, { db, sessionSecret: config.sessionSecret });
  const lookupLibrary = createViewerLibraryLookup(libraryIndex, registries.libraryTitleSources, features);
  await registerBooksRoutes(app, {
    db,
    sources: registries.ebookLibrarySources,
    libraryIndex,
    lookupLibrary,
    smtpMailer,
    sessionSecret: config.sessionSecret,
    caches: upstreamCaches,
  });
  await registerSavedRoutes(app, {
    db,
    collect,
    sessionSecret: config.sessionSecret,
  });
  await registerWatchlistRoutes(app, {
    db,
    watchlist: core.watchlist,
    sessionSecret: config.sessionSecret,
  });
  const userDirectory =
    options.userDirectory ??
    createUserDirectory(
      [
        createPlexUserDirectoryAdapter(plexAuth),
        ...(jellyfin ? [createJellyfinUserDirectoryAdapter(jellyfin)] : []),
        ...(emby ? [createEmbyUserDirectoryAdapter(emby)] : []),
      ],
      app.log,
    );
  for (const adapter of options.extraUserDirectoryAdapters ?? []) {
    userDirectory.register(adapter);
  }
  await registerFeaturesRoutes(app, {
    db,
    features,
    userDirectory,
    sessionSecret: config.sessionSecret,
  });
  await registerUserDirectoryRoutes(app, {
    db,
    userDirectory,
    sessionSecret: config.sessionSecret,
  });
  await registerTotpRoutes(app, { db, totp: totpService, sessionSecret: config.sessionSecret });
  await registerGeneralSettingsRoutes(app, { db, generalSettings, sessionSecret: config.sessionSecret });
  await registerQuotaSettingsRoutes(app, {
    db,
    quotaSettings,
    features,
    sessionSecret: config.sessionSecret,
  });
  await registerBookRoutingRoutes(app, {
    db,
    routingSettings: bookRoutingSettings,
    backends: registries.bookFulfilment,
    sessionSecret: config.sessionSecret,
  });
  await registerNotificationDefaultsRoutes(app, {
    db,
    defaults: notificationDefaults,
    features,
    emailConfigured: () => smtpMailer.isConfigured,
    sessionSecret: config.sessionSecret,
  });
  await registerConnectionsRoutes(app, {
    db,
    connections: createConnectionService({
      descriptors,
      config,
      ...(options.connectionFetch ? { fetchImpl: options.connectionFetch } : {}),
      logger: app.log,
      bookLibrary: providers.bookLibrary,
    }),
    tester: createConnectionTester({
      descriptors,
      config,
      ...(options.connectionFetch ? { fetchImpl: options.connectionFetch } : {}),
      logger: app.log,
    }),
    sessionSecret: config.sessionSecret,
  });
  await registerGuidesRoutes(app, {
    db,
    smtpMailer,
    smtpFrom: config.smtpFrom,
    sessionSecret: config.sessionSecret,
    authProviders,
  });
  const itemResolvers = createLibraryItemResolverRegistry();
  if (providers.bookLibrary) {
    itemResolvers.register(createCalibreItemResolver(providers.bookLibrary, libraryIndex.recordFor));
  }
  itemResolvers.register(createAudiobookshelfItemResolver(providers.audiobookshelf));
  for (const source of registries.comicSources.list()) {
    itemResolvers.register(createComicItemResolver(source));
  }
  for (const resolver of options.libraryItemResolvers ?? []) itemResolvers.register(resolver);
  await registerLibraryIndexRoutes(app, {
    db,
    libraryIndex,
    itemResolvers,
    sources: registries.libraryTitleSources,
    lookupLibrary,
    features,
    sessionSecret: config.sessionSecret,
  });
  await registerTitleLinksRoutes(app, {
    db,
    titleLinks: createDefaultTitleLinkRegistry(options.extraTitleLinkAdapters ?? []),
    features,
    sessionSecret: config.sessionSecret,
  });
  await registerCollectionGapsRoutes(app, {
    db,
    service: createCollectionGapsService({
      sources: registries.collectionGaps,
      canSee: (user, contentType) =>
        features.isAvailable(contentType === 'audiobook' ? 'audiobooks' : 'books', user),
      requestedIds: (contentType) => listLiveBookRequestExternalIds(db, contentType),
      logger: app.log,
    }),
    sessionSecret: config.sessionSecret,
  });
  await registerMusicTasteRoutes(app, {
    db,
    service: createMusicTasteService({ sources: registries.musicTaste, logger: app.log }),
    libraryGenres: (user) =>
      libraryIndex
        .listGenres()
        .filter(
          (genre) =>
            genre.format === 'music' &&
            canSeeLibraryFormat(registries.libraryTitleSources, features, genre.format, user),
        )
        .map((genre) => genre.name),
    sessionSecret: config.sessionSecret,
  });
  await registerComicsRoutes(app, { db, sources: registries.comicSources, sessionSecret: config.sessionSecret });
  await registerMusicLibraryRoutes(app, {
    db,
    sources: registries.musicLibrarySources,
    sessionSecret: config.sessionSecret,
  });
  await registerPodcastsRoutes(app, { db, sources: podcastSources, sessionSecret: config.sessionSecret });
  await registerAudiobooksRoutes(app, {
    db,
    sources: registries.audiobookLibrarySources,
    lookupLibrary,
    sessionSecret: config.sessionSecret,
  });
  await registerRequestsRoutes(app, {
    db,
    requestSources: registries.requestSources,
    features,
    sessionSecret: config.sessionSecret,
    recentCache: upstreamCaches.recentRequests,
    upstreamCaches,
  });
  await registerIntegrationRoutes(app, descriptors, { clients: instances.clients, core }, {
    guards: createAuthPreHandlers(db, config.sessionSecret),
    quotas: quotaService,
    issueProviders: registries.issueProviders,
    channelPolicy: {
      allowedHosts: config.userWebhookAllowedHosts,
      ...(options.webhookLookup ? { lookup: options.webhookLookup } : {}),
    },
  });
  await registerIssuesRoutes(app, {
    db,
    issueProviders: registries.issueProviders,
    features,
    sessionSecret: config.sessionSecret,
  });
  await registerHooksRoutes(app, {
    adapters: registries.webhookAdapters,
    requestSources: registries.requestSources,
    watcher: requestStatusWatcher,
    ...(options.inboundWebhookEnv ? { env: options.inboundWebhookEnv } : {}),
  });
  await registerThemeRoutes(app, { db, sessionSecret: config.sessionSecret });
  await registerBrandingRoutes(app, { db, brandingAssets, sessionSecret: config.sessionSecret });
  await registerOnboardingRoutes(app, {
    db,
    registry: registries.onboarding,
    onboarding: onboardingService,
    sessionSecret: config.sessionSecret,
  });
  await registerAccountRoutes(app, {
    db,
    quotas: quotaService,
    nativeQuotas: registries.nativeQuotas,
    accountData: registries.accountData,
    features,
    ...(options.accountDataTimeoutMs !== undefined ? { accountDataTimeoutMs: options.accountDataTimeoutMs } : {}),
    notifications: notificationService,
    emailDefaultFor: notificationDefaults.emailDefaultFor,
    webhooks: webhookService,
    accountLinking,
    sessionSecret: config.sessionSecret,
  });

  app.get('/api/health', async (): Promise<HealthResponse> => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'homelobby',
      appName: generalSettings.appName(),
      landingPage: generalSettings.landingPage(),
      appLogoUrl: brandingAssets.logoUrl(),
      loginArtUrl: brandingAssets.loginArtUrl(),
      logoScale: brandingAssets.logoScale(),
      version: APP_VERSION,
      timestamp: new Date().toISOString(),
      readOnly: config.readOnly,
    };
    return HealthResponseSchema.parse(payload);
  });

  if (config.frontendDistDir && existsSync(config.frontendDistDir)) {
    const distDir = path.resolve(config.frontendDistDir);
    await app.register(fastifyStatic, {
      root: distDir,
      prefix: '/',
      etag: true,
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        const rel = path.relative(distDir, filePath).split(path.sep).join('/');
        if (rel === 'index.html') {
          reply.header('Cache-Control', 'no-cache');
        } else if (rel.startsWith('assets/')) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (
          rel === 'sw.js' ||
          rel === 'service-worker.js' ||
          rel.endsWith('/sw.js') ||
          rel.endsWith('/service-worker.js')
        ) {
          reply.header('Cache-Control', 'no-cache');
        } else {
          reply.header('Cache-Control', 'public, max-age=86400');
        }
      },
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  }

  return app;
}
