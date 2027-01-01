import type { PersonSource, PersonSourceRegistry } from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9_-]{0,39}$/;

export function createPersonSourceRegistry(
  initial: readonly PersonSource[] = [],
): PersonSourceRegistry {
  const sources = new Map<string, PersonSource>();
  const registry: PersonSourceRegistry = {
    register(source): void {
      if (!SOURCE_ID.test(source.id)) {
        throw new Error(`Invalid person source id: "${source.id}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Person source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
    get: (id) => sources.get(id),
  };
  for (const source of initial) registry.register(source);
  return registry;
}
