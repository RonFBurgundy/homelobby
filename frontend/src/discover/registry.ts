import type { RecentRequestsQuery } from '@homelobby/shared';
import { isFeatureMet } from '../features/availability';
import { registerDiscoverFilterId } from '../navigation';
import { DEFAULT_DISCOVER_PROVIDERS } from './defaultProviders';
import { DISCOVER_FILTER_ALL, type DiscoverFilter } from './filters';
import type { DiscoverFilterDescriptor, DiscoverRowProvider } from './registryTypes';

export * from './registryTypes';

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export interface DiscoverRegistry {
  /** Throws on a bad or duplicate provider/filter id. Returns an unregister function. */
  register(provider: DiscoverRowProvider): () => void;
  /** Providers by ascending `order` (ties keep registration order). Stable until a change. */
  providers(): ReadonlyArray<DiscoverRowProvider>;
  /** Filter descriptors by ascending `order`. Stable until a change. */
  filters(): ReadonlyArray<DiscoverFilterDescriptor>;
  getFilter(id: DiscoverFilter): DiscoverFilterDescriptor | undefined;
  recentScopeFor(id: DiscoverFilter): RecentRequestsQuery | null;
}

export function createDiscoverRegistry(): DiscoverRegistry {
  const entries: Array<{ provider: DiscoverRowProvider; seq: number }> = [];
  let seq = 0;
  let providerCache: ReadonlyArray<DiscoverRowProvider> | null = null;
  let filterCache: ReadonlyArray<DiscoverFilterDescriptor> | null = null;

  const providers = (): ReadonlyArray<DiscoverRowProvider> => {
    providerCache ??= [...entries]
      .sort((a, b) => a.provider.order - b.provider.order || a.seq - b.seq)
      .map((entry) => entry.provider);
    return providerCache;
  };
  const filters = (): ReadonlyArray<DiscoverFilterDescriptor> => {
    filterCache ??= providers()
      .flatMap((provider, index) =>
        (provider.filters ?? []).map((filter) => ({ filter, index })),
      )
      .sort((a, b) => a.filter.order - b.filter.order || a.index - b.index)
      .map((item) => item.filter);
    return filterCache;
  };

  return {
    register(provider) {
      if (!ID_PATTERN.test(provider.id)) {
        throw new Error(`Invalid discover provider id: ${provider.id}`);
      }
      if (entries.some((entry) => entry.provider.id === provider.id)) {
        throw new Error(`Duplicate discover provider id: ${provider.id}`);
      }
      const ownIds = new Set<string>();
      for (const filter of provider.filters ?? []) {
        if (!ID_PATTERN.test(filter.id) || filter.id === DISCOVER_FILTER_ALL) {
          throw new Error(`Invalid discover filter id: ${filter.id}`);
        }
        if (ownIds.has(filter.id) || filters().some((existing) => existing.id === filter.id)) {
          throw new Error(`Duplicate discover filter id: ${filter.id}`);
        }
        ownIds.add(filter.id);
      }
      const entry = { provider, seq: seq++ };
      entries.push(entry);
      providerCache = null;
      filterCache = null;
      const releaseRoutes = [...ownIds].map((id) => registerDiscoverFilterId(id));
      return () => {
        const index = entries.indexOf(entry);
        if (index < 0) return;
        entries.splice(index, 1);
        providerCache = null;
        filterCache = null;
        for (const release of releaseRoutes) release();
      };
    },
    providers,
    filters,
    getFilter: (id) => filters().find((filter) => filter.id === id),
    recentScopeFor: (id) => filters().find((filter) => filter.id === id)?.recentScope ?? null,
  };
}

/**
 * A read-only view of `source` without the providers and filters whose feature requirement is
 * unmet. Lists keep their identity while the source and `available` are unchanged. `register` throws.
 */
export function filterDiscoverRegistry(
  source: DiscoverRegistry,
  available: ReadonlySet<string>,
): DiscoverRegistry {
  let providerSource: ReadonlyArray<DiscoverRowProvider> | null = null;
  let providerCache: ReadonlyArray<DiscoverRowProvider> = [];
  let filterSource: ReadonlyArray<DiscoverFilterDescriptor> | null = null;
  let filterCache: ReadonlyArray<DiscoverFilterDescriptor> = [];

  const providers = (): ReadonlyArray<DiscoverRowProvider> => {
    const all = source.providers();
    if (providerSource !== all) {
      providerSource = all;
      providerCache = all.filter((provider) => isFeatureMet(provider, available));
    }
    return providerCache;
  };
  const filters = (): ReadonlyArray<DiscoverFilterDescriptor> => {
    const all = source.filters();
    if (filterSource !== all) {
      filterSource = all;
      const ownedByVisible = new Set(providers().flatMap((provider) => provider.filters ?? []));
      filterCache = all.filter(
        (filter) => ownedByVisible.has(filter) && isFeatureMet(filter, available),
      );
    }
    return filterCache;
  };

  return {
    register() {
      throw new Error('A filtered discover registry is read-only');
    },
    providers,
    filters,
    getFilter: (id) => filters().find((filter) => filter.id === id),
    recentScopeFor: (id) => filters().find((filter) => filter.id === id)?.recentScope ?? null,
  };
}

/** A registry holding the seven built-in providers (seerr, music, books, ...). */
export function createDefaultDiscoverRegistry(): DiscoverRegistry {
  const registry = createDiscoverRegistry();
  for (const provider of DEFAULT_DISCOVER_PROVIDERS) {
    registry.register(provider);
  }
  return registry;
}

let defaultRegistry: DiscoverRegistry | null = null;

/** The app-wide registry the Discover view uses unless given one. Register extras at startup. */
export function getDefaultDiscoverRegistry(): DiscoverRegistry {
  defaultRegistry ??= createDefaultDiscoverRegistry();
  return defaultRegistry;
}

/** The unique union of feature ids the registry's providers need; the Discover-backed tabs key off it. */
export function discoverFeatureIds(registry: DiscoverRegistry): readonly string[] {
  const ids = new Set<string>();
  for (const provider of registry.providers()) {
    for (const id of provider.requiresAnyFeature ?? []) {
      ids.add(id);
    }
  }
  return [...ids];
}
