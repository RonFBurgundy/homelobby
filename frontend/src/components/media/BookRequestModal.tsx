import type { BookDiscoverItem, BookRequestKind, RequestStatus } from '@homelobby/shared';
import type { DetailRef } from '../../detail';
import { BookTitleWindow } from './BookTitleWindow';

export interface BookExistingRequest {
  readonly kind: BookRequestKind;
  readonly status: RequestStatus;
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
  readonly onClose: () => void;
  readonly onRequested?: (kind: BookRequestKind, book: BookDiscoverItem) => void;
  /** A request the opener already knows about; its status and cancel show straight away. */
  readonly existingRequest?: BookExistingRequest;
  /** Runs after a request was cancelled from this window. */
  readonly onRequestCancelled?: () => void;
}

/** A catalogue book's window (discover rows, search, recent requests): `BookTitleWindow`. */
export function BookRequestModal({
  book,
  csrfToken,
  onOpenDetail,
  canRequest = true,
  onClose,
  onRequested,
  existingRequest,
  onRequestCancelled,
}: BookRequestModalProps): JSX.Element | null {
  if (!book) {
    return null;
  }

  return (
    <BookTitleWindow
      key={book.id}
      seed={{
        type: 'catalogue',
        book,
        ...(existingRequest
          ? {
              request: {
                kind: existingRequest.kind,
                status: existingRequest.status,
                cancelable:
                  existingRequest.requestId !== undefined &&
                  existingRequest.sourceId !== undefined
                    ? {
                        id: existingRequest.requestId,
                        sourceId: existingRequest.sourceId,
                        canCancel: existingRequest.canCancel === true,
                        cancelRemovesRecordOnly:
                          existingRequest.cancelRemovesRecordOnly === true,
                      }
                    : null,
              },
            }
          : {}),
      }}
      csrfToken={csrfToken}
      onClose={onClose}
      canRequest={canRequest}
      {...(onOpenDetail ? { onOpenDetail } : {})}
      {...(onRequested ? { onRequested: (kind) => onRequested(kind, book) } : {})}
      {...(onRequestCancelled ? { onRequestCancelled } : {})}
    />
  );
}
