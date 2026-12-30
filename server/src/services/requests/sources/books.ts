import type Database from 'better-sqlite3';
import { createDefaultRequestStatusRegistry } from '@homelobby/shared';
import { listAllBookRequests, listBookRequestsForUser } from '../../../db/bookRequests.js';
import type { BookReconciler } from '../../bookReconcile.js';
import type { BookCancellation } from '../bookCancel.js';
import { RequestCancelRefusal, type RequestSource } from '../types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();
const ITEM_ID_RE = /^book:([1-9][0-9]{0,14})$/;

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
    async cancelRequest({ viewer, itemId }) {
      const id = ITEM_ID_RE.exec(itemId)?.[1];
      if (id === undefined) {
        throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
      }
      await bookCancellation.cancel(viewer, Number(id));
    },
  };
}
