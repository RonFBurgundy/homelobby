import { createAccountDataRegistry } from '../services/accountData/registry.js';
import { createAvailabilityCheckerRegistry, createAvailabilityListenerRegistry } from '../services/availability/registry.js';
import {
  createBookFulfilmentRegistry,
  type CreateBookFulfilmentRegistryOptions,
} from '../services/bookFulfilment/registry.js';
import { createBannerRegistry } from '../services/banners/index.js';
import type { BannerRegistryLogger } from '../services/banners/registry.js';
import { createAuthProviderRegistry } from '../services/auth/registry.js';
import { createAuthorInfoClient } from '../providers/authorInfo.js';
import { sharedHardcoverLimiter } from '../lib/hardcoverLimiter.js';
import { createPersonSourceRegistry } from '../services/people/registry.js';
import { createBookAuthorPersonSource } from '../services/people/sources/bookAuthors.js';
import { createNarratorPersonSource } from '../services/people/sources/narrators.js';
import { createUptimeSourceRegistry } from '../services/status/index.js';
import { createCollectionGapSourceRegistry } from '../services/collectionGaps/registry.js';
import { createMusicTasteSourceRegistry } from '../services/musicTaste/registry.js';
import { createComicSourceRegistry } from '../services/comics/registry.js';
import {
  createAudiobookLibrarySourceRegistry,
  createEbookLibrarySourceRegistry,
} from '../services/bookLibrary/registry.js';
import { createMediaBackendRegistry } from '../services/mediaBackends/registry.js';
import { createMediaAvailabilitySourceRegistry } from '../services/mediaAvailability/registry.js';
import {
  createWatchlistImportRegistry,
  createWatchlistSourceRegistry,
} from '../services/watchlist/registry.js';
import { createMusicLibrarySourceRegistry } from '../services/musicLibrary/registry.js';
import { createIssueProviderRegistry } from '../services/issues/registry.js';
import { createLibraryTitleSourceRegistry } from '../services/libraryIndex/registry.js';
import { createNotificationChannelRegistry } from '../services/notifications/channels.js';
import { createNotificationSourceRegistry } from '../services/notifications/sources.js';
import { createWatcherRegistry } from '../services/notifications/watchers.js';
import { resolveOnboardingLinkHosts } from '../services/onboarding/markdown.js';
import { createOnboardingRegistry, OnboardingLinkHostError } from '../services/onboarding/registry.js';
import type { OnboardingLogger, OnboardingRegistry } from '../services/onboarding/types.js';
import { createNativeQuotaRegistry } from '../services/quotas/native.js';
import { createQuotaRegistry } from '../services/quotas/registry.js';
import {
  createCandidateSourceRegistry,
  createTasteSourceRegistry,
} from '../services/recommendations/registry.js';
import { createRequestSourceRegistry } from '../services/requests/registry.js';
import { createRequestStatsProvider } from '../services/stats/sources/requests.js';
import { createPersonalStatsSourceRegistry } from '../services/stats/personal.js';
import { createUserStatProviderRegistry } from '../services/stats/registry.js';
import { createWebhookAdapterRegistry } from '../services/webhooks/registry.js';
import { registerCapability } from './capabilities.js';
import { createDefaultIntegrationRegistry } from './descriptors.js';
import type { CapabilityRegistries, CapabilityShared, IntegrationDescriptor } from './types.js';

/**
 * Capability registry factories. They live here, not in `services/*`, so no service module imports
 * the descriptors (which import the services' adapters): the dependency runs one way,
 * `integrations/` -> `services/`.
 */

export interface DefaultOnboardingRegistryOptions {
  /** Hosts allowed in copy links and link actions; defaults to ONBOARDING_LINK_HOSTS / built-ins. */
  readonly linkHosts?: readonly string[];
  /** Receives one warning per built-in template skipped for a disallowed link host. */
  readonly log?: OnboardingLogger;
}

function defaultDescriptors(): readonly IntegrationDescriptor[] {
  return createDefaultIntegrationRegistry().list();
}

function createOnboardingRegistryFor(options: DefaultOnboardingRegistryOptions): OnboardingRegistry {
  return createOnboardingRegistry({
    linkHosts: options.linkHosts ?? resolveOnboardingLinkHosts(process.env),
  });
}

/** A template whose link host is outside the allowlist is skipped with a warning instead of failing startup. */
function tolerantOnboarding(
  registry: OnboardingRegistry,
  options: DefaultOnboardingRegistryOptions,
): OnboardingRegistry {
  return {
    ...registry,
    register(template): void {
      try {
        registry.register(template);
      } catch (err) {
        if (!(err instanceof OnboardingLinkHostError)) {
          throw err;
        }
        options.log?.warn(
          { templateId: err.templateId, host: err.host },
          'Skipping onboarding template: link host is not in ONBOARDING_LINK_HOSTS',
        );
      }
    },
  };
}

/** Home Lobby's own entries that belong to no descriptor, registered after every descriptor's. */
function registerCoreWatchers(registry: CapabilityRegistries['watchers'], shared: CapabilityShared): void {
  registry.register(shared.core.requestStatusWatcher);
}

/** The request counter wraps the request source registry, so it belongs to no single integration. */
function registerCoreUserStats(registry: CapabilityRegistries['userStats'], shared: CapabilityShared): void {
  const { core } = shared;
  registry.register(
    createRequestStatsProvider({
      sources: core.requestSources,
      logger: core.logger,
      features: core.features,
      ...(core.now ? { now: core.now } : {}),
    }),
  );
}

/**
 * Author pages combine whichever book libraries exist with Hardcover (optional token) and Open
 * Library (keyless), so they belong to no single integration.
 */
function registerCoreBookAuthors(registries: CapabilityRegistries, shared: CapabilityShared): void {
  const { core } = shared;
  const { ebookLibrarySources, audiobookLibrarySources, personSources } = registries;
  if (!ebookLibrarySources.active() && !audiobookLibrarySources.active()) return;
  personSources.register(
    createBookAuthorPersonSource({
      ebooks: () => ebookLibrarySources.active(),
      audiobooks: () => audiobookLibrarySources.active(),
      bookSearch: (query, sort) => core.bookMetadata.search(query, sort),
      authorInfo: createAuthorInfoClient({
        config: core.config,
        fetchImpl: core.fetchFor?.('book-authors') ?? ((input, init) => fetch(input, init)),
        log: core.logger,
        hardcoverLimiter: sharedHardcoverLimiter,
      }),
      log: core.logger,
      features: core.features,
    }),
  );
}

/**
 * Narrator pages come from whichever audiobook library is configured, so they belong to no single
 * integration descriptor.
 */
function registerCoreAudiobookNarrators(registries: CapabilityRegistries): void {
  const { audiobookLibrarySources, personSources } = registries;
  if (!audiobookLibrarySources.active()) return;
  personSources.register(
    createNarratorPersonSource({
      audiobooks: () => audiobookLibrarySources.active(),
    }),
  );
}

type Fillers = {
  readonly [K in keyof CapabilityRegistries]: (
    registry: CapabilityRegistries[K],
    descriptors: readonly IntegrationDescriptor[],
    shared: CapabilityShared,
    onboarding: DefaultOnboardingRegistryOptions,
  ) => void;
};

/** How each registry is filled: every descriptor's hook, plus Home Lobby's core entries where they exist. */
const fillers: Fillers = {
  requestSources: (r, d, s) => registerCapability(d, 'requestSources', r, s),
  issueProviders: (r, d, s) => registerCapability(d, 'issueProviders', r, s),
  nativeQuotas: (r, d, s) => registerCapability(d, 'nativeQuotas', r, s),
  quotas: (r, d, s) => registerCapability(d, 'quotas', r, s),
  notificationSources: (r, d, s) => registerCapability(d, 'notificationSources', r, s),
  notificationChannels: (r, d, s) => registerCapability(d, 'notificationChannels', r, s),
  watchers: (r, d, s) => {
    registerCapability(d, 'watchers', r, s);
    registerCoreWatchers(r, s);
  },
  availabilityCheckers: (r, d, s) => registerCapability(d, 'availabilityCheckers', r, s),
  libraryTitleSources: (r, d, s) => registerCapability(d, 'libraryTitleSources', r, s),
  onboarding: (r, d, s, o) => registerCapability(d, 'onboarding', tolerantOnboarding(r, o), s),
  webhookAdapters: (r, d, s) => registerCapability(d, 'webhookAdapters', r, s),
  userStats: (r, d, s) => {
    registerCapability(d, 'userStats', r, s);
    registerCoreUserStats(r, s);
  },
  personalStats: (r, d, s) => registerCapability(d, 'personalStats', r, s),
  tasteSources: (r, d, s) => registerCapability(d, 'tasteSources', r, s),
  candidateSources: (r, d, s) => registerCapability(d, 'candidateSources', r, s),
  availabilityListeners: (r, d, s) => registerCapability(d, 'availabilityListeners', r, s),
  accountData: (r, d, s) => registerCapability(d, 'accountData', r, s),
  bookFulfilment: (r, d, s) => registerCapability(d, 'bookFulfilment', r, s),
  comicSources: (r, d, s) => registerCapability(d, 'comicSources', r, s),
  ebookLibrarySources: (r, d, s) => registerCapability(d, 'ebookLibrarySources', r, s),
  audiobookLibrarySources: (r, d, s) => registerCapability(d, 'audiobookLibrarySources', r, s),
  mediaBackends: (r, d, s) => registerCapability(d, 'mediaBackends', r, s),
  musicLibrarySources: (r, d, s) => registerCapability(d, 'musicLibrarySources', r, s),
  mediaAvailability: (r, d, s) => registerCapability(d, 'mediaAvailability', r, s),
  watchlistSources: (r, d, s) => registerCapability(d, 'watchlistSources', r, s),
  watchlistImports: (r, d, s) => registerCapability(d, 'watchlistImports', r, s),
  collectionGaps: (r, d, s) => registerCapability(d, 'collectionGaps', r, s),
  musicTaste: (r, d, s) => registerCapability(d, 'musicTaste', r, s),
  uptimeSources: (r, d, s) => registerCapability(d, 'uptimeSources', r, s),
  bannerSources: (r, d, s) => registerCapability(d, 'bannerSources', r, s),
  authProviders: (r, d, s) => registerCapability(d, 'authProviders', r, s),
  personSources: (r, d, s) => registerCapability(d, 'personSources', r, s),
};

/** Registries a caller supplies instead of the built ones; an undefined entry means "build it". */
export type ProvidedRegistries = {
  readonly [K in keyof CapabilityRegistries]?: CapabilityRegistries[K] | undefined;
};

export interface CapabilityRegistryOptions {
  readonly onboarding?: DefaultOnboardingRegistryOptions;
  readonly bookFulfilment?: CreateBookFulfilmentRegistryOptions;
  /** Registries the caller supplies (tests); they are used as-is and no descriptor registers into them. */
  readonly provided?: ProvidedRegistries;
  /** Logs a banner source that fails; it is skipped for that request. */
  readonly bannerLogger?: BannerRegistryLogger;
}

export interface CapabilityRegistryBuild {
  readonly registries: CapabilityRegistries;
  /**
   * Runs every descriptor's hooks into the registries it built (not into `provided` ones). Call
   * once the core services exist; the registries are filled in place, so services holding them see
   * the adapters.
   */
  populate(descriptors: readonly IntegrationDescriptor[], shared: CapabilityShared): void;
}

/** Empty registries (or the caller's) plus the one `populate` step that fills them from descriptors. */
export function createCapabilityRegistries(options: CapabilityRegistryOptions = {}): CapabilityRegistryBuild {
  const provided = options.provided ?? {};
  const onboardingOptions = options.onboarding ?? {};
  const registries: CapabilityRegistries = {
    requestSources: provided.requestSources ?? createRequestSourceRegistry(),
    issueProviders: provided.issueProviders ?? createIssueProviderRegistry(),
    nativeQuotas: provided.nativeQuotas ?? createNativeQuotaRegistry(),
    quotas: provided.quotas ?? createQuotaRegistry(),
    notificationSources: provided.notificationSources ?? createNotificationSourceRegistry(),
    notificationChannels: provided.notificationChannels ?? createNotificationChannelRegistry(),
    watchers: provided.watchers ?? createWatcherRegistry(),
    availabilityCheckers: provided.availabilityCheckers ?? createAvailabilityCheckerRegistry(),
    libraryTitleSources: provided.libraryTitleSources ?? createLibraryTitleSourceRegistry(),
    onboarding: provided.onboarding ?? createOnboardingRegistryFor(onboardingOptions),
    webhookAdapters: provided.webhookAdapters ?? createWebhookAdapterRegistry(),
    userStats: provided.userStats ?? createUserStatProviderRegistry(),
    personalStats: provided.personalStats ?? createPersonalStatsSourceRegistry(),
    tasteSources: provided.tasteSources ?? createTasteSourceRegistry(),
    candidateSources: provided.candidateSources ?? createCandidateSourceRegistry(),
    availabilityListeners: provided.availabilityListeners ?? createAvailabilityListenerRegistry(),
    accountData: provided.accountData ?? createAccountDataRegistry(),
    bookFulfilment:
      provided.bookFulfilment ?? createBookFulfilmentRegistry([], options.bookFulfilment),
    comicSources: provided.comicSources ?? createComicSourceRegistry(),
    ebookLibrarySources: provided.ebookLibrarySources ?? createEbookLibrarySourceRegistry(),
    audiobookLibrarySources: provided.audiobookLibrarySources ?? createAudiobookLibrarySourceRegistry(),
    mediaBackends: provided.mediaBackends ?? createMediaBackendRegistry(),
    musicLibrarySources: provided.musicLibrarySources ?? createMusicLibrarySourceRegistry(),
    mediaAvailability: provided.mediaAvailability ?? createMediaAvailabilitySourceRegistry(),
    watchlistSources: provided.watchlistSources ?? createWatchlistSourceRegistry(),
    watchlistImports: provided.watchlistImports ?? createWatchlistImportRegistry(),
    collectionGaps: provided.collectionGaps ?? createCollectionGapSourceRegistry(),
    musicTaste: provided.musicTaste ?? createMusicTasteSourceRegistry(),
    uptimeSources: provided.uptimeSources ?? createUptimeSourceRegistry(),
    bannerSources: provided.bannerSources ?? createBannerRegistry(options.bannerLogger),
    authProviders: provided.authProviders ?? createAuthProviderRegistry(),
    personSources: provided.personSources ?? createPersonSourceRegistry(),
  };
  return {
    registries,
    populate(descriptors, shared) {
      const o = onboardingOptions;
      if (!provided.requestSources) fillers.requestSources(registries.requestSources, descriptors, shared, o);
      if (!provided.issueProviders) fillers.issueProviders(registries.issueProviders, descriptors, shared, o);
      if (!provided.nativeQuotas) fillers.nativeQuotas(registries.nativeQuotas, descriptors, shared, o);
      if (!provided.quotas) fillers.quotas(registries.quotas, descriptors, shared, o);
      if (!provided.notificationSources) {
        fillers.notificationSources(registries.notificationSources, descriptors, shared, o);
      }
      if (!provided.notificationChannels) {
        fillers.notificationChannels(registries.notificationChannels, descriptors, shared, o);
      }
      if (!provided.watchers) fillers.watchers(registries.watchers, descriptors, shared, o);
      if (!provided.availabilityCheckers) {
        fillers.availabilityCheckers(registries.availabilityCheckers, descriptors, shared, o);
      }
      if (!provided.libraryTitleSources) {
        fillers.libraryTitleSources(registries.libraryTitleSources, descriptors, shared, o);
      }
      if (!provided.onboarding) fillers.onboarding(registries.onboarding, descriptors, shared, o);
      if (!provided.webhookAdapters) fillers.webhookAdapters(registries.webhookAdapters, descriptors, shared, o);
      if (!provided.userStats) fillers.userStats(registries.userStats, descriptors, shared, o);
      if (!provided.personalStats) fillers.personalStats(registries.personalStats, descriptors, shared, o);
      if (!provided.tasteSources) fillers.tasteSources(registries.tasteSources, descriptors, shared, o);
      if (!provided.candidateSources) {
        fillers.candidateSources(registries.candidateSources, descriptors, shared, o);
      }
      if (!provided.availabilityListeners) {
        fillers.availabilityListeners(registries.availabilityListeners, descriptors, shared, o);
      }
      if (!provided.accountData) fillers.accountData(registries.accountData, descriptors, shared, o);
      if (!provided.bookFulfilment) {
        fillers.bookFulfilment(registries.bookFulfilment, descriptors, shared, o);
      }
      if (!provided.comicSources) fillers.comicSources(registries.comicSources, descriptors, shared, o);
      if (!provided.ebookLibrarySources) {
        fillers.ebookLibrarySources(registries.ebookLibrarySources, descriptors, shared, o);
      }
      if (!provided.audiobookLibrarySources) {
        fillers.audiobookLibrarySources(registries.audiobookLibrarySources, descriptors, shared, o);
      }
      if (!provided.mediaBackends) {
        fillers.mediaBackends(registries.mediaBackends, descriptors, shared, o);
      }
      if (!provided.musicLibrarySources) {
        fillers.musicLibrarySources(registries.musicLibrarySources, descriptors, shared, o);
      }
      if (!provided.mediaAvailability) {
        fillers.mediaAvailability(registries.mediaAvailability, descriptors, shared, o);
      }
      if (!provided.watchlistSources) {
        fillers.watchlistSources(registries.watchlistSources, descriptors, shared, o);
      }
      if (!provided.watchlistImports) {
        fillers.watchlistImports(registries.watchlistImports, descriptors, shared, o);
      }
      if (!provided.collectionGaps) {
        fillers.collectionGaps(registries.collectionGaps, descriptors, shared, o);
      }
      if (!provided.musicTaste) fillers.musicTaste(registries.musicTaste, descriptors, shared, o);
      if (!provided.uptimeSources) {
        fillers.uptimeSources(registries.uptimeSources, descriptors, shared, o);
      }
      if (!provided.bannerSources) {
        fillers.bannerSources(registries.bannerSources, descriptors, shared, o);
      }
      if (!provided.authProviders) {
        fillers.authProviders(registries.authProviders, descriptors, shared, o);
      }
      if (!provided.personSources) {
        fillers.personSources(registries.personSources, descriptors, shared, o);
        registerCoreBookAuthors(registries, shared);
        registerCoreAudiobookNarrators(registries);
      }
    },
  };
}

/** Empty registry plus whatever each integration descriptor registers for it. */
export function createDefaultRequestSourceRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['requestSources'] {
  const registry = createRequestSourceRegistry();
  fillers.requestSources(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultBookFulfilmentRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['bookFulfilment'] {
  const registry = createBookFulfilmentRegistry();
  fillers.bookFulfilment(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultMediaBackendRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['mediaBackends'] {
  const registry = createMediaBackendRegistry();
  fillers.mediaBackends(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultIssueProviderRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['issueProviders'] {
  const registry = createIssueProviderRegistry();
  fillers.issueProviders(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultNativeQuotaRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['nativeQuotas'] {
  const registry = createNativeQuotaRegistry();
  fillers.nativeQuotas(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultQuotaRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['quotas'] {
  const registry = createQuotaRegistry();
  fillers.quotas(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultNotificationSourceRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['notificationSources'] {
  const registry = createNotificationSourceRegistry();
  fillers.notificationSources(registry, descriptors, shared, {});
  return registry;
}

/** Descriptor watchers, then the core request-status watcher. */
export function createDefaultWatcherRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['watchers'] {
  const registry = createWatcherRegistry();
  fillers.watchers(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultAvailabilityCheckerRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['availabilityCheckers'] {
  const registry = createAvailabilityCheckerRegistry();
  fillers.availabilityCheckers(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultLibraryTitleSourceRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['libraryTitleSources'] {
  const registry = createLibraryTitleSourceRegistry();
  fillers.libraryTitleSources(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultComicSourceRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['comicSources'] {
  const registry = createComicSourceRegistry();
  fillers.comicSources(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultMusicLibrarySourceRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['musicLibrarySources'] {
  const registry = createMusicLibrarySourceRegistry();
  fillers.musicLibrarySources(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultMediaAvailabilityRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['mediaAvailability'] {
  const registry = createMediaAvailabilitySourceRegistry();
  fillers.mediaAvailability(registry, descriptors, shared, {});
  return registry;
}

/** Templates whose link host is outside the allowlist are skipped with a warning. */
export function createDefaultOnboardingRegistry(
  shared: CapabilityShared,
  options: DefaultOnboardingRegistryOptions = {},
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['onboarding'] {
  const registry = createOnboardingRegistryFor(options);
  fillers.onboarding(registry, descriptors, shared, options);
  return registry;
}

export function createDefaultWebhookAdapterRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['webhookAdapters'] {
  const registry = createWebhookAdapterRegistry();
  fillers.webhookAdapters(registry, descriptors, shared, {});
  return registry;
}

/** Descriptor stat providers, then the core request counter. */
export function createDefaultUserStatProviderRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['userStats'] {
  const registry = createUserStatProviderRegistry();
  fillers.userStats(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultTasteSourceRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['tasteSources'] {
  const registry = createTasteSourceRegistry();
  fillers.tasteSources(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultCandidateSourceRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['candidateSources'] {
  const registry = createCandidateSourceRegistry();
  fillers.candidateSources(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultAvailabilityListenerRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['availabilityListeners'] {
  const registry = createAvailabilityListenerRegistry();
  fillers.availabilityListeners(registry, descriptors, shared, {});
  return registry;
}

export function createDefaultAccountDataRegistry(
  shared: CapabilityShared,
  descriptors: readonly IntegrationDescriptor[] = defaultDescriptors(),
): CapabilityRegistries['accountData'] {
  const registry = createAccountDataRegistry();
  fillers.accountData(registry, descriptors, shared, {});
  return registry;
}
