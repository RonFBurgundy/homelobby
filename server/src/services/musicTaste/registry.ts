import type { MusicTasteSource, MusicTasteSourceRegistry } from './types.js';

const SLUG = /^[a-z][a-z0-9-]{0,39}$/;

export function createMusicTasteSourceRegistry(
  initial: readonly MusicTasteSource[] = [],
): MusicTasteSourceRegistry {
  const sources = new Map<string, MusicTasteSource>();
  const registry: MusicTasteSourceRegistry = {
    register(source): void {
      if (!SLUG.test(source.id)) {
        throw new Error(`Invalid music taste source id: "${source.id}"`);
      }
      if (sources.has(source.id)) {
        throw new Error(`Music taste source already registered: ${source.id}`);
      }
      sources.set(source.id, source);
    },
    list: () => [...sources.values()],
    configured: () => [...sources.values()].filter((s) => s.isConfigured()),
  };
  for (const source of initial) registry.register(source);
  return registry;
}
