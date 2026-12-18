import type { InboxAdapter, InboxRegistry } from './types';

export function createInboxRegistry(initial: readonly InboxAdapter[] = []): InboxRegistry {
  const adapters = new Map<string, InboxAdapter>();
  const registry: InboxRegistry = {
    register(adapter) {
      if (adapters.has(adapter.id)) {
        throw new Error(`Inbox adapter already registered: ${adapter.id}`);
      }
      if (adapter.id.length === 0 || adapter.id.includes(':')) {
        throw new Error(`Invalid inbox adapter id: ${adapter.id}`);
      }
      adapters.set(adapter.id, adapter);
    },
    list: () => [...adapters.values()],
    get: (id) => adapters.get(id),
  };
  initial.forEach((adapter) => registry.register(adapter));
  return registry;
}
