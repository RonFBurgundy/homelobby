import type { SavedItem } from '@homelobby/shared';
import { comicSeriesFromSavedItem, podcastSummaryFromSavedItem } from '../../../actions';
import { audiobookIdRef, bookIdRef, comicRef, podcastRef, type DetailRef } from '../../../detail';

/** How the Saved page shows one kind of saved item. */
export interface SavedKindDef {
  readonly kind: string;
  /** Row title. */
  readonly title: string;
  /** Name of the kind in the page's "Show" filter. */
  readonly label: string;
  /** Row position; lower first. */
  readonly order: number;
  readonly shape: 'poster' | 'square';
  /** The title window a card opens. */
  readonly ref: (item: SavedItem) => DetailRef;
  /** The Discover section listing only this kind, for the row's "See all" card. */
  readonly collect?: { readonly filterId: string; readonly sectionId: string };
}

const registered = new Map<string, SavedKindDef>();

/** Adds or restyles a kind. Returns an unregister function. */
export function registerSavedKind(def: SavedKindDef): () => void {
  registered.set(def.kind, def);
  return () => {
    if (registered.get(def.kind) === def) registered.delete(def.kind);
  };
}

/**
 * The definition of `kind`. A kind nobody registered still gets a row: its title comes from the
 * kind, and its cards open the detail provider registered under the same id.
 */
export function savedKindDef(kind: string): SavedKindDef {
  const known = registered.get(kind);
  if (known) return known;
  const words = kind.replace(/[-_]+/g, ' ');
  const plural = words.endsWith('s') ? words : `${words}s`;
  return {
    kind,
    title: `Saved ${plural}`,
    label: `${plural.charAt(0).toUpperCase()}${plural.slice(1)}`,
    order: 1000,
    shape: 'poster',
    ref: (item) => ({ provider: kind, kind, id: item.itemId }),
  };
}

registerSavedKind({
  kind: 'book',
  title: 'Saved books',
  label: 'Books',
  order: 10,
  shape: 'poster',
  ref: (item) => bookIdRef(item.itemId),
  collect: { filterId: 'books', sectionId: 'saved' },
});
registerSavedKind({
  kind: 'audiobook',
  title: 'Saved audiobooks',
  label: 'Audiobooks',
  order: 20,
  shape: 'square',
  ref: (item) => audiobookIdRef(item.itemId),
  collect: { filterId: 'audiobooks', sectionId: 'saved' },
});
registerSavedKind({
  kind: 'comic',
  title: 'Saved comics',
  label: 'Comics',
  order: 30,
  shape: 'poster',
  ref: (item) => comicRef(comicSeriesFromSavedItem(item)),
  collect: { filterId: 'comics', sectionId: 'saved' },
});
registerSavedKind({
  kind: 'podcast',
  title: 'Saved podcasts',
  label: 'Podcasts',
  order: 40,
  shape: 'square',
  ref: (item) => podcastRef(podcastSummaryFromSavedItem(item)),
  collect: { filterId: 'podcasts', sectionId: 'saved' },
});
