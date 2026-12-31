import { useCallback, useState } from 'react';
import type { SeerrMediaItem } from '@homelobby/shared';
import type { DetailRef } from '../detail';

/** In-place "requested" patches for lists of movies and shows, after a title-window mutation. */

function seerrPatchKey(mediaType: string, id: number | string): string {
  return `${mediaType}:${String(id)}`;
}

export function patchSeerrItemList<T extends SeerrMediaItem>(
  items: readonly T[],
  patched: ReadonlySet<string>,
): readonly T[] {
  if (patched.size === 0) return items;
  let changed = false;
  const next = items.map((item) => {
    if (
      patched.has(seerrPatchKey(item.mediaType, item.id)) &&
      (item.status === 'unknown' || item.status === 'partially_available')
    ) {
      changed = true;
      return { ...item, status: 'pending' as const };
    }
    return item;
  });
  return changed ? next : items;
}

export function isMediaRef(ref: DetailRef): boolean {
  return (
    (ref.provider === 'seerr' || ref.provider === 'ombi') &&
    (ref.kind === 'movie' || ref.kind === 'tv')
  );
}

export function useSeerrPatchSet(): {
  readonly patched: ReadonlySet<string>;
  readonly markChanged: (ref: DetailRef) => void;
  readonly unmark: (ref: DetailRef) => void;
  readonly clear: () => void;
} {
  const [patched, setPatched] = useState<ReadonlySet<string>>(() => new Set());
  const markChanged = useCallback((ref: DetailRef): void => {
    if (ref.provider !== 'seerr') return;
    const key = seerrPatchKey(ref.kind, ref.id);
    setPatched((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);
  const unmark = useCallback((ref: DetailRef): void => {
    const key = seerrPatchKey(ref.kind, ref.id);
    setPatched((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);
  const clear = useCallback((): void => {
    setPatched((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);
  return { patched, markChanged, unmark, clear };
}
