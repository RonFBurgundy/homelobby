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
  hasFulfilmentRef,
  hasOtherOpenFulfilmentRef,
  type BookFulfilmentHandoff,
} from '../../db/bookRequests.js';
import type {
  BookFulfilmentBackend,
  BookFulfilmentRegistry,
  BookFulfilmentSubmitResult,
} from '../bookFulfilment/types.js';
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
  /**
   * Submits to a backend and picks the ref to store. An upstream cancel of that ref running during
   * the submit is waited for and the submit repeated, so the new row does not wait on a deleted
   * request. A ref that existed upstream without any Home Lobby row is marked as not ours.
   * The caller must insert the row before yielding.
   */
  submit(
    backend: BookFulfilmentBackend,
    send: () => Promise<BookFulfilmentSubmitResult>,
  ): Promise<BookFulfilmentSubmitResult>;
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
  /** One set per submit in flight, collecting the upstream cancels that overlap it. */
  const submitWatchers = new Set<Map<string, Promise<void>>>();
  const upstreamCancels = new Map<string, Promise<void>>();
  const refKey = (backendId: string, ref: string): string => `${backendId}\n${ref}`;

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

  /** True when the upstream request is not Home Lobby's to withdraw. */
  function isUnowned({ fulfilmentBackend, fulfilmentRef }: BookFulfilmentHandoff): boolean {
    if (fulfilmentBackend === null || fulfilmentRef === null) return false;
    return backends.get(fulfilmentBackend)?.unownedRefs?.is(fulfilmentRef) === true;
  }

  function decide(
    viewer: AuthUser,
    record: BookRequestRecord,
    handoff: BookFulfilmentHandoff | undefined,
  ): CancelDecision {
    // Home Lobby must not hide a request it cannot withdraw, pending or not. Never forwarded
    // covers a local record and a background search that can still be aborted.
    // Past pending with no recorded backend may be a hand-off made before backends were recorded.
    const canStop =
      handoff !== undefined &&
      (handoff.fulfilmentBackend === null
        ? record.status === 'pending' || !backends.list().some((b) => b.isConfigured())
        : fulfilments.has(record.id) || isUnowned(handoff) || cancellingBackend(handoff) !== null);
    if (!canStop) return { canCancel: false, cancelRemovesRecordOnly: false };
    return decideCancel({
      isAdmin: viewer.role === 'admin',
      isOwner: record.userId === viewer.id,
      status: requestStatusRegistry.map('books', record.status),
      backendCanStop: true,
    });
  }

  async function cancelUpstream(requestId: number, handoff: BookFulfilmentHandoff): Promise<void> {
    if (isUnowned(handoff)) return;
    const target = cancellingBackend(handoff);
    if (!target) return;
    const { backend, ref } = target;
    // Backends hold one upstream request per ref: keep it while another user still waits on it.
    const refs = backend.unownedRefs ? [ref, backend.unownedRefs.mark(ref)] : [ref];
    if (refs.some((r) => hasOtherOpenFulfilmentRef(db, backend.id, r, requestId))) return;
    const key = refKey(backend.id, ref);
    const upstream = Promise.resolve(backend.cancel?.(ref));
    // Waiting submits only need to know the cancel is over; its failure is handled below.
    const settled = upstream.then(
      () => undefined,
      () => undefined,
    );
    upstreamCancels.set(key, settled);
    for (const watcher of submitWatchers) watcher.set(key, settled);
    try {
      await upstream;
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
    } finally {
      upstreamCancels.delete(key);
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
        // The reconciler or a watcher may have moved the row while upstream was answering.
        if (!deleteBookRequest(db, requestId, record.status) && getBookRequestById(db, requestId)) {
          throw new RequestCancelRefusal(
            409,
            'changed',
            'This request changed while it was being cancelled',
          );
        }
      } finally {
        cancelling.delete(requestId);
      }
    },

    async submit(backend, send) {
      const overlapping = new Map(upstreamCancels);
      submitWatchers.add(overlapping);
      try {
        let result = await send();
        // A repeat can itself overlap a later cancel; each pass consumes the one it waited for.
        for (;;) {
          if (result.ref === null) return result;
          const key = refKey(backend.id, result.ref);
          const cancel = overlapping.get(key);
          if (!cancel) break;
          overlapping.delete(key);
          await cancel;
          result = await send();
        }
        const { ref, preexisting } = result;
        if (ref === null || preexisting !== true || !backend.unownedRefs) return result;
        return hasFulfilmentRef(db, backend.id, ref)
          ? result
          : { ...result, ref: backend.unownedRefs.mark(ref) };
      } finally {
        submitWatchers.delete(overlapping);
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
