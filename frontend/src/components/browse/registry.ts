import type { BrowseCollectionSource } from './types';

const SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const sources = new Map<string, BrowseCollectionSource>();

/** Registers (or replaces, by id) a browse collection source. */
export function registerBrowseSource<TItem>(source: BrowseCollectionSource<TItem>): void {
  if (!SOURCE_ID_PATTERN.test(source.id)) {
    throw new Error(`Invalid browse source id: ${source.id}`);
  }
  sources.set(source.id, source);
}

export function getBrowseSource(id: string): BrowseCollectionSource | undefined {
  return sources.get(id);
}

export function listBrowseSources(): ReadonlyArray<BrowseCollectionSource> {
  return [...sources.values()];
}

export function unregisterBrowseSource(id: string): void {
  sources.delete(id);
}
