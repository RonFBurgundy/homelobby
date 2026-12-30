import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  BookOpen,
  Disc3,
  ExternalLink,
  Film,
  Layers,
  Loader2,
  Tv,
  User,
} from 'lucide-react';
import type {
  PersonCredit,
  PersonCreditAvailability,
  PersonPage,
  PersonRole,
} from '@homelobby/shared';
import { AudiobookIcon } from '../components/media';
import {
  ArtCard,
  HorizontalRail,
  Modal,
  StatusChip,
  StatusLed,
  type ArtCardAspect,
} from '../components/ui';
import { safeHref } from '../lib';
import { ApiError, fetchPerson } from '../services';
import type { DetailContext, DetailProvider, DetailRef } from './types';

type PersonLoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly person: PersonPage }
  | { readonly status: 'not_found' }
  | { readonly status: 'error' };

const ROLE_LABELS: Readonly<Record<PersonRole, string>> = {
  actor: 'Actor',
  director: 'Director',
  writer: 'Writer',
  crew: 'Crew',
  artist: 'Artist',
  author: 'Author',
  narrator: 'Narrator',
};

function formatRoleLabel(role: PersonRole): string {
  return ROLE_LABELS[role];
}

function renderAvailabilityLed(availability: PersonCreditAvailability): ReactNode {
  switch (availability) {
    case 'available':
      return <StatusLed state="available" label="Available" />;
    case 'partial':
      return <StatusLed state="partial" label="Partially available" />;
    case 'requested':
      return <StatusLed state="pending" label="Requested" />;
    case 'requestable':
    case 'unknown':
      return undefined;
  }
}

interface CreditCardShape {
  readonly aspect: ArtCardAspect;
  readonly widthClass: string;
  readonly placeholderIcon: ReactNode;
  readonly tag: ReactNode;
}

function creditCardShape(mediaType: string): CreditCardShape {
  switch (mediaType.toLowerCase()) {
    case 'movie':
      return {
        aspect: 'poster',
        widthClass: 'w-28 shrink-0 sm:w-32',
        placeholderIcon: <Film className="h-8 w-8" aria-hidden="true" />,
        tag: <StatusChip tone="neutral" label="Movie" />,
      };
    case 'tv':
      return {
        aspect: 'poster',
        widthClass: 'w-28 shrink-0 sm:w-32',
        placeholderIcon: <Tv className="h-8 w-8" aria-hidden="true" />,
        tag: <StatusChip tone="neutral" label="TV" />,
      };
    case 'book':
    case 'ebook':
      return {
        aspect: 'book',
        widthClass: 'w-28 shrink-0 sm:w-32',
        placeholderIcon: <BookOpen className="h-9 w-9 text-amber/60" aria-hidden="true" />,
        tag: <StatusChip tone="neutral" label="Book" />,
      };
    case 'audiobook':
      return {
        aspect: 'square',
        widthClass: 'w-32 shrink-0 sm:w-36',
        placeholderIcon: <AudiobookIcon className="h-9 w-9 text-amber/60" aria-hidden="true" />,
        tag: <StatusChip tone="neutral" label="AUDIOBOOK" />,
      };
    case 'album':
    case 'music':
      return {
        aspect: 'square',
        widthClass: 'w-32 shrink-0 sm:w-36',
        placeholderIcon: <Disc3 className="h-9 w-9 text-amber/60" aria-hidden="true" />,
        tag: <StatusChip tone="neutral" label="Album" />,
      };
    default:
      return {
        aspect: 'poster',
        widthClass: 'w-28 shrink-0 sm:w-32',
        placeholderIcon: <Layers className="h-8 w-8" aria-hidden="true" />,
        tag: undefined,
      };
  }
}

function detailRefFromCredit(credit: PersonCredit): DetailRef {
  return credit.seed !== undefined
    ? {
        provider: credit.ref.provider,
        kind: credit.ref.kind,
        id: credit.ref.id,
        seed: credit.seed,
      }
    : {
        provider: credit.ref.provider,
        kind: credit.ref.kind,
        id: credit.ref.id,
      };
}

function PersonCreditCard({
  credit,
  onOpen,
}: {
  readonly credit: PersonCredit;
  readonly onOpen: () => void;
}): JSX.Element {
  const shape = creditCardShape(credit.mediaType);
  const status = renderAvailabilityLed(credit.availability);

  return (
    <div className={shape.widthClass}>
      <ArtCard
        aspect={shape.aspect}
        imageUrl={credit.imageUrl}
        imageAlt={credit.title}
        placeholderIcon={shape.placeholderIcon}
        title={credit.title}
        subtitle={credit.subtitle ?? undefined}
        meta={credit.year !== null ? String(credit.year) : undefined}
        tag={shape.tag}
        status={status}
        openLabel={`Open ${credit.title}`}
        onOpen={onOpen}
      />
    </div>
  );
}

export interface PersonDetailModalProps {
  readonly sourceId: string;
  readonly personId: string;
  readonly ctx: DetailContext;
}

/** Stacked detail window for any person across media, books, audiobooks, and music sources. */
export function PersonDetailModal({
  sourceId,
  personId,
  ctx,
}: PersonDetailModalProps): JSX.Element {
  const [state, setState] = useState<PersonLoadState>({ status: 'loading' });
  const [bioExpanded, setBioExpanded] = useState<boolean>(false);
  const [photoFailed, setPhotoFailed] = useState<boolean>(false);
  const bioId = useId();

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    setBioExpanded(false);
    setPhotoFailed(false);

    void fetchPerson(sourceId, personId)
      .then((person) => {
        if (!cancelled) {
          setState({ status: 'ready', person });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setState({ status: 'not_found' });
        } else {
          setState({ status: 'error' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sourceId, personId]);

  const title =
    state.status === 'ready'
      ? state.person.name
      : state.status === 'not_found'
        ? 'Person not found'
        : state.status === 'error'
          ? 'Person details'
          : 'Loading person…';

  return (
    <Modal
      open
      onClose={ctx.onClose}
      size="lg"
      title={title}
      titleIcon={<User className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />}
      closeLabel="Close person details"
    >
      {state.status === 'loading' && (
        <div
          aria-busy="true"
          className="flex items-center justify-center gap-2 py-16 text-xs text-ink-secondary"
        >
          <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
          <span>Loading person…</span>
        </div>
      )}

      {state.status === 'not_found' && (
        <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
          This person could not be found.
        </div>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-xs text-status-error"
        >
          Could not load this person.
        </div>
      )}

      {state.status === 'ready' && (
        <div className="space-y-5">
          {/* Header: photo, name, roles, facts, links */}
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="mx-auto aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0 sm:w-32">
              {state.person.imageUrl && !photoFailed ? (
                <img
                  src={state.person.imageUrl}
                  alt={state.person.name}
                  decoding="async"
                  onError={() => setPhotoFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-elevated text-ink-muted">
                  <User className="h-9 w-9" aria-hidden="true" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              <h4 className="text-lg font-bold leading-tight text-ink">{state.person.name}</h4>

              {state.person.roles.length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="Roles">
                  {state.person.roles.map((role) => (
                    <StatusChip key={role} tone="neutral" label={formatRoleLabel(role)} />
                  ))}
                </div>
              )}

              {state.person.facts.length > 0 && (
                <dl className="space-y-1 text-xs">
                  {state.person.facts.map((fact) => (
                    <div key={`${fact.label}:${fact.value}`} className="flex flex-wrap gap-x-2">
                      <dt className="font-mono text-micro uppercase tracking-wider text-ink-muted">
                        {fact.label}
                      </dt>
                      <dd className="text-ink-secondary">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              )}

              {state.person.links.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {state.person.links.map((link) => {
                    const href = safeHref(link.url);
                    if (href === undefined) return null;
                    return (
                      <a
                        key={`${link.label}:${href}`}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-2.5 text-micro text-ink/90 hover:text-amber"
                      >
                        <span>{link.label}</span>
                        <ExternalLink className="h-3 w-3 text-amber" aria-hidden="true" />
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Collapsible biography */}
          {state.person.bio !== null && state.person.bio.trim().length > 0 && (
            <div className="space-y-1.5">
              <p
                id={bioId}
                className={`whitespace-pre-line text-xs leading-relaxed text-ink-secondary ${
                  bioExpanded ? '' : 'line-clamp-4'
                }`}
              >
                {state.person.bio}
              </p>
              <button
                type="button"
                aria-expanded={bioExpanded}
                aria-controls={bioId}
                onClick={() => setBioExpanded((prev) => !prev)}
                className="text-micro font-semibold uppercase tracking-wider text-amber hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
              >
                {bioExpanded ? 'Show less' : 'Show more'}
              </button>
            </div>
          )}

          {/* Credit rails in server order */}
          {state.person.rows.map((row) =>
            row.credits.length > 0 ? (
              <HorizontalRail key={row.key} title={row.title} count={row.credits.length}>
                {row.credits.map((credit) => (
                  <PersonCreditCard
                    key={`${row.key}:${credit.ref.provider}:${credit.ref.kind}:${credit.ref.id}`}
                    credit={credit}
                    onOpen={() => ctx.openDetail(detailRefFromCredit(credit))}
                  />
                ))}
              </HorizontalRail>
            ) : null,
          )}
        </div>
      )}
    </Modal>
  );
}

/** Detail provider for `provider === 'people'` windows. */
export function createPeopleProvider(): DetailProvider {
  return {
    id: 'people',
    canOpen: (ref) =>
      ref.provider === 'people' && ref.kind.trim().length > 0 && ref.id.trim().length > 0,
    render: (ref, ctx) => (
      <PersonDetailModal sourceId={ref.kind} personId={ref.id} ctx={ctx} />
    ),
  };
}
