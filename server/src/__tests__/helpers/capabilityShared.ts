import type { BookCancellation } from '../../services/requests/bookCancel.js';
import type { PlexAuthClient } from '../../services/plexAuth.js';
import { vi } from 'vitest';
import { loadConfig } from '../../config.js';
import { openDatabase } from '../../db/index.js';
import {
  createDefaultIntegrationRegistry,
  type CapabilityShared,
  type CoreServices,
  type IntegrationDescriptor,
} from '../../integrations/index.js';
import type { ProviderOverrides } from '../../providers/registry.js';
import type {
  AudiobookshelfClient,
  BookLibraryProvider,
  BookMetadataProvider,
} from '../../providers/index.js';
import { createAvailabilityCheckerRegistry } from '../../services/availability/registry.js';
import {
  createAudiobookshelfAvailabilityChecker,
  createCalibreWebAvailabilityChecker,
} from '../../services/availability/checkers.js';
import {
  createBookReconciler,
  type BookReconciler,
  type CreateBookReconcilerOptions,
} from '../../services/bookReconcile.js';
import { createBookFulfilmentRegistry } from '../../services/bookFulfilment/registry.js';
import { createMediaBackendRegistry } from '../../services/mediaBackends/registry.js';
import {
  createMediaAvailabilityService,
  createMediaAvailabilitySourceRegistry,
} from '../../services/mediaAvailability/index.js';
import {
  createLocalWatchlistAdapter,
  createWatchlistImportRegistry,
  createWatchlistService,
  createWatchlistSourceRegistry,
} from '../../services/watchlist/index.js';
import { createFeatureService } from '../../services/features/index.js';
import { createPlexUserTokenStore } from '../../services/plexUserTokens/index.js';
import { createRequestSourceRegistry } from '../../services/requests/registry.js';
import type { LibraryIndexService } from '../../services/libraryIndex/service.js';
import type { NotificationService } from '../../services/notifications/types.js';

const BASE_ENV = { NODE_ENV: 'test', COOKIE_SECURE: 'false' } as const;

export interface TestSharedOptions {
  /** Clients injected by slot, exactly like the matching `buildApp` options. */
  readonly overrides?: ProviderOverrides;
  /** Extra descriptors whose clients should be instantiated alongside the built-ins. */
  readonly descriptors?: readonly IntegrationDescriptor[];
  readonly core?: Partial<CoreServices>;
}

/**
 * A real `{ clients, core }` for exercising `createDefault...Registry` and `registerCapability`
 * directly. Clients come from the default descriptors; core services are inert stand-ins unless
 * a test passes its own.
 */
export function createTestShared(options: TestSharedOptions = {}): CapabilityShared {
  const config = loadConfig({ ...BASE_ENV });
  const integrations = createDefaultIntegrationRegistry();
  for (const descriptor of options.descriptors ?? []) integrations.register(descriptor);
  const clients = integrations.instantiate({
    config,
    overrides: options.overrides ?? {},
  }).clients;
  const featureService = createFeatureService({
    descriptors: integrations.list(),
    clients,
    config,
    db: openDatabase(':memory:'),
  });
  const db = openDatabase(':memory:');
  const logger = { warn: vi.fn() };
  const mediaBackends = createMediaBackendRegistry();
  const mediaAvailability = createMediaAvailabilityService({
    sources: createMediaAvailabilitySourceRegistry(),
    logger,
  });
  const core: CoreServices = {
    config,
    db,
    logger,
    bookCancellation: stubOf<BookCancellation>({ stamp: vi.fn(), cancel: vi.fn(), trackFulfilment: vi.fn(), releaseFulfilment: vi.fn(), abortAll: vi.fn() }),
    bookReconciler: stubOf<BookReconciler>({ reconcile: vi.fn(), reconcileAllOpen: vi.fn(), confirmAvailable: vi.fn(), idle: vi.fn() }),
    libraryIndex: stubOf<LibraryIndexService>({ refresh: vi.fn() }),
    bookMetadata: stubOf<BookMetadataProvider>({ search: vi.fn() }),
    notifications: stubOf<NotificationService>({ notify: vi.fn() }),
    requestSources: createRequestSourceRegistry(),
    bookFulfilment: createBookFulfilmentRegistry(),
    mediaBackends,
    mediaAvailability,
    watchlist: createWatchlistService({
      registry: createWatchlistSourceRegistry(),
      imports: createWatchlistImportRegistry(),
      local: createLocalWatchlistAdapter(db),
      db,
      mediaBackends,
      mediaAvailability,
      logger,
      readOnly: config.readOnly,
    }),
    requestStatusWatcher: { id: 'request-status', intervalMs: 180_000, run: async () => undefined },
    features: featureService,
    plexAuth: stubOf<PlexAuthClient>({}),
    plexUserTokens: createPlexUserTokenStore({ sessionSecret: config.sessionSecret, logger }),
    ...options.core,
  };
  return { clients, core };
}

/** A partial service double; tests assert only on the members they set. */
function stubOf<T>(members: Partial<T>): T {
  // A double is intentionally partial: a hook that touches an unset member fails loudly as a TypeError.
  return members as T;
}

/** `createBookReconciler` with the library checkers the app registry would hold for these clients. */
export function createTestBookReconciler(
  options: Omit<CreateBookReconcilerOptions, 'checkers'> & {
    readonly bookLibrary?: BookLibraryProvider;
    readonly audiobookshelf?: AudiobookshelfClient;
  },
): BookReconciler {
  const { bookLibrary, audiobookshelf, ...rest } = options;
  const checkers = createAvailabilityCheckerRegistry();
  if (bookLibrary) checkers.register(createCalibreWebAvailabilityChecker(bookLibrary));
  if (audiobookshelf) checkers.register(createAudiobookshelfAvailabilityChecker(audiobookshelf));
  return createBookReconciler({ ...rest, checkers });
}
