import type { AccountDataProvider, AccountDataRegistry } from './types.js';

const PROVIDER_ID = /^[a-z][a-z0-9_-]{0,39}$/;

export function createAccountDataRegistry(
  initial: readonly AccountDataProvider[] = [],
): AccountDataRegistry {
  const providers = new Map<string, AccountDataProvider>();
  const registry: AccountDataRegistry = {
    register(provider): void {
      if (!PROVIDER_ID.test(provider.id)) {
        throw new Error(`Invalid account data provider id: "${provider.id}"`);
      }
      if (providers.has(provider.id)) {
        throw new Error(`Account data provider already registered: ${provider.id}`);
      }
      providers.set(provider.id, provider);
    },
    list: () => [...providers.values()],
  };
  for (const provider of initial) registry.register(provider);
  return registry;
}
