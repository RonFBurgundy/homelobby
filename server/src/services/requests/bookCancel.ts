import type Database from 'better-sqlite3';
import {
  createDefaultRequestStatusRegistry,
  type AuthUser,
  type BookRequestRecord,
} from '@homelobby/shared';
import {
  deleteBookRequest,
  getBookRequestById,
  getBookRequestFulfilments,
  hasOtherOpenFulfilmentRef,
  type BookFulfilmentHandoff,
} from '../../db/bookRequests.js';
import type { BookFulfilmentBackend, BookFulfilmentRegistry } from '../bookFulfilment/types.js';
import { decideCancel, type CancelDecision } from './cancelPolicy.js';
import { redactLogError } from './redact.js';
import { RequestCancelRefusal } from './types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export interface BookCancellationLogger {
  warn(obj: object, msg: string): void;
}

/** Cancellation of Home Lobby book requests: one predicate for both the stamps and the DELETE. */
export interface BookCancellation {
  /** The records with `canCancel`/`cancelRemovesRecordOnly` set for this viewer. */
  stamp(viewer: AuthUser, records: readonly BookRequestRecord[]): BookRequestRecord[];
  /** Cancels upstream where the backend can, then removes the row. Throws `RequestCancelRefusal`. */
  cancel(viewer: AuthUser, requestId: number): Promise<void>;
  /** Holds the abort handle of a request's background fulfilment so cancelling stops it. */
  trackFulfilment(requestId: number, controller: AbortController): void;
  releaseFulfilment(requestId: number): void;
  abortAll(): void;
}

export function createBookCancellation(deps: {
  readonly db: Database.Database;
  readonly backends: BookFulfilmentRegistry;
  readonly logger: BookCancellationLogger;
}): BookCancellation {
  const { db, backends, logger } = deps;
  const fulfilments = new Map<number, AbortController>();
  const cancelling = new Set<number>();

  /** The backend able to withdraw this hand-off upstream, or null when none can. */
  function cancellingBackend(
    handoff: BookFulfilmentHandoff,
  ): { readonly backend: BookFulfilmentBackend; readonly ref: string } | null {
    const { fulfilmentBackend, fulfilmentRef: ref } = handoff;
    if (fulfilmentBackend === null || ref === null) return null;
    const backend = backends.get(fulfilmentBackend);
    if (!backend?.cancel || !backend.isConfigured()) return null;
    if (backend.canCancelRef && !backend.canCancelRef(ref)) return null;
    return { backend, ref };
  }

  function decide(
    viewer: AuthUser,
    record: BookRequestRecord,
    handoff: BookFulfilmentHandoff | undefined,
  ): CancelDecision {
    // Home Lobby must not hide a request it cannot withdraw, pending or not. Never forwarded
    // covers a local record and a background search that can still be aborted.
    const canStop =
      handoff !== undefined &&
      (handoff.fulfilmentBackend === null ||
        fulfilments.has(record.id) ||
        cancellingBackend(handoff) !== null);
    if (!canStop) return { canCancel: false, cancelRemovesRecordOnly: false };
    return decideCancel({
      isAdmin: viewer.role === 'admin',
      isOwner: record.userId === viewer.id,
      status: requestStatusRegistry.map('books', record.status),
      backendCanStop: true,
    });
  }

  async function cancelUpstream(requestId: number, handoff: BookFulfilmentHandoff): Promise<void> {
    const target = cancellingBackend(handoff);
    if (!target) return;
    const { backend, ref } = target;
    // Backends hold one upstream request per ref: keep it while another user still waits on it.
    if (hasOtherOpenFulfilmentRef(db, backend.id, ref, requestId)) return;
    try {
      await backend.cancel?.(ref);
    } catch (err) {
      logger.warn(
        { requestId, backend: backend.id, err: redactLogError(err) },
        'Failed to cancel book request upstream; request kept',
      );
      throw new RequestCancelRefusal(
        502,
        'upstream_failed',
        `Unable to cancel the request with ${backend.label}`,
      );
    }
  }

  return {
    stamp(viewer, records) {
      const handoffs = getBookRequestFulfilments(
        db,
        records.map((r) => r.id),
      );
      return records.map((r) => ({ ...r, ...decide(viewer, r, handoffs.get(r.id)) }));
    },

    async cancel(viewer, requestId) {
      const record = getBookRequestById(db, requestId);
      // Someone else's request is reported as missing, so ids cannot be probed.
      if (!record || (viewer.role !== 'admin' && record.userId !== viewer.id)) {
        throw new RequestCancelRefusal(404, 'not_found', 'Book request not found');
      }
      const handoff = getBookRequestFulfilments(db, [requestId]).get(requestId);
      if (!handoff || !decide(viewer, record, handoff).canCancel) {
        throw new RequestCancelRefusal(403, 'forbidden', 'Not allowed to remove this request');
      }
      if (cancelling.has(requestId)) {
        throw new RequestCancelRefusal(409, 'in_progress', 'This request is already being cancelled');
      }
      cancelling.add(requestId);
      try {
        fulfilments.get(requestId)?.abort();
        await cancelUpstream(requestId, handoff);
        deleteBookRequest(db, requestId);
      } finally {
        cancelling.delete(requestId);
      }
    },

    trackFulfilment(requestId, controller) {
      fulfilments.set(requestId, controller);
    },
    releaseFulfilment(requestId) {
      fulfilments.delete(requestId);
    },
    abortAll() {
      for (const controller of fulfilments.values()) controller.abort();
      fulfilments.clear();
    },
  };
}
