import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { BookMetadataProvider } from '../providers/types.js';
import type {
  ConnectionDetail,
  ConnectionEnvKind,
  ServiceCategory,
  ServiceIcon,
  ServiceVisibility,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import type { IntegrationEnv } from './env.js';
import type {
  AccountLinker,
  ProviderCapability,
  ProviderSummary,
} from '../providers/types.js';
import type { LookupAllFn } from '../security/publicUrl.js';
import type { AuthPreHandlers } from '../security/sessions.js';
import type { ProviderOverrides, ProviderRegistryLogger } from '../providers/registry.js';
import type {
  AvailabilityCheckerRegistry,
  AvailabilityListenerRegistry,
} from '../services/availability/types.js';
import type { ComicSourceRegistry } from '../services/comics/types.js';
import type {
  AudiobookLibrarySourceRegistry,
  EbookLibrarySourceRegistry,
} from '../services/bookLibrary/types.js';
import type { MusicLibrarySourceRegistry } from '../services/musicLibrary/types.js';
import type { MediaAvailabilityService } from '../services/mediaAvailability/service.js';
import type { MediaAvailabilitySourceRegistry } from '../services/mediaAvailability/types.js';
import type {
  WatchlistImportRegistry,
  WatchlistService,
  WatchlistSourceRegistry,
} from '../services/watchlist/types.js';
import type { IssueProviderRegistry } from '../services/issues/types.js';
import type { LibraryIndexService } from '../services/libraryIndex/service.js';
import type { LibraryTitleSourceRegistry } from '../services/libraryIndex/types.js';
import type { FeatureService } from '../services/features/index.js';
import type { BookReconciler } from '../services/bookReconcile.js';
import type { BookFulfilmentRegistry } from '../services/bookFulfilment/types.js';
import type { BookCancellation } from '../services/requests/bookCancel.js';
import type { BannerRegistry } from '../services/banners/types.js';
import type { AuthProviderRegistry } from '../services/auth/types.js';
import type { PersonSourceRegistry } from '../services/people/types.js';
import type { PlexAuthClient } from '../services/plexAuth.js';
import type { PlexUserTokenStore } from '../services/plexUserTokens/index.js';
import type { UptimeSourceRegistry } from '../services/status/types.js';
import type { CollectionGapSourceRegistry } from '../services/collectionGaps/types.js';
import type { MusicTasteSourceRegistry } from '../services/musicTaste/types.js';
import type { MediaBackendRegistry } from '../services/mediaBackends/types.js';
import type {
  AvailabilityWatcher,
  NotificationChannelRegistry,
  NotificationService,
  NotificationSourceRegistry,
  WatcherRegistry,
} from '../services/notifications/types.js';
import type { AccountDataRegistry } from '../services/accountData/types.js';
import type { OnboardingRegistry } from '../services/onboarding/types.js';
import type { NativeQuotaRegistry } from '../services/quotas/native.js';
import type { QuotaService } from '../services/quotas/index.js';
import type { QuotaRegistry } from '../services/quotas/types.js';
import type { RequestSourceRegistry } from '../services/requests/types.js';
import type { PersonalStatsSourceRegistry, UserStatProviderRegistry } from '../services/stats/types.js';
import type {
  CandidateSourceRegistry,
  TasteSourceRegistry,
} from '../services/recommendations/types.js';
import type { WebhookAdapterRegistry } from '../services/webhooks/types.js';
import type { UpstreamCaches } from '../lib/upstreamCaches.js';

/** Launchpad service seed data, derived from a descriptor and its blueprint. */
export interface ServiceBlueprint {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly categories: readonly ServiceCategory[];
  readonly icon: ServiceIcon;
  readonly healthProbePath: string;
  readonly visibility: ServiceVisibility;
  readonly sortOrder: number;
  readonly actionLabel: string;
  readonly getUrl: (config: AppConfig, env: IntegrationEnv) => string;
  /**
   * Turns the parsed JSON of the health probe into extra facts for the admin Connections card.
   * Must whitelist what it returns and return `[]` for a body it does not recognise (an older
   * version of the service), which hides the line.
   */
  readonly describeHealth?: (body: unknown) => readonly ConnectionDetail[];
  /** This integration's declared environment, for `getUrl`. Bound where the config is known. */
  readonly env: IntegrationEnv;
}

/** The descriptor-specific part of a blueprint (identity fields live on the descriptor). */
export type IntegrationBlueprint = Omit<
  ServiceBlueprint,
  'slug' | 'name' | 'description' | 'categories' | 'icon' | 'env'
>;

export interface IntegrationContext {
  readonly config: AppConfig;
  /** Only the variables this descriptor declared in `envKeys` / `optionalEnvKeys`. */
  readonly env: IntegrationEnv;
  readonly logger?: ProviderRegistryLogger;
  /** Test/embedding overrides for the typed provider slots; a descriptor reads only its own. */
  readonly overrides: ProviderOverrides;
}

/** Runtime half of an integration. Everything is optional: a launchpad-only integration has none. */
export interface IntegrationInstance<P = unknown> {
  readonly provider?: P;
  readonly linker?: AccountLinker;
  /** Provider health/summary rows (config-derived booleans only, never secrets). */
  summaries?(): ProviderSummary[];
}

/** The capability registries an integration can contribute adapters to. */
export interface CapabilityRegistries {
  readonly requestSources: RequestSourceRegistry;
  readonly issueProviders: IssueProviderRegistry;
  readonly nativeQuotas: NativeQuotaRegistry;
  readonly quotas: QuotaRegistry;
  readonly notificationSources: NotificationSourceRegistry;
  /** Outbound notification delivery channels beyond the in-app inbox (core channels first, then integrations). */
  readonly notificationChannels: NotificationChannelRegistry;
  readonly watchers: WatcherRegistry;
  readonly availabilityCheckers: AvailabilityCheckerRegistry;
  readonly libraryTitleSources: LibraryTitleSourceRegistry;
  readonly onboarding: OnboardingRegistry;
  readonly webhookAdapters: WebhookAdapterRegistry;
  readonly userStats: UserStatProviderRegistry;
  /** Who answers a user's own stats page and watch history (Tautulli for Plex, Jellystat for Jellyfin). */
  readonly personalStats: PersonalStatsSourceRegistry;
  readonly tasteSources: TasteSourceRegistry;
  readonly candidateSources: CandidateSourceRegistry;
  readonly availabilityListeners: AvailabilityListenerRegistry;
  readonly accountData: AccountDataRegistry;
  readonly bookFulfilment: BookFulfilmentRegistry;
  readonly comicSources: ComicSourceRegistry;
  /** Ebook libraries (Calibre-Web, ...); the first available one serves /api/books. */
  readonly ebookLibrarySources: EbookLibrarySourceRegistry;
  /** Audiobook libraries (Audiobookshelf, ...); the first available one serves /api/audiobooks. */
  readonly audiobookLibrarySources: AudiobookLibrarySourceRegistry;
  /** Movie and TV request backends (Seerr, Ombi, ...); one is active at a time. */
  readonly mediaBackends: MediaBackendRegistry;
  readonly musicLibrarySources: MusicLibrarySourceRegistry;
  /** Libraries that can say which movies and shows they hold, whatever the request backend reports. */
  readonly mediaAvailability: MediaAvailabilitySourceRegistry;
  /** Accounts whose watchlist HomeLobby mirrors (Plex, ...); the local HomeLobby list is the fallback. */
  readonly watchlistSources: WatchlistSourceRegistry;
  /** Sources that can hand over a user's old watchlist once into the local list (Seerr, ...). */
  readonly watchlistImports: WatchlistImportRegistry;
  /** Services that can say which volumes of the library's series are missing. */
  readonly collectionGaps: CollectionGapSourceRegistry;
  readonly musicTaste: MusicTasteSourceRegistry;
  /** Services that report 24h uptime and incidents for the status page (Uptime Kuma, ...). */
  readonly uptimeSources: UptimeSourceRegistry;
  /** Everything that can raise a banner at the top of Discover (announcements, Uptime Kuma, ...). */
  readonly bannerSources: BannerRegistry;
  /** Sign-in methods on the login page, in registration order (Plex, Jellyfin, Emby, OIDC, ...). */
  readonly authProviders: AuthProviderRegistry;
  /** Sources contributing person search results and person detail pages (Seerr, ...). */
  readonly personSources: PersonSourceRegistry;
}

/** Minimal logger the capability hooks may use; every service logger in the app satisfies it. */
export interface CoreLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Lookup of every instantiated integration client by descriptor slug. The descriptor carries the
 * client type, so `get(descriptor)` is typed without a per-integration field anywhere in core.
 */
export interface ClientRegistry {
  get<P>(descriptor: IntegrationDescriptor<P>): P | undefined;
  /** Slugs that have a client (a launchpad-only integration has none). */
  slugs(): readonly string[];
}

/**
 * Home Lobby-owned services every register hook may use. These belong to no integration; they
 * exist once per app and are fully built before any hook runs.
 */
export interface CoreServices {
  readonly config: AppConfig;
  readonly db: Database.Database;
  readonly logger: CoreLogger;
  readonly bookReconciler: BookReconciler;
  /** Stamps and performs book request cancellation; shared by the books routes and request source. */
  readonly bookCancellation: BookCancellation;
  readonly libraryIndex: LibraryIndexService;
  /** Book metadata search (Shelfmark, else Open Library). */
  readonly bookMetadata: BookMetadataProvider;
  readonly notifications: NotificationService;
  readonly requestSources: RequestSourceRegistry;
  readonly bookFulfilment: BookFulfilmentRegistry;
  readonly mediaBackends: MediaBackendRegistry;
  /** Raises `unknown` movie/TV status to `available` from the registered libraries. */
  readonly mediaAvailability: MediaAvailabilityService;
  readonly watchlist: WatchlistService;
  readonly requestStatusWatcher: AvailabilityWatcher;
  readonly features: FeatureService;
  /** plex.tv sign-in client; the Plex descriptor builds its sign-in adapter from it. */
  readonly plexAuth: PlexAuthClient;
  /** Each Plex user's own plex.tv token, sealed; only for features acting on the user's own Plex account. */
  readonly plexUserTokens: PlexUserTokenStore;
  /** Shared SWR caches for slow upstream list endpoints and their invalidation hooks. */
  readonly upstreamCaches?: UpstreamCaches;
  /** Clock override for tests. */
  readonly now?: () => Date;
  /** Per-integration outbound fetch override keyed by descriptor slug (tests). */
  readonly fetchFor?: (slug: string) => typeof fetch | undefined;
}

/** What `registerCapability` hands to every register hook, whatever the registry. */
export interface CapabilityShared {
  readonly clients: ClientRegistry;
  readonly core: CoreServices;
}

/** The one dependency shape every register hook receives. */
export interface CapabilityDeps<P = unknown> extends CapabilityShared {
  /** This descriptor's own client, as built by its `create`; undefined for client-less integrations. */
  readonly client: P | undefined;
  /** Only the variables this descriptor declared in `envKeys` / `optionalEnvKeys`. */
  readonly env: IntegrationEnv;
}

/** Shared auth, admin and CSRF preHandlers every route must use (same ones the core routes use). */
export type RouteGuards = AuthPreHandlers;

/** SSRF policy for the URL a per-user notification channel may carry (same list as personal webhooks). */
export interface ChannelUrlPolicy {
  readonly allowedHosts: readonly string[];
  /** Test seam: DNS lookup used to vet channel URL hosts. */
  readonly lookup?: LookupAllFn;
}

/** What `registerRoutes` receives: the capability deps plus the guards and services routes need. */
export interface RouteDeps<P = unknown> extends CapabilityDeps<P> {
  readonly guards: RouteGuards;
  readonly quotas: QuotaService;
  readonly issueProviders: IssueProviderRegistry;
  readonly channelPolicy: ChannelUrlPolicy;
}

/** Same bivariance reason as `RegisterHook`. */
type RouteHook<P> = {
  bivarianceHack(app: FastifyInstance, deps: RouteDeps<P>): void | Promise<void>;
}['bivarianceHack'];

/**
 * A hook is declared bivariantly in `P` so `IntegrationDescriptor<Seerr>` stays assignable to the
 * `IntegrationDescriptor` the registry stores; the engine only ever passes a descriptor its own client.
 */
type RegisterHook<R, P> = {
  bivarianceHack(registry: R, deps: CapabilityDeps<P>): void;
}['bivarianceHack'];

/** Same bivariance reason as `RegisterHook`. */
type FeatureConfiguredCheck<P> = {
  bivarianceHack(deps: {
    readonly client: P | undefined;
    readonly config: AppConfig;
    readonly env: IntegrationEnv;
  }): boolean;
}['bivarianceHack'];

/** A feature id an integration provides once it is configured. */
export interface FeatureContribution<P = unknown> {
  readonly id: string;
  /** Admin-facing name; the first contribution given for an id wins, the id is the fallback. */
  readonly label?: string;
  readonly description?: string;
  /**
   * Route path prefixes (whole segments) this feature owns. The feature guard refuses them with
   * 403 `feature_disabled` while an admin has the feature switched off. `/api/admin/*` is never guarded.
   */
  readonly routePrefixes?: readonly string[];
  isConfigured: FeatureConfiguredCheck<P>;
}

export type ConnectionTestVerdict = 'ok' | 'auth_failed' | 'unreachable' | 'unexpected_response';

export interface ConnectionTestInput {
  /** Validated typed address without a trailing slash. */
  readonly baseUrl: string;
  /** Typed values for the descriptor's declared variables only, keyed by variable name. */
  readonly values: Readonly<Record<string, string>>;
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs: number;
}

/** One optional hook per registry; a descriptor implements only the capabilities it has. */
export type CapabilityRegistrations<P = unknown> = {
  readonly [K in keyof CapabilityRegistries]?: RegisterHook<CapabilityRegistries[K], P>;
};

/**
 * Single registration point for an integration. Public data only: secrets stay in
 * `AppConfig`; `envKeys` and `optionalEnvKeys` list variable NAMES for docs, validation hints and
 * the admin connection status.
 */
export interface IntegrationDescriptor<P = unknown> {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly categories: readonly ServiceCategory[];
  readonly icon: ServiceIcon;
  /** Omit for integrations that have no launchpad service card. */
  readonly blueprint?: IntegrationBlueprint;
  /** Variables the integration cannot work without: all must be set for it to count as configured. */
  readonly envKeys: readonly string[];
  /** Variables that refine behaviour but never make the integration incomplete when unset. */
  readonly optionalEnvKeys?: readonly string[];
  /**
   * Kind of a declared variable where the name alone would be misread (see `envKindOf`): `url`
   * fields are validated, `secret` fields are masked in the setup form.
   */
  readonly envKinds?: Readonly<Record<string, ConnectionEnvKind>>;
  /**
   * Optional one-shot check of values an admin typed (never the stored configuration): make an
   * authenticated, read-only request the integration's own client already makes, and return a
   * coarse verdict. Omit it and the admin test falls back to reachability. It must not log, return
   * or throw anything containing the URL, a value, or upstream text.
   */
  readonly testConnection?: (input: ConnectionTestInput) => Promise<ConnectionTestVerdict>;
  readonly capabilities: readonly ProviderCapability[];
  /** Position of this integration's summaries in `listSummaries()`; unset sorts last. */
  readonly summaryOrder?: number;
  /** Adds this integration's adapters to the shared capability registries. */
  readonly register?: CapabilityRegistrations<P>;
  /**
   * Adds this integration's own HTTP routes (guarded with `deps.guards`) after the core routes.
   * Runs once per descriptor, in launchpad order, once every registry is filled.
   */
  readonly registerRoutes?: RouteHook<P>;
  /** Features this integration provides when configured (see `GET /api/features`). */
  readonly features?: readonly FeatureContribution<P>[];
  /**
   * Per-registry position override (default: index in the integration registry). Only needed to
   * keep a registry's historical order where it differs from launchpad order.
   */
  readonly registrationOrder?: Partial<Record<keyof CapabilityRegistries, number>>;
  create(ctx: IntegrationContext): IntegrationInstance<P>;
}
