import type { LibraryTitleSource, LibraryTitleSourceRegistry } from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9-]*$/;
const FORMAT_ID = /^[a-z][a-z0-9-]*$/;

export function createLibraryTitleSourceRegistry(
  initial: readonly LibraryTitleSource[] = [],
): LibraryTitleSourceRegistry {
  const sources = new Map<string, LibraryTitleSource>();
  const registry: LibraryTitleSourceRegistry = {
    register(source) {
      if (!SOURCE_ID.test(source.id)) {
        throw new Error(`Invalid library title source id: ${source.id}`);
      }
      if (!FORMAT_ID.test(source.format)) {
        throw new Error(`Invalid library title source format: ${source.format}`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Duplicate library title source: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
    forFormat: (format) => [...sources.values()].filter((s) => s.format === format),
  };
  for (const source of initial) registry.register(source);
  return registry;
}
