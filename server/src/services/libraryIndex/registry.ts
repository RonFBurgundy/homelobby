import { FEATURE_IDS } from '@homelobby/shared';
import type { LibraryTitleSource, LibraryTitleSourceRegistry } from './types.js';

const FORMAT_FEATURES: Readonly<Record<string, readonly string[]>> = {
  ebook: [FEATURE_IDS.books],
  audiobook: [FEATURE_IDS.audiobooks],
  comic: [FEATURE_IDS.comics],
  podcast: [FEATURE_IDS.podcasts],
  music: [FEATURE_IDS.musicLibrary],
  movie: [FEATURE_IDS.moviesTv],
  tv: [FEATURE_IDS.moviesTv],
};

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
    featureIdsFor(format) {
      const fallback = Object.hasOwn(FORMAT_FEATURES, format) ? FORMAT_FEATURES[format] : undefined;
      const ids = registry.forFormat(format).flatMap((s) => s.featureIds ?? fallback ?? []);
      return ids.length > 0 ? [...new Set(ids)] : fallback;
    },
  };
  for (const source of initial) registry.register(source);
  return registry;
}
