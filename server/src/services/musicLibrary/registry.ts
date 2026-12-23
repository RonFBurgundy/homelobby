import type { MusicLibrarySource, MusicLibrarySourceRegistry } from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9-]*$/;

export function createMusicLibrarySourceRegistry(
  initial: readonly MusicLibrarySource[] = [],
): MusicLibrarySourceRegistry {
  const sources = new Map<string, MusicLibrarySource>();
  const registry: MusicLibrarySourceRegistry = {
    register(source) {
      if (!SOURCE_ID.test(source.sourceId)) {
        throw new Error(`Invalid music library source id: ${source.sourceId}`);
      }
      if (sources.has(source.sourceId)) {
        throw new Error(`Duplicate music library source: ${source.sourceId}`);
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
