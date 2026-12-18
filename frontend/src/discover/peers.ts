import type {
  DiscoverHostContext,
  DiscoverPeerContext,
  DiscoverProviderInstance,
  DiscoverRowProvider,
  DiscoverViewKey,
} from './registryTypes';

/** Adds `view(key)` to the host context: one provider's exposed state by its key. */
export function createPeerContext(
  host: DiscoverHostContext,
  providers: ReadonlyArray<DiscoverRowProvider>,
  instances: ReadonlyArray<DiscoverProviderInstance>,
): DiscoverPeerContext {
  return {
    ...host,
    view: <T>(key: DiscoverViewKey<T>): T => {
      const index = providers.findIndex((provider) => provider.id === key.id);
      const instance = instances[index];
      if (instance === undefined || instance.view === undefined) {
        throw new Error(`Discover provider "${key.id}" exposes no view`);
      }
      // The key's type parameter is the contract between a provider and its consumers.
      return instance.view as T;
    },
  };
}
