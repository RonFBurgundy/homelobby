import type {
  WatchlistAdapter,
  WatchlistImportRegistry,
  WatchlistImportSource,
  WatchlistSourceRegistry,
} from './types.js';

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;

export function createWatchlistSourceRegistry(
  initial: readonly WatchlistAdapter[] = [],
): WatchlistSourceRegistry {
  const sources = new Map<string, WatchlistAdapter>();
  const registry: WatchlistSourceRegistry = {
    register(adapter): void {
      if (!SLUG.test(adapter.id)) {
        throw new Error(`Invalid watchlist source id: "${adapter.id}"`);
      }
      if (sources.has(adapter.id)) {
        throw new Error(`Watchlist source already registered: ${adapter.id}`);
      }
      sources.set(adapter.id, adapter);
    },
    list: () => [...sources.values()],
  };
  for (const adapter of initial) registry.register(adapter);
  return registry;
}

export function createWatchlistImportRegistry(
  initial: readonly WatchlistImportSource[] = [],
): WatchlistImportRegistry {
  const sources = new Map<string, WatchlistImportSource>();
  const registry: WatchlistImportRegistry = {
    register(source): void {
      if (!SLUG.test(source.id)) {
        throw new Error(`Invalid watchlist import source id: "${source.id}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Watchlist import source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
  };
  for (const source of initial) registry.register(source);
  return registry;
}
