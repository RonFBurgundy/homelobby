import type { AuthProviderAdapter, AuthProviderRegistry } from './types.js';

const PROVIDER_ID = /^[a-z][a-z0-9-]*$/;

export function createAuthProviderRegistry(
  initial: readonly AuthProviderAdapter[] = [],
): AuthProviderRegistry {
  const adapters = new Map<string, AuthProviderAdapter>();

  const registry: AuthProviderRegistry = {
    register(adapter) {
      if (!PROVIDER_ID.test(adapter.id)) {
        throw new Error(`Invalid auth provider id: ${adapter.id}`);
      }
      if (adapters.has(adapter.id)) {
        throw new Error(`Duplicate auth provider id: ${adapter.id}`);
      }
      adapters.set(adapter.id, adapter);
    },
    get: (id) => adapters.get(id),
    list: () => [...adapters.values()],
    listConfigured: () => [...adapters.values()].filter((adapter) => adapter.isConfigured()),
  };

  for (const adapter of initial) {
    registry.register(adapter);
  }
  return registry;
}
