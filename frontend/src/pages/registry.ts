import { registerPageId } from '../navigation/history';
import { BUILTIN_PAGES } from './builtin';
import type { PageDef, PageRegistry } from './types';

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export function createPageRegistry(): PageRegistry {
  const entries: Array<{ page: PageDef; seq: number; release: () => void }> = [];
  let seq = 0;
  let cache: ReadonlyArray<PageDef> | null = null;

  return {
    register(page) {
      if (!ID_PATTERN.test(page.id)) {
        throw new Error(`Invalid page id: ${page.id}`);
      }
      if (entries.some((entry) => entry.page.id === page.id)) {
        throw new Error(`Duplicate page id: ${page.id}`);
      }
      const entry = { page, seq: seq++, release: registerPageId(page.id) };
      entries.push(entry);
      cache = null;
      return () => {
        const index = entries.indexOf(entry);
        if (index < 0) return;
        entries.splice(index, 1);
        cache = null;
        entry.release();
      };
    },
    list() {
      cache ??= [...entries]
        .sort((a, b) => a.page.order - b.page.order || a.seq - b.seq)
        .map((entry) => entry.page);
      return cache;
    },
    get: (id) => entries.find((entry) => entry.page.id === id)?.page,
  };
}

/** A registry holding the built-in pages. */
export function createDefaultPageRegistry(): PageRegistry {
  const registry = createPageRegistry();
  for (const page of BUILTIN_PAGES) {
    registry.register(page);
  }
  return registry;
}

let defaultRegistry: PageRegistry | null = null;

/** The app-wide registry the shell renders from. Register extra pages at startup. */
export function getDefaultPageRegistry(): PageRegistry {
  defaultRegistry ??= createDefaultPageRegistry();
  return defaultRegistry;
}
