import type { AuthUser, LibraryFormatItem, LibraryFormatsResponse } from '@homelobby/shared';
import { isVisible, type FeatureGate } from '../features/visibility.js';
import type { LibraryIndexService } from './service.js';
import type { LibraryTitleSourceRegistry } from './types.js';

/** Whether a viewer may browse what the libraries of this format hold. Unknown formats are hidden. */
export function canSeeLibraryFormat(
  sources: LibraryTitleSourceRegistry,
  features: FeatureGate | undefined,
  format: string,
  user?: AuthUser,
): boolean {
  const ids = sources.featureIdsFor(format);
  return ids !== undefined && isVisible(features, ids, user);
}

/** `LibraryIndexService.lookup` as one viewer may see it. Every response to a user goes through this. */
export type ViewerLibraryLookup = (
  entries: ReadonlyArray<string | LibraryFormatItem>,
  user: AuthUser | undefined,
) => LibraryFormatsResponse;

export function createViewerLibraryLookup(
  index: Pick<LibraryIndexService, 'lookup'>,
  sources: LibraryTitleSourceRegistry,
  features: FeatureGate | undefined,
): ViewerLibraryLookup {
  return (entries, user) => {
    const items = entries.map((e): LibraryFormatItem => (typeof e === 'string' ? { title: e } : e));
    const response = index.lookup(items);
    // Matches, and every flag derived from them, only name formats the viewer may browse.
    const itemMatches = response.itemMatches.map((matches) =>
      matches.filter((m) => canSeeLibraryFormat(sources, features, m.format, user)),
    );
    const itemResults = itemMatches.map((matches) => [...new Set(matches.map((m) => m.format))].sort());
    const results: Record<string, string[]> = {};
    items.forEach((item, i) => {
      if (item.kind !== 'artist') results[item.title] ??= itemResults[i] ?? [];
    });
    return { ...response, results, itemResults, itemMatches };
  };
}
