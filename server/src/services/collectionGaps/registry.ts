import type { CollectionGapSource, CollectionGapSourceRegistry } from './types.js';

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;

export function createCollectionGapSourceRegistry(
  initial: readonly CollectionGapSource[] = [],
): CollectionGapSourceRegistry {
  const sources = new Map<string, CollectionGapSource>();
  const registry: CollectionGapSourceRegistry = {
    register(source): void {
      if (!SLUG.test(source.id)) {
        throw new Error(`Invalid collection gap source id: "${source.id}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Collection gap source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
    configured: () => [...sources.values()].filter((s) => s.isConfigured()),
  };
  for (const source of initial) registry.register(source);
  return registry;
}
