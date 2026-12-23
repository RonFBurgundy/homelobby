import type { LibraryItemResponse } from '@homelobby/shared';
import type { AudiobookshelfClient } from '../../providers/audiobookshelf.js';
import type { CalibreWebClient } from '../../providers/calibreWeb.js';

const SOURCE_ID = /^[a-z][a-z0-9-]*$/;
const NUMERIC_ID = /^\d+$/;

export interface LibraryItemResolver {
  readonly sourceId: string;
  readonly format: string;
  isConfigured(): boolean;
  fetchById(
    externalId: string,
    hint: { readonly title: string | null },
  ): Promise<LibraryItemResponse | null>;
}

export interface LibraryItemResolverRegistry {
  register(resolver: LibraryItemResolver): void;
  get(sourceId: string): LibraryItemResolver | undefined;
  list(): LibraryItemResolver[];
}

export function createLibraryItemResolverRegistry(
  initial: readonly LibraryItemResolver[] = [],
): LibraryItemResolverRegistry {
  const resolvers = new Map<string, LibraryItemResolver>();
  const registry: LibraryItemResolverRegistry = {
    register(resolver) {
      if (!SOURCE_ID.test(resolver.sourceId)) {
        throw new Error(`Invalid library item resolver source: ${resolver.sourceId}`);
      }
      if (resolvers.has(resolver.sourceId)) {
        throw new Error(`Duplicate library item resolver: ${resolver.sourceId}`);
      }
      resolvers.set(resolver.sourceId, resolver);
    },
    get: (sourceId) => resolvers.get(sourceId),
    list: () => [...resolvers.values()],
  };
  for (const resolver of initial) registry.register(resolver);
  return registry;
}

/** Title with any subtitle/edition suffix (after the first `:`, `(` or `[`) removed. */
function trimSubtitle(title: string): string {
  const cut = title.search(/[:([]/);
  return (cut > 0 ? title.slice(0, cut) : title).trim();
}

export function createCalibreItemResolver(
  calibreWeb: Pick<CalibreWebClient, 'listBooks'> & { readonly isConfigured: boolean },
): LibraryItemResolver {
  return {
    sourceId: 'calibre-web',
    format: 'ebook',
    isConfigured: () => calibreWeb.isConfigured,
    async fetchById(externalId, hint) {
      // Calibre-Web OPDS has no single-book endpoint, so locate the book through a title search.
      if (!NUMERIC_ID.test(externalId) || !hint.title) return null;
      const queries = [hint.title];
      const trimmed = trimSubtitle(hint.title);
      if (trimmed.length > 0 && trimmed !== hint.title) queries.push(trimmed);
      for (const query of queries) {
        const result = await calibreWeb.listBooks({ feed: 'all', query, offset: 0 });
        const book = result.books.find((b) => String(b.id) === externalId);
        if (book) return { format: 'ebook', sourceId: 'calibre-web', item: book };
      }
      return null;
    },
  };
}

export function createAudiobookshelfItemResolver(
  audiobookshelf: Pick<AudiobookshelfClient, 'isConfigured' | 'fetchItem'>,
): LibraryItemResolver {
  return {
    sourceId: 'audiobookshelf',
    format: 'audiobook',
    isConfigured: () => audiobookshelf.isConfigured(),
    async fetchById(externalId) {
      if (!audiobookshelf.fetchItem) return null;
      const item = await audiobookshelf.fetchItem(externalId);
      return item ? { format: 'audiobook', sourceId: 'audiobookshelf', item } : null;
    },
  };
}
