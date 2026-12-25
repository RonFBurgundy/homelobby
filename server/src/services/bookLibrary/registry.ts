import type {
  AudiobookLibrarySource,
  AudiobookLibrarySourceRegistry,
  EbookLibrarySource,
  EbookLibrarySourceRegistry,
  LibrarySourceRegistry,
} from './types.js';

const SOURCE_ID = /^[a-z][a-z0-9-]*$/;

function createLibrarySourceRegistry<S extends { readonly sourceId: string; isAvailable(): boolean }>(
  kind: string,
  initial: readonly S[],
): LibrarySourceRegistry<S> {
  const sources = new Map<string, S>();
  const registry: LibrarySourceRegistry<S> = {
    register(source) {
      if (!SOURCE_ID.test(source.sourceId)) {
        throw new Error(`Invalid ${kind} source id: ${source.sourceId}`);
      }
      if (sources.has(source.sourceId)) {
        throw new Error(`Duplicate ${kind} source: ${source.sourceId}`);
      }
      sources.set(source.sourceId, source);
    },
    get: (sourceId) => sources.get(sourceId),
    list: () => [...sources.values()],
    // Follow-up: an admin per-media-type choice once a second adapter exists; for now the first available wins.
    active: () => [...sources.values()].find((source) => source.isAvailable()),
  };
  for (const source of initial) registry.register(source);
  return registry;
}

export function createEbookLibrarySourceRegistry(
  initial: readonly EbookLibrarySource[] = [],
): EbookLibrarySourceRegistry {
  return createLibrarySourceRegistry('ebook library', initial);
}

export function createAudiobookLibrarySourceRegistry(
  initial: readonly AudiobookLibrarySource[] = [],
): AudiobookLibrarySourceRegistry {
  return createLibrarySourceRegistry('audiobook library', initial);
}
