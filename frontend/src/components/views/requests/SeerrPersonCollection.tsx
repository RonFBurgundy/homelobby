import { useEffect, useId, useState } from 'react';
import { ArrowLeft, Loader2, User } from 'lucide-react';
import type { SeerrCollection, SeerrMediaItem, SeerrPersonDetail } from '@homelobby/shared';
import { MediaPosterCard } from '../../media';
import { fetchSeerrCollection, fetchSeerrPerson } from '../../../services';
import { otherCollectionParts, personLifeLine } from './seerrPersonCollection';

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

export interface SeerrPersonBodyProps {
  readonly person: SeerrPersonDetail;
  readonly onBack: () => void;
  readonly onSelectTitle: (item: SeerrMediaItem) => void;
}

/** Presentational person view: header, collapsible biography, and "Known for" grid. */
export function SeerrPersonBody({
  person,
  onBack,
  onSelectTitle,
}: SeerrPersonBodyProps): JSX.Element {
  const [expanded, setExpanded] = useState<boolean>(false);
  const bioId = useId();
  const lifeLine = personLifeLine(person);
  const hasBio = person.biography.trim().length > 0;

  return (
    <div className="space-y-4 p-4 sm:p-5">
      <button
        type="button"
        onClick={onBack}
        className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro"
      >
        <ArrowLeft className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
        <span>Back</span>
      </button>

      <div className="flex gap-4">
        <div className="aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-[4px] border border-line bg-card sm:w-28">
          {person.profileUrl ? (
            <img
              src={person.profileUrl}
              alt={person.name}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-ink-muted">
              <User className="h-8 w-8" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <h4 className="text-lg font-bold leading-tight text-white">{person.name}</h4>
          {person.knownForDepartment && (
            <p className="text-xs font-semibold uppercase tracking-wider text-amber">
              {person.knownForDepartment}
            </p>
          )}
          {lifeLine && <p className="text-xs text-ink-secondary">{lifeLine}</p>}
        </div>
      </div>

      {hasBio && (
        <div className="space-y-1.5">
          <p
            id={bioId}
            className={`whitespace-pre-line text-xs leading-relaxed text-ink-secondary ${
              expanded ? '' : 'line-clamp-6'
            }`}
          >
            {person.biography}
          </p>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={bioId}
            onClick={() => setExpanded((prev) => !prev)}
            className="text-micro font-semibold uppercase tracking-wider text-amber hover:text-white"
          >
            {expanded ? 'Show less' : 'Read more'}
          </button>
        </div>
      )}

      {person.credits.length > 0 && (
        <section aria-label="Known for" className="space-y-2">
          <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
            Known for
          </h5>
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
            {person.credits.map((item) => (
              <MediaPosterCard
                key={`${item.mediaType}-${item.id}`}
                item={item}
                onOpen={onSelectTitle}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export interface SeerrPersonViewProps {
  readonly personId: number;
  readonly onBack: () => void;
  readonly onSelectTitle: (item: SeerrMediaItem) => void;
}

/** Loads a person via the API and renders the person body with inline loading/error states. */
export function SeerrPersonView({
  personId,
  onBack,
  onSelectTitle,
}: SeerrPersonViewProps): JSX.Element {
  const state = useRemote(personId, fetchSeerrPerson, 'Unable to load this person.');

  if (state.status === 'ready') {
    return <SeerrPersonBody person={state.data} onBack={onBack} onSelectTitle={onSelectTitle} />;
  }
  return (
    <div className="space-y-4 p-4 sm:p-5">
      <button
        type="button"
        onClick={onBack}
        className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro"
      >
        <ArrowLeft className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
        <span>Back</span>
      </button>
      {state.status === 'loading' ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-ink-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
          <span>Loading person...</span>
        </div>
      ) : (
        <div
          role="alert"
          className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-xs text-status-error"
        >
          {state.message}
        </div>
      )}
    </div>
  );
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
      <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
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
        className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
      >
        {state.message}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-xs text-ink-secondary">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber" aria-hidden="true" />
      <span>Loading {collectionName}...</span>
    </div>
  );
}
