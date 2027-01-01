import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { SeerrCollection, SeerrMediaItem } from '@homelobby/shared';
import { MediaPosterCard } from '../../media';
import { fetchSeerrCollection } from '../../../services';
import { otherCollectionParts } from './seerrPersonCollection';

type LoadState<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly data: T };

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
}

function useRemote<T>(
  key: number,
  load: (id: number) => Promise<T>,
  fallback: string,
): LoadState<T> {
  const [state, setState] = useState<LoadState<T>>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    load(key)
      .then((data) => {
        if (!cancelled) {
          setState({ status: 'ready', data });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ status: 'error', message: errorMessage(err, fallback) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key, load, fallback]);
  return state;
}

export interface SeerrCollectionRailProps {
  readonly collection: SeerrCollection;
  readonly currentId: number;
  readonly onSelectTitle: (item: SeerrMediaItem) => void;
}

/** Presentational "Part of <collection>" rail; hides the current title. */
export function SeerrCollectionRail({
  collection,
  currentId,
  onSelectTitle,
}: SeerrCollectionRailProps): JSX.Element | null {
  const parts = otherCollectionParts(collection, currentId);
  if (parts.length === 0) {
    return null;
  }
  return (
    <section aria-label={`Part of ${collection.name}`} className="space-y-2">
      <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-ink/90">
        Part of {collection.name}
      </h5>
      <div className="flex gap-2.5 overflow-x-auto pb-2">
        {parts.map((item) => (
          <MediaPosterCard
            key={`${item.mediaType}-${item.id}`}
            item={item}
            onOpen={onSelectTitle}
            className="w-28 shrink-0"
          />
        ))}
      </div>
    </section>
  );
}

export interface SeerrCollectionSectionProps {
  readonly collectionId: number;
  readonly collectionName: string;
  readonly currentId: number;
  readonly onSelectTitle: (item: SeerrMediaItem) => void;
}

/** Lazy-loads a collection and renders its rail, with inline loading/error states. */
export function SeerrCollectionSection({
  collectionId,
  collectionName,
  currentId,
  onSelectTitle,
}: SeerrCollectionSectionProps): JSX.Element {
  const state = useRemote(collectionId, fetchSeerrCollection, 'Unable to load this collection.');

  if (state.status === 'ready') {
    return (
      <SeerrCollectionRail
        collection={state.data}
        currentId={currentId}
        onSelectTitle={onSelectTitle}
      />
    );
  }
  if (state.status === 'error') {
    return (
      <div
        role="alert"
        className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-xs text-status-error"
      >
        {state.message}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-xs text-ink-secondary">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber" aria-hidden="true" />
      <span>Loading {collectionName}…</span>
    </div>
  );
}
