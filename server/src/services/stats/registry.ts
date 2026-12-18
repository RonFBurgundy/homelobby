import type { UserStatProvider, UserStatProviderRegistry } from './types.js';

const PROVIDER_ID = /^[a-z][a-z0-9_-]{0,39}$/;

export function createUserStatProviderRegistry(
  initial: readonly UserStatProvider[] = [],
): UserStatProviderRegistry {
  const providers = new Map<string, UserStatProvider>();
  const registry: UserStatProviderRegistry = {
    register(provider): void {
      if (!PROVIDER_ID.test(provider.id)) {
        throw new Error(`Invalid user stat provider id: "${provider.id}"`);
      }
      if (!PROVIDER_ID.test(provider.serviceSlug)) {
        throw new Error(`Invalid user stat provider service slug: "${provider.serviceSlug}"`);
      }
      if (providers.has(provider.id)) {
        throw new Error(`User stat provider already registered: ${provider.id}`);
      }
      providers.set(provider.id, provider);
    },
    list: () => [...providers.values()],
  };
  for (const provider of initial) registry.register(provider);
  return registry;
}
