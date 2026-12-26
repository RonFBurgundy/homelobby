import { useEffect, useSyncExternalStore } from 'react';
import type { FavoriteArtist, FavoriteArtistInput } from '@homelobby/shared';
import { fetchFavoriteArtists, saveFavoriteArtists } from '../../services/accountApi';

export interface FavoriteArtistsSnapshot {
  readonly artists: readonly FavoriteArtist[];
  readonly busyNames: ReadonlySet<string>;
}

const normalize = (name: string): string => name.trim().toLowerCase();

function toSafeImageUrl(url: string | null | undefined): string {
  if (!url) return '';
  return /^https:\/\//i.test(url) ? url.slice(0, 1000) : '';
}

function toFavoriteInput(artist: FavoriteArtist): FavoriteArtistInput {
  return {
    name: artist.name,
    deezerId: artist.deezerId,
    imageUrl: toSafeImageUrl(artist.imageUrl),
    rating: artist.rating,
  };
}

/**
 * Shared client cache of the signed-in user's favourite artists, used by the music
 * `TitleActionAdapter` (`save` action for artists) so favourite status stays synchronized
 * across modals, Discover cards, Search cards, and Music Library cards.
 */
export class FavoriteArtistsStore {
  private owner: number | null = null;
  private seededFor: number | null | undefined = undefined;
  private inflightSeed: Promise<readonly FavoriteArtist[]> | null = null;
  private snapshot: FavoriteArtistsSnapshot = { artists: [], busyNames: new Set() };
  private readonly listeners = new Set<() => void>();

  getSnapshot = (): FavoriteArtistsSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setOwner(userId: number | null): void {
    if (this.owner === userId) return;
    this.owner = userId;
    this.seededFor = undefined;
    this.inflightSeed = null;
    if (this.snapshot.artists.length > 0 || this.snapshot.busyNames.size > 0) {
      this.snapshot = { artists: [], busyNames: new Set() };
      this.emit();
    }
  }

  isSeeded(userId: number | null): boolean {
    return this.owner === userId && this.seededFor === userId;
  }

  seed(userId: number | null, artists: readonly FavoriteArtist[]): void {
    this.setOwner(userId);
    this.seededFor = userId;
    this.snapshot = { ...this.snapshot, artists: [...artists] };
    this.emit();
  }

  isFavorite(name: string): boolean {
    const key = normalize(name);
    if (!key) return false;
    return this.snapshot.artists.some((a) => normalize(a.name) === key);
  }

  isBusy(name: string): boolean {
    const key = normalize(name);
    if (!key) return false;
    return this.snapshot.busyNames.has(key);
  }

  async ensureLoaded(userId: number | null): Promise<readonly FavoriteArtist[]> {
    this.setOwner(userId);
    if (userId === null) return [];
    if (this.isSeeded(userId)) return this.snapshot.artists;
    if (this.inflightSeed) return this.inflightSeed;
    const req = fetchFavoriteArtists()
      .then((res) => {
        if (this.owner === userId) {
          this.seed(userId, res.artists);
        }
        return res.artists;
      })
      .finally(() => {
        if (this.inflightSeed === req) {
          this.inflightSeed = null;
        }
      });
    this.inflightSeed = req;
    return req;
  }

  async toggle(
    userId: number | null,
    input: { readonly name: string; readonly deezerId?: string; readonly imageUrl?: string | null },
    csrfToken: string,
  ): Promise<boolean> {
    const cleanName = input.name.trim();
    const key = normalize(cleanName);
    if (!key) return false;

    this.setOwner(userId);
    const nextBusy = new Set(this.snapshot.busyNames);
    nextBusy.add(key);
    this.snapshot = { ...this.snapshot, busyNames: nextBusy };
    this.emit();

    try {
      const current = this.isSeeded(userId)
        ? this.snapshot.artists
        : await this.ensureLoaded(userId);
      const exists = current.some((a) => normalize(a.name) === key);
      let nextList: FavoriteArtistInput[];
      if (exists) {
        nextList = current.filter((a) => normalize(a.name) !== key).map(toFavoriteInput);
        if (nextList.length === 0) {
          throw new Error('Keep at least one favourite artist.');
        }
      } else {
        if (current.length >= 50) {
          throw new Error('You already have the maximum of 50 favourite artists.');
        }
        nextList = [
          ...current.map(toFavoriteInput),
          {
            name: cleanName.slice(0, 200),
            deezerId: (input.deezerId ?? '').slice(0, 64),
            imageUrl: toSafeImageUrl(input.imageUrl),
            rating: 5,
          },
        ];
      }

      const saved = await saveFavoriteArtists({ artists: nextList }, csrfToken);
      this.seed(userId, saved.artists);
      return !exists;
    } finally {
      const afterBusy = new Set(this.snapshot.busyNames);
      afterBusy.delete(key);
      this.snapshot = { ...this.snapshot, busyNames: afterBusy };
      this.emit();
    }
  }

  reset(): void {
    this.owner = null;
    this.seededFor = undefined;
    this.inflightSeed = null;
    this.snapshot = { artists: [], busyNames: new Set() };
    this.emit();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export const favoriteArtistsStore = new FavoriteArtistsStore();

/** Subscribes to the shared favourite artists store and seeds it once per signed-in user. */
export function useFavoriteArtists(userId: number | null, enabled: boolean): FavoriteArtistsSnapshot {
  favoriteArtistsStore.setOwner(userId);
  const snapshot = useSyncExternalStore(
    favoriteArtistsStore.subscribe,
    favoriteArtistsStore.getSnapshot,
    favoriteArtistsStore.getSnapshot,
  );
  useEffect(() => {
    if (!enabled || userId === null || favoriteArtistsStore.isSeeded(userId)) return undefined;
    void favoriteArtistsStore.ensureLoaded(userId).catch((err: unknown) => {
      console.warn('Could not load favourite artists', err instanceof Error ? err.message : err);
    });
    return undefined;
  }, [enabled, userId]);
  return snapshot;
}
