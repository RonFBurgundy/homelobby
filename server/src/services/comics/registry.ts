import type { ComicSource, ComicSourceRegistry } from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9-]*$/;

export function createComicSourceRegistry(initial: readonly ComicSource[] = []): ComicSourceRegistry {
  const sources = new Map<string, ComicSource>();
  const registry: ComicSourceRegistry = {
    register(source) {
      if (!SOURCE_ID.test(source.sourceId)) {
        throw new Error(`Invalid comic source id: ${source.sourceId}`);
      }
      if (sources.has(source.sourceId)) {
        throw new Error(`Duplicate comic source: ${source.sourceId}`);
      }
      sources.set(source.sourceId, source);
    },
    get: (sourceId) => sources.get(sourceId),
    list: () => [...sources.values()],
    anyAvailable: () => [...sources.values()].some((source) => source.isAvailable()),
  };
  for (const source of initial) registry.register(source);
  return registry;
}
