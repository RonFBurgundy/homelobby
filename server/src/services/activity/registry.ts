import type { ActivitySource, ActivitySourceRegistry } from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9_-]{0,39}$/;

export function createActivitySourceRegistry(
  initial: readonly ActivitySource[] = [],
): ActivitySourceRegistry {
  const sources = new Map<string, ActivitySource>();
  const registry: ActivitySourceRegistry = {
    register(source): void {
      if (!SOURCE_ID.test(source.id)) {
        throw new Error(`Invalid activity source id: "${source.id}"`);
      }
      if (!SOURCE_ID.test(source.serviceSlug)) {
        throw new Error(`Invalid activity source service slug: "${source.serviceSlug}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Activity source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
  };
  for (const source of initial) registry.register(source);
  return registry;
}
