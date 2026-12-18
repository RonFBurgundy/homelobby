import type { PageStateStore } from './types';

export interface UserPageState {
  /** Stable for the life of the app; reads and writes go to the current user's values. */
  readonly store: PageStateStore;
  /** Call with the signed-in user's id (null when signed out). A different id drops every stored value. */
  setUser(userId: number | null): void;
}

/** Page state that belongs to one user: switching user empties it, so nothing leaks between users. */
export function createUserPageState(initialUserId: number | null): UserPageState {
  let userId = initialUserId;
  let values = new Map<string, unknown>();
  return {
    store: {
      get: (key) => values.get(key),
      set: (key, value) => {
        values.set(key, value);
      },
    },
    setUser(next) {
      if (next !== userId) {
        userId = next;
        values = new Map();
      }
    },
  };
}
