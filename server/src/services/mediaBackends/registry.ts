import type { MediaBackendRegistry, MediaRequestBackend } from './types.js';

const SLUG = /^[a-z][a-z0-9_-]{0,39}$/;

export function createMediaBackendRegistry(
  initial: readonly MediaRequestBackend[] = [],
): MediaBackendRegistry {
  const backends = new Map<string, MediaRequestBackend>();
  const registry: MediaBackendRegistry = {
    register(backend): void {
      if (!SLUG.test(backend.id)) {
        throw new Error(`Invalid media request backend id: "${backend.id}"`);
      }
      if (backends.has(backend.id)) {
        throw new Error(`Media request backend already registered: ${backend.id}`);
      }
      backends.set(backend.id, backend);
    },
    list: () => [...backends.values()],
    get: (id) => backends.get(id),
    active() {
      let best: MediaRequestBackend | undefined;
      for (const backend of backends.values()) {
        if (!backend.isConfigured()) continue;
        if (best === undefined || backend.priority < best.priority) best = backend;
      }
      return best;
    },
  };
  for (const backend of initial) registry.register(backend);
  return registry;
}
