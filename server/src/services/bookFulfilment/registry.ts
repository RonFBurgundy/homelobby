import type { BookFulfilmentBackend, BookFulfilmentRegistry } from './types.js';

const SLUG = /^[a-z][a-z0-9_-]{0,39}$/;

export function createBookFulfilmentRegistry(
  initial: readonly BookFulfilmentBackend[] = [],
): BookFulfilmentRegistry {
  const backends = new Map<string, BookFulfilmentBackend>();
  const registry: BookFulfilmentRegistry = {
    register(backend): void {
      if (!SLUG.test(backend.id)) {
        throw new Error(`Invalid book fulfilment backend id: "${backend.id}"`);
      }
      if (backends.has(backend.id)) {
        throw new Error(`Book fulfilment backend already registered: ${backend.id}`);
      }
      backends.set(backend.id, backend);
    },
    list: () => [...backends.values()],
    get: (id) => backends.get(id),
    select(kind) {
      let best: BookFulfilmentBackend | undefined;
      for (const backend of backends.values()) {
        if (!backend.kinds.includes(kind) || !backend.isConfigured()) continue;
        if (best === undefined || backend.priority < best.priority) best = backend;
      }
      return best;
    },
  };
  for (const backend of initial) registry.register(backend);
  return registry;
}
