import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { BookOpen, Star } from 'lucide-react';
import {
  REQUEST_STATUS_LABELS,
  normalizeCrossFormatTitle,
  type BookDiscoverItem,
  type BookRequestKind,
  type LibraryItemResponse,
  type RequestStatus,
} from '@homelobby/shared';
import {
  ApiError,
  fetchAudiobooks,
  fetchBookDetail,
  fetchBooks,
  postBookRequest,
} from '../../services';
import {
  TitleToolRow,
  bookDiscoverActionTarget,
  useOpenTitleDetail,
  useRequestCancel,
  type CancelControl,
  type CancelableRequest,
} from '../../actions';
import { personRef, splitPersonNames, type DetailRef } from '../../detail';
import { Modal, StatusChip, toneForRequestStatus, useToast } from '../ui';
import { LibraryFormatsPanel, type LibraryFormatContext } from './libraryFormats';

export interface BookExistingRequest {
  readonly kind: BookRequestKind;
  readonly status: RequestStatus;
  readonly requestedBy?: string | null;
  readonly requestedByViewer?: boolean;
  readonly onViewRequest?: () => void;
  readonly onOpenLibrary?: () => void;
  /** Generic request item id (e.g. `book:5`) and its source, needed to cancel it. */
  readonly requestId?: string;
  readonly sourceId?: string;
  readonly canCancel?: boolean;
  readonly cancelRemovesRecordOnly?: boolean;
}

export interface BookRequestModalProps {
  readonly book: BookDiscoverItem | null;
  readonly csrfToken: string | null;
  readonly onOpenDetail?: (ref: DetailRef) => void;
  readonly canRequest?: boolean;
  readonly hasEbook?: boolean;
  readonly hasAudiobook?: boolean;
  /** True while the cross-format lookup is unresolved; hides that format's request button. */
  readonly ebookLookupPending?: boolean;
  readonly audiobookLookupPending?: boolean;
  readonly onClose: () => void;
  readonly onRequested?: (kind: BookRequestKind, book: BookDiscoverItem) => void;
  /** When set, the modal shows an already-submitted request instead of request actions. */
  readonly existingRequest?: BookExistingRequest;
  /** Runs after a request was cancelled from this window. */
  readonly onRequestCancelled?: () => void;
}

function providerLabel(provider: BookDiscoverItem['provider']): string {
  return provider === 'hardcover' ? 'Hardcover' : 'Open Library';
}

function formatSeriesBadge(name: string, position: number | null): string {
  return position !== null ? `${name} #${position}` : name;
}

/**
 * Shared Obsidian modal for requesting a discovered book as an eBook or Audiobook,
 * backed by `TitleToolRow` and `LibraryFormatsPanel` when the title is already
 * present in a library format.
 */
export function BookRequestModal({
  book,
  csrfToken,
  onOpenDetail,
  canRequest = true,
  hasEbook = false,
  hasAudiobook = false,
  ebookLookupPending = false,
  audiobookLookupPending = false,
  onClose,
  onRequested,
  existingRequest: openedRequest,
  onRequestCancelled,
}: BookRequestModalProps): JSX.Element | null {
  const noteInputId = useId();
  const toast = useToast();
  const contextOpenDetail = useOpenTitleDetail();
  const openDetail = onOpenDetail ?? contextOpenDetail;

  const [note, setNote] = useState<string>('');
  const [coverFailed, setCoverFailed] = useState<boolean>(false);
  const [submittingKind, setSubmittingKind] = useState<BookRequestKind | null>(null);
  const [requestedKinds, setRequestedKinds] = useState<Set<BookRequestKind>>(() => new Set());
  const [libraryPrimary, setLibraryPrimary] = useState<LibraryItemResponse | null>(null);
  const [submitted, setSubmitted] = useState<ReadonlyMap<BookRequestKind, CancelableRequest>>(
    () => new Map(),
  );
  const { isCancelled, controlFor, reset: resetCancelled } = useRequestCancel(csrfToken);

  const openedCancelable: CancelableRequest | null =
    openedRequest?.requestId !== undefined && openedRequest.sourceId !== undefined
      ? {
          id: openedRequest.requestId,
          sourceId: openedRequest.sourceId,
          canCancel: openedRequest.canCancel === true,
          cancelRemovesRecordOnly: openedRequest.cancelRemovesRecordOnly === true,
        }
      : null;
  // Once cancelled, the window is an ordinary request window again.
  const existingRequest =
    openedCancelable !== null && isCancelled(openedCancelable) ? undefined : openedRequest;

  const bookId = book?.id;
  const bookIdRef = useRef(bookId);
  bookIdRef.current = bookId;
  // Lookups still in flight must not bring back a request cancelled here.
  const cancelledIdsRef = useRef<Set<string>>(new Set());

  /** Marks a format requested when the server says the viewer already has it open. */
  const lookupViewerRequest = useCallback(
    async (externalId: string, kind: BookRequestKind): Promise<void> => {
      try {
        const { viewerRequest } = await fetchBookDetail(externalId, kind);
        if (
          viewerRequest === null ||
          bookIdRef.current !== externalId ||
          cancelledIdsRef.current.has(viewerRequest.id)
        ) {
          return;
        }
        setRequestedKinds((prev) => new Set(prev).add(kind));
        setSubmitted((prev) => new Map(prev).set(kind, viewerRequest));
      } catch (err: unknown) {
        // The window stays an ordinary request window; there is just nothing to cancel.
        console.warn('[BookRequestModal] Failed to look up your request:', err);
      }
    },
    [],
  );

  useEffect(() => {
    setNote('');
    setCoverFailed(false);
    setSubmittingKind(null);
    setRequestedKinds(new Set());
    setLibraryPrimary(null);
    setSubmitted(new Map());
    cancelledIdsRef.current = new Set();
    resetCancelled();
  }, [book?.id, resetCancelled]);

  // A request the window was opened with wins; otherwise ask, once per format.
  const needsLookup = existingRequest === undefined;
  useEffect(() => {
    if (bookId === undefined || !needsLookup) return;
    void lookupViewerRequest(bookId, 'ebook');
    void lookupViewerRequest(bookId, 'audiobook');
  }, [bookId, needsLookup, lookupViewerRequest]);

  useEffect(() => {
    if (!book || (!hasEbook && !hasAudiobook)) {
      setLibraryPrimary(null);
      return;
    }
    let cancelled = false;
    const normalizedTarget = normalizeCrossFormatTitle(book.title);

    const resolveLibraryEntry = async (): Promise<void> => {
      if (hasEbook) {
        try {
          const res = await fetchBooks({ feed: 'all', query: book.title });
          if (cancelled) return;
          if (res.configured) {
            const matched =
              res.books.find(
                (candidate) => normalizeCrossFormatTitle(candidate.title) === normalizedTarget,
              ) ?? res.books[0];
            if (matched) {
              setLibraryPrimary({ format: 'ebook', sourceId: 'calibre-web', item: matched });
              return;
            }
          }
        } catch (err: unknown) {
          console.warn('[BookRequestModal] Failed to resolve matching ebook:', err);
        }
      }
      if (hasAudiobook) {
        try {
          const res = await fetchAudiobooks({ q: book.title, limit: 8 });
          if (cancelled) return;
          if (res.configured) {
            const matched =
              res.items.find(
                (candidate) => normalizeCrossFormatTitle(candidate.title) === normalizedTarget,
              ) ?? res.items[0];
            if (matched) {
              setLibraryPrimary({ format: 'audiobook', sourceId: 'audiobookshelf', item: matched });
            }
          }
        } catch (err: unknown) {
          console.warn('[BookRequestModal] Failed to resolve matching audiobook:', err);
        }
      }
    };

    void resolveLibraryEntry();
    return () => {
      cancelled = true;
    };
  }, [book, hasEbook, hasAudiobook]);

  if (!book) {
    return null;
  }

  const handleRequest = async (kind: BookRequestKind): Promise<boolean> => {
    if (submittingKind !== null || requestedKinds.has(kind)) {
      return false;
    }
    if (!csrfToken) {
      toast.error('Session CSRF token missing. Please refresh.');
      return false;
    }
    if (!canRequest) {
      toast.error('Book requests are currently unavailable.');
      return false;
    }
    setSubmittingKind(kind);
    try {
      const record = await postBookRequest(
        {
          kind,
          externalId: book.id,
          title: book.title,
          authors: book.authors,
          publishYear: book.year,
          isbn: book.isbn,
          coverUrl: book.coverUrl,
          provider: book.provider,
          seriesName: book.seriesName,
          seriesPosition: book.seriesPosition,
          sourceUrl: null,
          note: note.trim(),
        },
        csrfToken,
      );
      setRequestedKinds((prev) => {
        const next = new Set(prev);
        next.add(kind);
        return next;
      });
      setSubmitted((prev) =>
        new Map(prev).set(kind, {
          id: `book:${record.id}`,
          sourceId: 'books',
          canCancel: record.canCancel,
          cancelRemovesRecordOnly: record.cancelRemovesRecordOnly,
        }),
      );
      toast.success(
        kind === 'ebook'
          ? 'eBook request submitted.'
          : 'Audiobook request submitted.',
      );
      onRequested?.(kind, book);
      void lookupViewerRequest(book.id, kind);
      return true;
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        setRequestedKinds((prev) => {
          const next = new Set(prev);
          next.add(kind);
          return next;
        });
        void lookupViewerRequest(book.id, kind);
      }
      toast.error(err instanceof Error ? err.message : 'Unable to submit book request.');
      return false;
    } finally {
      setSubmittingKind(null);
    }
  };

  const ebookRequested = requestedKinds.has('ebook');
  const audiobookRequested = requestedKinds.has('audiobook');
  const authors = splitPersonNames(book.authors);

  const forgetKind = (kind: BookRequestKind, requestId: string): void => {
    cancelledIdsRef.current.add(requestId);
    setRequestedKinds((prev) => {
      const next = new Set(prev);
      next.delete(kind);
      return next;
    });
    setSubmitted((prev) => {
      const next = new Map(prev);
      next.delete(kind);
      return next;
    });
    onRequestCancelled?.();
    // Another open request for this format may remain.
    void lookupViewerRequest(book.id, kind);
  };

  const cancellable = [...submitted].filter(([, request]) => request.canCancel);
  const cancelControls: CancelControl[] = [];
  if (existingRequest !== undefined) {
    const control = controlFor(openedCancelable, {
      onCancelled: () => {
        if (openedCancelable !== null) cancelledIdsRef.current.add(openedCancelable.id);
        onRequestCancelled?.();
      },
    });
    if (control !== null) cancelControls.push(control);
  } else {
    for (const [kind, request] of cancellable) {
      const control = controlFor(request, {
        ...(cancellable.length > 1
          ? { label: `Cancel ${kind === 'ebook' ? 'eBook' : 'audiobook'} request` }
          : {}),
        onCancelled: () => forgetKind(kind, request.id),
      });
      if (control !== null) cancelControls.push(control);
    }
  }

  const actionTarget = bookDiscoverActionTarget(book, {
    cancelControls,
    canRequest,
    hasEbook,
    hasAudiobook,
    ebookLookupPending,
    audiobookLookupPending,
    submittingKind,
    ebookRequested,
    audiobookRequested,
    note,
    onRequest: handleRequest,
    onRequested,
    existingRequest,
    ...(onOpenDetail
      ? {
          onOpenAuthor: (author: string) =>
            onOpenDetail(personRef('book-authors', encodeURIComponent(author))),
        }
      : {}),
    onBeforeNavigate: onClose,
  });

  const formatsCtx: LibraryFormatContext = {
    csrfToken,
    onOpenAccount: onClose,
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={book.title}
      size="lg"
      closeLabel="Close book request modal"
    >
      <div className="flex flex-col gap-5 sm:flex-row">
        <div className="mx-auto aspect-[2/3] w-40 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0">
          {book.coverUrl && !coverFailed ? (
            <img
              src={book.coverUrl}
              alt={`Cover for ${book.title}`}
              loading="lazy"
              decoding="async"
              onError={() => setCoverFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-elevated text-ink-muted">
              <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h4 className="text-base font-semibold text-ink">
              {book.title}
            </h4>
            <p className="mt-0.5 text-xs text-amber">
              {authors.length > 0
                ? authors.map((author, idx) => (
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
                  ))
                : 'Unknown author'}
            </p>
            {book.year !== null && (
              <p className="mt-0.5 text-micro text-ink-muted">
                Published {book.year}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {book.rating !== null && (
              <span className="inline-flex items-center gap-1 rounded-ctl border border-amber/50 bg-obsidian px-2 py-0.5 font-mono text-micro text-amber">
                <Star className="h-3 w-3 fill-amber text-amber" aria-hidden="true" />
                <span>{book.rating.toFixed(1)}</span>
              </span>
            )}
            {book.seriesName && (
              <span className="rounded-ctl border border-line bg-card px-2 py-0.5 text-micro uppercase tracking-wider text-ink-secondary">
                {formatSeriesBadge(book.seriesName, book.seriesPosition)}
              </span>
            )}
            {existingRequest ? (
              <StatusChip
                tone={toneForRequestStatus(existingRequest.status)}
                label={REQUEST_STATUS_LABELS[existingRequest.status]}
              />
            ) : (
              <>
                <span className="rounded-ctl border border-line bg-elevated px-2 py-0.5 font-mono text-micro uppercase tracking-wider text-ink-secondary">
                  {providerLabel(book.provider)}
                </span>
                {hasEbook && !ebookLookupPending && (
                  <StatusChip tone="success" label="In ebook library" />
                )}
                {hasAudiobook && !audiobookLookupPending && (
                  <StatusChip tone="success" label="In audiobook library" />
                )}
              </>
            )}
          </div>

          <TitleToolRow target={actionTarget} csrfToken={csrfToken} />

          {book.description ? (
            <p className="whitespace-pre-line text-xs leading-relaxed text-ink-secondary">
              {book.description}
            </p>
          ) : (
            <p className="text-xs text-ink-muted">No description available.</p>
          )}

          {!existingRequest && (
            <div className="pt-1">
              <label
                htmlFor={noteInputId}
                className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary"
              >
                Request Note (Optional)
              </label>
              <input
                id={noteInputId}
                name="book-request-note"
                type="text"
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Edition, narrator, or format preference…"
                className="h-9 w-full rounded-ctl border border-line bg-obsidian px-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {libraryPrimary !== null && (
        <LibraryFormatsPanel primary={libraryPrimary} ctx={formatsCtx} />
      )}
    </Modal>
  );
}
