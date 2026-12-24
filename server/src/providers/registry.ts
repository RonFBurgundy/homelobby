import type { AppConfig } from '../config.js';
import {
  audiobookshelfDescriptor,
  calibreWebDescriptor,
  createDefaultIntegrationRegistry,
  seerrDescriptor,
  shelfmarkDescriptor,
  tautulliDescriptor,
  trackseerrDescriptor,
} from '../integrations/descriptors.js';
import type { IntegrationRegistry, IntegrationInstances } from '../integrations/registry.js';
import type { AudiobookshelfClient } from './audiobookshelf.js';
import type { EmbyClient } from './emby.js';
import type { JellyfinClient } from './jellyfin.js';
import type { BookDiscoverProvider } from './bookDiscover.js';
import type {
  AccountLinker,
  BookLibraryProvider,
  BookMetadataProvider,
  MediaRequestProvider,
  MusicRequestProvider,
  ProviderSummary,
  StatsProvider,
} from './types.js';

export interface ProviderRegistry {
  readonly bookLibrary: BookLibraryProvider;
  readonly audiobookshelf: AudiobookshelfClient;
  readonly mediaRequests: MediaRequestProvider;
  readonly musicRequests: MusicRequestProvider;
  readonly bookMetadata: BookMetadataProvider;
  readonly bookDiscover: BookDiscoverProvider;
  readonly stats: StatsProvider;
  readonly accountLinkers: readonly AccountLinker[];
  listSummaries(): ProviderSummary[];
}

export interface ProviderOverrides {
  readonly bookLibrary?: BookLibraryProvider;
  readonly audiobookshelf?: AudiobookshelfClient;
  readonly jellyfin?: JellyfinClient;
  readonly emby?: EmbyClient;
  readonly mediaRequests?: MediaRequestProvider;
  readonly musicRequests?: MusicRequestProvider;
  readonly bookMetadata?: BookMetadataProvider;
  readonly bookDiscover?: BookDiscoverProvider;
  readonly stats?: StatsProvider;
}

export interface ProviderRegistryLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
  info?(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Typed facade over integration descriptor instances. Providers, linkers and summaries all
 * come from the descriptors; `integrations` defaults to the built-in set.
 */
export function createProviderRegistry(
  config: AppConfig,
  overrides: ProviderOverrides = {},
  logger?: ProviderRegistryLogger,
  integrations: IntegrationRegistry = createDefaultIntegrationRegistry(),
): ProviderRegistry {
  return createProviderRegistryFromInstances(integrations.instantiate({ config, logger, overrides }));
}

/** Typed facade over already-instantiated integrations (the app instantiates them once). */
export function createProviderRegistryFromInstances(instances: IntegrationInstances): ProviderRegistry {
  const bookLibrary = instances.provider(calibreWebDescriptor);
  const audiobookshelf = instances.provider(audiobookshelfDescriptor);
  const mediaRequests = instances.provider(seerrDescriptor);
  const musicRequests = instances.provider(trackseerrDescriptor);
  const bookTools = instances.provider(shelfmarkDescriptor);
  const stats = instances.provider(tautulliDescriptor);
  if (!bookLibrary || !audiobookshelf || !mediaRequests || !musicRequests || !bookTools || !stats) {
    throw new Error('Integration registry is missing a core integration descriptor');
  }

  return {
    bookLibrary,
    audiobookshelf,
    mediaRequests,
    musicRequests,
    bookMetadata: bookTools.bookMetadata,
    bookDiscover: bookTools.bookDiscover,
    stats,
    accountLinkers: instances.linkers(),
    listSummaries: () => instances.summaries(),
  };
}
