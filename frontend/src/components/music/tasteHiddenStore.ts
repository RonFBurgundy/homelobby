import { useEffect, useSyncExternalStore } from 'react';
import type { TasteSettings } from '@homelobby/shared';
import { fetchTasteSettings } from '../../services/musicTasteApi';

export type TasteHiddenKind = 'artist' | 'genre';

export interface TasteHiddenSnapshot {
  /** Lowercased, trimmed names. */
  readonly artists: ReadonlySet<string>;
  readonly genres: ReadonlySet<string>;
}

const normalize = (name: string): string => name.trim().toLowerCase();

/**
 * The artists and genres the signed-in user has hidden, shared by Discover's cards, the taste map and the
 * taste settings in Account so a hide or undo shows up everywhere at once. Belongs to one user: switching user clears it.
 */
export class TasteHiddenStore {
  private owner: number | null = null;
  private seededFor: number | null | undefined = undefined;
  private snapshot: TasteHiddenSnapshot = { artists: new Set(), genres: new Set() };
  private readonly listeners = new Set<() => void>();

  getSnapshot = (): TasteHiddenSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Switches to this user, dropping the previous user's hides (including on sign-out). */
  setOwner(userId: number | null): void {
    if (this.owner === userId) return;
    this.owner = userId;
    this.seededFor = undefined;
    const hadHides = this.snapshot.artists.size > 0 || this.snapshot.genres.size > 0;
    this.snapshot = { artists: new Set(), genres: new Set() };
    if (hadHides) this.emit();
  }

  isSeeded(userId: number | null): boolean {
    return this.owner === userId && this.seededFor === userId;
  }

  /** Adds what the server already has hidden. Hides made before the answer arrived are kept. */
  seed(userId: number | null, settings: Pick<TasteSettings, 'hiddenArtists' | 'hiddenGenres'>): void {
    this.setOwner(userId);
    const artists = new Set(this.snapshot.artists);
    const genres = new Set(this.snapshot.genres);
    for (const a of settings.hiddenArtists) artists.add(normalize(a.name));
    for (const g of settings.hiddenGenres) genres.add(normalize(g));
    this.seededFor = userId;
    this.snapshot = { artists, genres };
    this.emit();
  }

  hide(userId: number | null, kind: TasteHiddenKind, name: string): void {
    this.change(userId, kind, name, true);
  }

  unhide(userId: number | null, kind: TasteHiddenKind, name: string): void {
    this.change(userId, kind, name, false);
  }

  private change(userId: number | null, kind: TasteHiddenKind, name: string, hide: boolean): void {
    this.setOwner(userId);
    const key = normalize(name);
    if (!key) return;
    const current = kind === 'artist' ? this.snapshot.artists : this.snapshot.genres;
    if (current.has(key) === hide) return;
    const next = new Set(current);
    if (hide) next.add(key);
    else next.delete(key);
    this.snapshot =
      kind === 'artist'
        ? { artists: next, genres: this.snapshot.genres }
        : { artists: this.snapshot.artists, genres: next };
    this.emit();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export const tasteHiddenStore = new TasteHiddenStore();

/** Reads the shared hidden set. With `seedEnabled`, loads the server's list once per user. */
export function useTasteHidden(userId: number | null, seedEnabled: boolean): TasteHiddenSnapshot {
  tasteHiddenStore.setOwner(userId);
  const snapshot = useSyncExternalStore(
    tasteHiddenStore.subscribe,
    tasteHiddenStore.getSnapshot,
    tasteHiddenStore.getSnapshot,
  );
  useEffect(() => {
    if (!seedEnabled || tasteHiddenStore.isSeeded(userId)) return undefined;
    let cancelled = false;
    fetchTasteSettings()
      .then((settings) => {
        if (!cancelled) tasteHiddenStore.seed(userId, settings);
      })
      .catch((err: unknown) => {
        console.warn('Could not load hidden artists and genres', err instanceof Error ? err.message : err);
      });
    return () => {
      cancelled = true;
    };
  }, [seedEnabled, userId]);
  return snapshot;
}
