import { Fragment, useEffect, useState } from 'react';
import { BookOpen, Clock, Layers, User } from 'lucide-react';
import type { AudiobookItem } from '@homelobby/shared';
import { ApiError, postBookRequest } from '../../services';
import { useRequestCancel, type CancelableRequest } from '../../actions';
import { AudiobookCover, AudiobookCoverCard, formatAudiobookDuration } from './AudiobookCoverCard';
import { AudiobookIcon } from './AudiobookIcon';
import { Modal, useToast } from '../ui';
import { cleanDescription } from './descriptionText';
import { LibraryFormatsPanel, type LibraryFormatContext } from './libraryFormats';
import { TitleToolRow, audiobookActionTarget, useOpenTitleDetail } from '../../actions';
import { personRef, splitPersonNames, type DetailRef } from '../../detail';

export interface AudiobookDetailModalProps {
  readonly item: AudiobookItem | null;
  readonly onClose: () => void;
  readonly onOpenDetail?: (ref: DetailRef) => void;
  readonly csrfToken?: string | null;
  readonly hasEbook?: boolean;
  /** True while the cross-format lookup is unresolved; hides the request button. */
  readonly ebookLookupPending?: boolean;
  readonly onEbookRequested?: () => void;
  /** Runs after a request made here was cancelled. */
  readonly onRequestCancelled?: () => void;
  readonly seriesTitle?: string;
  readonly seriesItems?: readonly AudiobookItem[];
  readonly onOpenSeriesItem?: (item: AudiobookItem) => void;
  readonly similarItems?: readonly AudiobookItem[];
  readonly onOpenSimilarItem?: (item: AudiobookItem) => void;
}

export function parseAudiobookSeriesPosition(seriesName: string | null | undefined): number | null {
  if (!seriesName) {
    return null;
  }
  const match = /#(\d+(?:\.\d+)?)\s*$/.exec(seriesName.trim());
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export function sortAudiobooksBySeriesPosition(
  items: readonly AudiobookItem[],
): AudiobookItem[] {
  return [...items].sort((a, b) => {
    const aPos = parseAudiobookSeriesPosition(a.seriesName);
    const bPos = parseAudiobookSeriesPosition(b.seriesName);
    if (aPos !== null && bPos !== null) {
      return aPos - bPos;
    }
    if (aPos !== null) {
      return -1;
    }
    if (bPos !== null) {
      return 1;
    }
    return 0;
  });
}

function parsePublishYear(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const match = /\b(1[0-9]{3}|2[0-9]{3})\b/.exec(value);
  if (match && match[1]) {
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const numeric = Number.parseInt(value.trim(), 10);
  return Number.isFinite(numeric) && numeric >= 1000 && numeric <= 9999 ? numeric : null;
}

export function createEscapeKeyHandler(
  onClose: () => void,
): (event: Pick<KeyboardEvent, 'key'>) => void {
  return (event) => {
    if (event.key === 'Escape') {
      onClose();
    }
  };
}

/**
 * Shared Audiobook Detail Modal backed by the shared title-actions system (`TitleToolRow`
 * and `LibraryFormatsPanel`).
 */
export function AudiobookDetailModal({
  item,
  onClose,
  onOpenDetail,
  csrfToken = null,
  hasEbook = false,
  ebookLookupPending = false,
  onEbookRequested,
  onRequestCancelled,
  seriesTitle,
  seriesItems,
  onOpenSeriesItem,
  similarItems,
  onOpenSimilarItem,
}: AudiobookDetailModalProps): JSX.Element | null {
  const toast = useToast();
  const contextOpenDetail = useOpenTitleDetail();
  const openDetail = onOpenDetail ?? contextOpenDetail;
  const [requestingEbook, setRequestingEbook] = useState<boolean>(false);
  const [submitted, setSubmitted] = useState<CancelableRequest | null>(null);
  const { controlFor, reset: resetCancelled } = useRequestCancel(csrfToken);
  const [ebookRequested, setEbookRequested] = useState<boolean>(false);

  useEffect(() => {
    setRequestingEbook(false);
    setEbookRequested(false);
    setSubmitted(null);
    resetCancelled();
  }, [item?.id, resetCancelled]);

  if (!item) {
    return null;
  }

  const durationLabel = formatAudiobookDuration(item.durationSeconds);
  const resolvedHasEbook = item.hasEbook ?? hasEbook;
  const resolvedEbookLookupPending = item.hasEbook === undefined ? ebookLookupPending : false;
  const formatsCtx: LibraryFormatContext = {
    csrfToken,
    onOpenAccount: onClose,
  };

  const relatedSeriesItems = sortAudiobooksBySeriesPosition(
    (seriesItems ?? []).filter((sibling) => sibling.id !== item.id),
  );
  const seriesIdSet = new Set(relatedSeriesItems.map((sibling) => sibling.id));
  const relatedSimilarItems = (similarItems ?? []).filter(
    (candidate) => candidate.id !== item.id && !seriesIdSet.has(candidate.id),
  );
  const authors = splitPersonNames(item.authors);
  const narrators = splitPersonNames(item.narrators);
  const firstAuthor = authors[0] ?? '';
  const similarHeading = firstAuthor ? `More by ${firstAuthor}` : 'More by this author';

  const handleRequestEbook = async (): Promise<boolean> => {
    if (!csrfToken || requestingEbook || ebookRequested) {
      return false;
    }
    setRequestingEbook(true);
    try {
      const record = await postBookRequest(
        {
          kind: 'ebook',
          externalId: null,
          title: item.title,
          authors: item.authors,
          publishYear: parsePublishYear(item.publishedYear),
          isbn: null,
          coverUrl: null,
          provider: null,
          seriesName: item.seriesName,
          seriesPosition: null,
          sourceUrl: null,
          note: '',
        },
        csrfToken,
      );
      setEbookRequested(true);
      setSubmitted({
        id: `book:${record.id}`,
        sourceId: 'books',
        canCancel: record.canCancel,
        cancelRemovesRecordOnly: record.cancelRemovesRecordOnly,
      });
      toast.success('eBook request submitted.');
      onEbookRequested?.();
      return true;
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        setEbookRequested(true);
      }
      toast.error(err instanceof Error ? err.message : 'Unable to submit ebook request.');
      return false;
    } finally {
      setRequestingEbook(false);
    }
  };

  const cancelControl = controlFor(submitted, {
    onCancelled: () => {
      setEbookRequested(false);
      setSubmitted(null);
      onRequestCancelled?.();
    },
  });

  const actionTarget = audiobookActionTarget(item, {
    ...(cancelControl !== null ? { cancelControls: [cancelControl] } : {}),
    hasEbook: resolvedHasEbook,
    ebookLookupPending: resolvedEbookLookupPending,
    requestingEbook,
    ebookRequested,
    onRequestEbook: csrfToken ? handleRequestEbook : undefined,
    onEbookRequested,
    ...(onOpenDetail
      ? {
          onOpenAuthor: (author: string) =>
            onOpenDetail(personRef('book-authors', encodeURIComponent(author))),
        }
      : {}),
    onBeforeNavigate: onClose,
  });

  const footer = (
    <p className="w-full text-micro text-ink-muted">
      Open the downloaded file in your preferred audiobook player app.
    </p>
  );

  const description = cleanDescription(item.description, item.title);

  return (
    <Modal
      open
      onClose={onClose}
      title={item.title}
      size="lg"
      closeLabel="Close audiobook details"
      footer={footer}
    >
      <div className="flex flex-col gap-5 sm:flex-row">
        <div className="mx-auto aspect-square w-40 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0">
          <AudiobookCover coverUrl={item.coverUrl} title={item.title} />
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-ctl border border-status-success/40 bg-status-success/10 px-1.5 py-0.5 font-mono text-micro uppercase tracking-wider text-status-success">
                AUDIOBOOK
              </span>
              {item.seriesName && (
                <span className="inline-flex items-center gap-1 rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro text-amber">
                  <Layers className="h-3 w-3" aria-hidden="true" />
                  <span>{item.seriesName}</span>
                </span>
              )}
            </div>

            <h4 className="mt-2 text-base font-semibold text-ink">
              {item.title}
            </h4>
            {item.subtitle && (
              <p className="mt-0.5 text-xs text-ink-secondary">{item.subtitle}</p>
            )}
            {authors.length > 0 && (
              <p className="mt-1 text-xs text-amber">
                {authors.map((author, idx) => (
                  <Fragment key={`${author}-${idx}`}>
                    {idx > 0 && ', '}
                    <button
                      type="button"
                      aria-label={`Open ${author}`}
                      onClick={() =>
                        openDetail?.(personRef('book-authors', encodeURIComponent(author)))
                      }
                      className="text-left text-xs text-amber underline decoration-amber/40 underline-offset-2 transition-colors hover:text-ink hover:decoration-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                    >
                      {author}
                    </button>
                  </Fragment>
                ))}
              </p>
            )}
            {narrators.length > 0 && (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs text-ink-secondary">
                <AudiobookIcon className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
                <span>
                  Narrated by{' '}
                  {narrators.map((narrator, idx) => (
                    <Fragment key={`${narrator}-${idx}`}>
                      {idx > 0 && ', '}
                      <button
                        type="button"
                        aria-label={`Open ${narrator}`}
                        onClick={() =>
                          openDetail?.(
                            personRef('audiobook-narrators', encodeURIComponent(narrator)),
                          )
                        }
                        className="text-left text-xs text-ink-secondary underline decoration-line underline-offset-2 transition-colors hover:text-amber hover:decoration-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                      >
                        {narrator}
                      </button>
                    </Fragment>
                  ))}
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-micro text-ink-muted">
            {durationLabel && (
              <span className="inline-flex items-center gap-1 font-mono text-ink-secondary">
                <Clock className="h-3 w-3 text-amber" aria-hidden="true" />
                <span>{durationLabel}</span>
              </span>
            )}
            {item.numChapters !== null && item.numChapters > 0 && (
              <span className="inline-flex items-center gap-1 font-mono text-ink-secondary">
                <BookOpen className="h-3 w-3 text-amber" aria-hidden="true" />
                <span>
                  {item.numChapters} {item.numChapters === 1 ? 'chapter' : 'chapters'}
                </span>
              </span>
            )}
            {item.publishedYear && <span>Published {item.publishedYear}</span>}
          </div>

          {item.genres.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {item.genres.map((genre) => (
                <span
                  key={genre}
                  className="rounded-ctl border border-line bg-card px-2 py-0.5 text-micro uppercase tracking-wider text-ink-secondary"
                >
                  {genre}
                </span>
              ))}
            </div>
          )}

          <TitleToolRow target={actionTarget} csrfToken={csrfToken} />

          {description ? (
            <p className="whitespace-pre-line text-xs leading-relaxed text-ink-secondary">
              {description}
            </p>
          ) : (
            <p className="text-xs text-ink-muted">No description available.</p>
          )}
        </div>
      </div>

      <LibraryFormatsPanel
        primary={{ format: 'audiobook', sourceId: 'audiobookshelf', item }}
        ctx={formatsCtx}
      />

      {relatedSeriesItems.length > 0 && (
        <section
          aria-label={seriesTitle ? `More in ${seriesTitle}` : 'More in this series'}
          className="mt-5 border-t border-line-subtle pt-4"
        >
          <div className="mb-3 flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
            <h4 className="truncate text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              More in this series
              {seriesTitle ? (
                <span className="ml-1.5 font-normal normal-case tracking-normal text-ink-muted">
                  — {seriesTitle}
                </span>
              ) : null}
            </h4>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {relatedSeriesItems.map((sibling) => (
              <div key={sibling.id} className="w-32 shrink-0 sm:w-36">
                <AudiobookCoverCard
                  item={sibling}
                  onOpen={(clicked) => onOpenSeriesItem?.(clicked)}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {relatedSimilarItems.length > 0 && (
        <section
          aria-label={similarHeading}
          className="mt-5 border-t border-line-subtle pt-4"
        >
          <div className="mb-3 flex items-center gap-1.5">
            <User className="h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
            <h4 className="truncate text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              {similarHeading}
            </h4>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {relatedSimilarItems.map((similar) => (
              <div key={similar.id} className="w-32 shrink-0 sm:w-36">
                <AudiobookCoverCard
                  item={similar}
                  onOpen={(clicked) => onOpenSimilarItem?.(clicked)}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </Modal>
  );
}
