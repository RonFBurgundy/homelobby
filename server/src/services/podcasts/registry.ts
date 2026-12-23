import type { PodcastSource, PodcastSourceRegistry } from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9-]*$/;

export function createPodcastSourceRegistry(
  initial: readonly PodcastSource[] = [],
): PodcastSourceRegistry {
  const sources = new Map<string, PodcastSource>();
  const registry: PodcastSourceRegistry = {
    register(source) {
      if (!SOURCE_ID.test(source.sourceId)) {
        throw new Error(`Invalid podcast source id: ${source.sourceId}`);
      }
      if (sources.has(source.sourceId)) {
        throw new Error(`Duplicate podcast source: ${source.sourceId}`);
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
