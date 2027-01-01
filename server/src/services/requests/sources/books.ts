import type Database from 'better-sqlite3';
import {
  createDefaultRequestStatusRegistry,
  isSameRequestedWork,
} from '@homelobby/shared';
import {
  countBookRequestsForUser,
  listAllBookRequests,
  listBookRequestsForUser,
  listOpenBookRequestsForUser,
} from '../../../db/bookRequests.js';
import type { BookReconciler } from '../../bookReconcile.js';
import type { BookCancellation } from '../bookCancel.js';
import { RequestCancelRefusal, type RequestSource } from '../types.js';
import { isOpenRequestStatus, pickViewerRequest } from '../viewerRequest.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();
const ITEM_ID_RE = /^book:([1-9][0-9]{0,14})$/;

/** Stored ids may carry the backend's `shelfmark:` prefix; catalogue ids do not. */
const catalogueId = (id: string): string => id.replace(/^shelfmark:/, '').trim();

export function createBooksRequestSource(deps: {
  readonly db: Database.Database;
  readonly bookReconciler: BookReconciler;
  readonly bookCancellation: BookCancellation;
}): RequestSource {
  const { db, bookReconciler, bookCancellation } = deps;
  return {
    id: 'books',
    label: 'Books',
    domain: 'books',
    featureIds: ['books', 'audiobooks'],
    itemFeatureIds: (item) => [item.mediaType === 'audiobook' ? 'audiobooks' : 'books'],
    mediaTypes: ['book', 'audiobook'],
    nativeInbox: false,
    selfNotifies: true,
    isConfigured: () => true,
    async listRecent({ viewer, allUsers, take }) {
      const raw = allUsers ? listAllBookRequests(db, take) : listBookRequestsForUser(db, viewer, take);
      const reconciled = await bookReconciler.reconcile(raw);
      return bookCancellation.stamp(viewer, reconciled).map((r) => ({
        id: `book:${r.id}`,
        domain: 'books',
        mediaType: r.kind === 'audiobook' ? 'audiobook' : 'book',
        externalId: r.externalId ?? r.isbn ?? String(r.id),
        title: r.title,
        subtitle: r.authors.length > 0 ? r.authors.join(', ') : null,
        imageUrl: r.coverUrl,
        status: requestStatusRegistry.map('books', r.status),
        requestedBy: allUsers ? r.username : viewer.username,
        requestedByViewer: r.userId === viewer.id,
        canCancel: r.canCancel,
        cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
        createdAt: r.createdAt,
        group: null,
        book: {
          requestId: r.id,
          kind: r.kind,
          authors: [...r.authors],
          publishYear: r.publishYear,
          isbn: r.isbn,
        },
      }));
    },
    async countForViewer({ viewer }) {
      return countBookRequestsForUser(db, viewer.id);
    },
    async findViewerRequest({ viewer, target }) {
      const kind = target.mediaType === 'audiobook' ? 'audiobook' : 'ebook';
      const wanted = new Set(target.externalIds.map(catalogueId));
      const wantedWork = { title: target.title ?? '', authors: target.authors ?? [] };
      const matches = listOpenBookRequestsForUser(db, viewer, kind).filter(
        (r) =>
          (r.externalId !== null && wanted.has(catalogueId(r.externalId))) ||
          isSameRequestedWork(wantedWork, r),
      );
      if (matches.length === 0) return null;
      const reconciled = await bookReconciler.reconcile(matches);
      return pickViewerRequest(
        bookCancellation
          .stamp(viewer, reconciled)
          .map((r) => ({
            id: `book:${r.id}`,
            status: requestStatusRegistry.map('books', r.status),
            canCancel: r.canCancel,
            cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
            createdAt: r.createdAt,
          }))
          .filter((r) => isOpenRequestStatus(r.status)),
      );
    },
    async cancelRequest({ viewer, itemId }) {
      const id = ITEM_ID_RE.exec(itemId)?.[1];
      if (id === undefined) {
        throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
      }
      await bookCancellation.cancel(viewer, Number(id));
    },
  };
}
