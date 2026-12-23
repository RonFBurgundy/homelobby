import type { MediaAvailabilitySourceRegistry, MediaAvailabilitySource } from './types.js';

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;

export function createMediaAvailabilitySourceRegistry(
  initial: readonly MediaAvailabilitySource[] = [],
): MediaAvailabilitySourceRegistry {
  const sources = new Map<string, MediaAvailabilitySource>();
  const registry: MediaAvailabilitySourceRegistry = {
    register(source): void {
      if (!SLUG.test(source.id)) {
        throw new Error(`Invalid media availability source id: "${source.id}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Media availability source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
    configured: () => [...sources.values()].filter((s) => s.isConfigured()),
  };
  for (const source of initial) registry.register(source);
  return registry;
}
