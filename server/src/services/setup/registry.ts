import type { SetupSource, SetupSourceRegistry } from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9_-]{0,39}$/;

export function createSetupSourceRegistry(
  initial: readonly SetupSource[] = [],
): SetupSourceRegistry {
  const sources = new Map<string, SetupSource>();
  const registry: SetupSourceRegistry = {
    register(source): void {
      if (!SOURCE_ID.test(source.id)) {
        throw new Error(`Invalid setup source id: "${source.id}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Setup source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
  };
  for (const source of initial) registry.register(source);
  return registry;
}
