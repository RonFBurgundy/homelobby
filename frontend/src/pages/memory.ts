import type { PageStateStore } from './types';

/** A typed slot in a page-state store: the only reader and writer of its key. */
export interface PageMemory<T> {
  read(store: PageStateStore): T | undefined;
  write(store: PageStateStore, value: T): void;
}

/**
 * Makes the slot for `key`. Create it once at module level and keep it private to the page, so
 * that slot is the only reader and writer of the key and call sites need no casts or checks.
 */
export function createPageMemory<T>(key: string): PageMemory<T> {
  return {
    read: (store) => {
      // The only writer of this key stores a T, so the value read back is a T.
      return store.get(key) as T | undefined;
    },
    write: (store, value) => {
      store.set(key, value);
    },
  };
}
