import { isFeatureMet } from '../features/availability';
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
      return () => {
        if (adapters.get(adapter.id) === adapter) adapters.delete(adapter.id);
      };
    },
    list: (available) =>
      [...adapters.values()].filter((adapter) => available === undefined || isFeatureMet(adapter, available)),
    get: (id) => adapters.get(id),
  };
  initial.forEach((adapter) => registry.register(adapter));
  return registry;
}

/** A registry holding only the adapters whose feature requirement is met. */
export function filterInboxRegistry(
  registry: InboxRegistry,
  available: ReadonlySet<string>,
): InboxRegistry {
  return createInboxRegistry(registry.list(available));
}
