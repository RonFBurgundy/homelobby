import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createDefaultRequestStatusRegistry,
  type BookRequestKind,
  type CreateBookRequest,
  type RequestStatus,
} from '@homelobby/shared';
import { ApiError, fetchBookDetail, postBookRequest } from '../../../services';
import { useRequestCancel, type CancelControl, type CancelableRequest } from '../../../actions';
import { clampText } from '../../../lib';
import { useToast } from '../../ui';

const requestStatusRegistry = createDefaultRequestStatusRegistry();
const KINDS: readonly BookRequestKind[] = ['ebook', 'audiobook'];
const KIND_LABELS: Record<BookRequestKind, string> = { ebook: 'eBook', audiobook: 'audiobook' };

export interface TrackedRequest {
  /** Null until the server says where an already-requested title stands. */
  readonly status: RequestStatus | null;
  /** Null when the request cannot be identified, so no cancel control is invented. */
  readonly cancelable: CancelableRequest | null;
}

export interface SeededRequest extends TrackedRequest {
  readonly kind: BookRequestKind;
}

export interface TitleRequestsOptions {
  readonly csrfToken: string | null;
  readonly canRequest: boolean;
  /** Catalogue id, when the window was opened from a catalogue entry. */
  readonly externalId: string | null;
  readonly title: string;
  readonly authors: readonly string[];
  /** A request the window was opened with. */
  readonly seeded?: SeededRequest | null;
  readonly buildPayload: (kind: BookRequestKind) => CreateBookRequest;
  readonly onRequested?: (kind: BookRequestKind) => void;
  readonly onRequestCancelled?: () => void;
}

export interface TitleRequests {
  readonly tracked: ReadonlyMap<BookRequestKind, TrackedRequest>;
  readonly submittingKind: BookRequestKind | null;
  /** A format counts as requested unless its request was turned down. */
  readonly isRequested: (kind: BookRequestKind) => boolean;
  readonly submit: (kind: BookRequestKind) => Promise<boolean>;
  readonly cancelControls: CancelControl[];
}

/** The viewer's open request for each format of one title: lookup, submit and cancel. */
export function useTitleRequests(options: TitleRequestsOptions): TitleRequests {
  const { csrfToken, canRequest, externalId, title, authors, seeded } = options;
  const toast = useToast();
  const { controlFor } = useRequestCancel(csrfToken);
  const [submittingKind, setSubmittingKind] = useState<BookRequestKind | null>(null);
  const [tracked, setTracked] = useState<ReadonlyMap<BookRequestKind, TrackedRequest>>(
    () =>
      new Map(
        seeded ? [[seeded.kind, { status: seeded.status, cancelable: seeded.cancelable }]] : [],
      ),
  );
  // Lookups still in flight must not bring back a request cancelled here.
  const cancelledIdsRef = useRef<Set<string>>(new Set());

  const firstAuthor = authors[0];
  const lookup = useCallback(
    async (kind: BookRequestKind): Promise<void> => {
      try {
        const { viewerRequest } = await fetchBookDetail(
          {
            ...(externalId !== null ? { externalId } : {}),
            title: clampText(title, 300),
            ...(firstAuthor ? { author: clampText(firstAuthor, 300) } : {}),
          },
          kind,
        );
        if (viewerRequest === null || cancelledIdsRef.current.has(viewerRequest.id)) return;
        setTracked((prev) =>
          new Map(prev).set(kind, { status: viewerRequest.status, cancelable: viewerRequest }),
        );
      } catch (err: unknown) {
        // The window stays an ordinary request window; there is just nothing to cancel.
        console.warn('[BookTitleWindow] Failed to look up your request:', err);
      }
    },
    [externalId, title, firstAuthor],
  );

  const seededKind = seeded?.kind ?? null;
  useEffect(() => {
    for (const kind of KINDS) {
      if (kind !== seededKind) void lookup(kind);
    }
    // Once per window: the host keys the window by title identity.
  }, []);

  const isRequested = (kind: BookRequestKind): boolean => {
    const request = tracked.get(kind);
    return request !== undefined && request.status !== 'declined';
  };

  const submit = async (kind: BookRequestKind): Promise<boolean> => {
    if (submittingKind !== null || isRequested(kind)) return false;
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
      const record = await postBookRequest(options.buildPayload(kind), csrfToken);
      setTracked((prev) =>
        new Map(prev).set(kind, {
          status: requestStatusRegistry.map('books', record.status),
          cancelable: {
            id: `book:${record.id}`,
            sourceId: 'books',
            canCancel: record.canCancel,
            cancelRemovesRecordOnly: record.cancelRemovesRecordOnly,
          },
        }),
      );
      toast.success(
        kind === 'ebook' ? 'eBook request submitted.' : 'Audiobook request submitted.',
      );
      options.onRequested?.(kind);
      void lookup(kind);
      return true;
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        setTracked((prev) => new Map(prev).set(kind, { status: null, cancelable: null }));
        void lookup(kind);
      }
      toast.error(err instanceof Error ? err.message : 'Unable to submit book request.');
      return false;
    } finally {
      setSubmittingKind(null);
    }
  };

  const cancellable = [...tracked].filter(([, request]) => request.cancelable?.canCancel === true);
  const cancelControls: CancelControl[] = [];
  for (const [kind, request] of cancellable) {
    const control = controlFor(request.cancelable, {
      ...(cancellable.length > 1 ? { label: `Cancel ${KIND_LABELS[kind]} request` } : {}),
      onCancelled: () => {
        if (request.cancelable !== null) cancelledIdsRef.current.add(request.cancelable.id);
        setTracked((prev) => {
          const next = new Map(prev);
          next.delete(kind);
          return next;
        });
        options.onRequestCancelled?.();
        // Another open request for this format may remain.
        void lookup(kind);
      },
    });
    if (control !== null) cancelControls.push(control);
  }

  return { tracked, submittingKind, isRequested, submit, cancelControls };
}
