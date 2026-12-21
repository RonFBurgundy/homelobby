import { useEffect, useId, useState } from 'react';
import { AlertCircle, BookOpen, Check, Loader2, Star, X } from 'lucide-react';
import { REQUEST_STATUS_LABELS, type BookDiscoverItem, type BookRequestKind, type RequestStatus } from '@homelobby/shared';
import { postBookRequest } from '../../services';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import { StatusChip, toneForRequestStatus } from '../ui';
import { AudiobookIcon } from './AudiobookIcon';

export interface BookExistingRequest {
  readonly kind: BookRequestKind;
  readonly status: RequestStatus;
  readonly onViewRequest: () => void;
  readonly onOpenLibrary?: () => void;
}

export interface BookRequestModalProps {
  readonly book: BookDiscoverItem | null;
  readonly csrfToken: string | null;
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
}

function providerLabel(provider: BookDiscoverItem['provider']): string {
  return provider === 'hardcover' ? 'Hardcover' : 'Open Library';
}

function formatSeriesBadge(name: string, position: number | null): string {
  return position !== null ? `${name} #${position}` : name;
}

/**
 * Shared Obsidian modal for requesting a discovered book as an eBook or Audiobook.
 */
export function BookRequestModal({
  book,
  csrfToken,
  canRequest = true,
  hasEbook = false,
  hasAudiobook = false,
  ebookLookupPending = false,
  audiobookLookupPending = false,
  onClose,
  onRequested,
  existingRequest,
}: BookRequestModalProps): JSX.Element | null {
  useHistoryLayer(book !== null && book !== undefined, onClose);
  const modalTitleId = useId();
  const noteInputId = useId();

  const [note, setNote] = useState<string>('');
  const [coverFailed, setCoverFailed] = useState<boolean>(false);
  const [submittingKind, setSubmittingKind] = useState<BookRequestKind | null>(null);
  const [requestedKinds, setRequestedKinds] = useState<Set<BookRequestKind>>(() => new Set());
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNote('');
    setCoverFailed(false);
    setSubmittingKind(null);
    setRequestedKinds(new Set());
    setFeedback(null);
    setError(null);
  }, [book?.id]);

  useEffect(() => {
    if (!book) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [book, onClose]);

  if (!book) {
    return null;
  }

  const handleRequest = async (kind: BookRequestKind): Promise<void> => {
    if (!csrfToken) {
      setError('Session CSRF token missing. Please refresh.');
      return;
    }
    if (!canRequest) {
      setError('Book requests are currently unavailable.');
      return;
    }
    setSubmittingKind(kind);
    setError(null);
    setFeedback(null);
    try {
      await postBookRequest(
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
      setFeedback(
        kind === 'ebook'
          ? 'eBook request submitted.'
          : 'Audiobook request submitted.',
      );
      onRequested?.(kind, book);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to submit book request.');
    } finally {
      setSubmittingKind(null);
    }
  };

  const ebookRequested = requestedKinds.has('ebook');
  const audiobookRequested = requestedKinds.has('audiobook');
  const isBusy = submittingKind !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={modalTitleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[4px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h3
            id={modalTitleId}
            className="truncate text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]"
          >
            {book.title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close book request modal"
            className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body-scroll flex-1 min-h-0 overflow-y-auto p-5">
          <div className="flex flex-col gap-5 sm:flex-row">
            <div className="mx-auto aspect-[2/3] w-40 shrink-0 overflow-hidden rounded-[4px] border border-line bg-[var(--bg-card)] sm:mx-0">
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
                <div className="flex h-full w-full items-center justify-center bg-[var(--bg-surface-elevated)] text-[var(--text-muted)]">
                  <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h4 className="text-base font-semibold text-[var(--text-primary)]">
                  {book.title}
                </h4>
                <p className="mt-0.5 text-xs text-amber">
                  {book.authors.length > 0 ? book.authors.join(', ') : 'Unknown Author'}
                </p>
                {book.year !== null && (
                  <p className="mt-0.5 text-micro text-[var(--text-muted)]">
                    Published {book.year}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {hasEbook && (
                  <span className="inline-flex items-center gap-1 rounded-[3px] border border-status-success/40 bg-status-success/10 px-2 py-0.5 font-mono text-micro uppercase tracking-wider text-status-success">
                    <BookOpen className="h-3 w-3" aria-hidden="true" />
                    <span>In Ebook Library</span>
                  </span>
                )}
                {hasAudiobook && (
                  <span className="inline-flex items-center gap-1 rounded-[3px] border border-status-success/40 bg-status-success/10 px-2 py-0.5 font-mono text-micro uppercase tracking-wider text-status-success">
                    <AudiobookIcon className="h-3 w-3" aria-hidden="true" />
                    <span>In Audiobook Library</span>
                  </span>
                )}
                {book.rating !== null && (
                  <span className="inline-flex items-center gap-1 rounded-[3px] border border-amber/50 bg-obsidian px-2 py-0.5 font-mono text-micro text-amber">
                    <Star className="h-3 w-3 fill-amber text-amber" aria-hidden="true" />
                    <span>{book.rating.toFixed(1)}</span>
                  </span>
                )}
                {book.seriesName && (
                  <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]">
                    {formatSeriesBadge(book.seriesName, book.seriesPosition)}
                  </span>
                )}
                {existingRequest ? (
                  <StatusChip
                    tone={toneForRequestStatus(existingRequest.status)}
                    label={REQUEST_STATUS_LABELS[existingRequest.status]}
                  />
                ) : (
                  <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] px-2 py-0.5 font-mono text-micro uppercase tracking-wider text-[var(--text-secondary)]">
                    {providerLabel(book.provider)}
                  </span>
                )}
              </div>

              {book.description ? (
                <p className="whitespace-pre-line text-xs leading-relaxed text-[var(--text-secondary)]">
                  {book.description}
                </p>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">No description available.</p>
              )}

              {!existingRequest && (
              <div className="pt-1">
                  <label
                    htmlFor={noteInputId}
                    className="mb-1 block text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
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
                    placeholder="Edition, narrator, or format preference..."
                    className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian px-3 text-xs text-white placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none"
                  />
                </div>
              )}

              {feedback && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-[3px] border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
                >
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{feedback}</span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {existingRequest ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
            {existingRequest.status === 'available' && existingRequest.onOpenLibrary && (
              <button
                type="button"
                onClick={existingRequest.onOpenLibrary}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open in library</span>
              </button>
            )}
            <button
              type="button"
              onClick={existingRequest.onViewRequest}
              className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
            >
              <span>View request</span>
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
            {!ebookLookupPending && (
              <button
                type="button"
                disabled={isBusy || ebookRequested || hasEbook || !canRequest}
                onClick={() => void handleRequest('ebook')}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber disabled:opacity-50"
              >
                {submittingKind === 'ebook' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : ebookRequested || hasEbook ? (
                  <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                ) : (
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {hasEbook ? 'In Ebook Library' : ebookRequested ? 'eBook Requested' : 'Request eBook'}
                </span>
              </button>
            )}

            {!audiobookLookupPending && (
              <button
                type="button"
                disabled={isBusy || audiobookRequested || hasAudiobook || !canRequest}
                onClick={() => void handleRequest('audiobook')}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber disabled:opacity-50"
              >
                {submittingKind === 'audiobook' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : audiobookRequested || hasAudiobook ? (
                  <Check className="h-3.5 w-3.5 text-status-success" aria-hidden="true" />
                ) : (
                  <AudiobookIcon className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {hasAudiobook
                    ? 'In Audiobook Library'
                    : audiobookRequested
                      ? 'Audiobook Requested'
                      : 'Request Audiobook'}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
