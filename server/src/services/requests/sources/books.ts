import type Database from 'better-sqlite3';
import { createDefaultRequestStatusRegistry } from '@homelobby/shared';
import { listAllBookRequests, listBookRequestsForUser } from '../../../db/bookRequests.js';
import type { BookReconciler } from '../../bookReconcile.js';
import type { RequestSource } from '../types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function createBooksRequestSource(deps: {
  readonly db: Database.Database;
  readonly bookReconciler: BookReconciler;
}): RequestSource {
  const { db, bookReconciler } = deps;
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
      return reconciled.map((r) => ({
        id: `book:${r.id}`,
        domain: 'books',
        mediaType: r.kind === 'audiobook' ? 'audiobook' : 'book',
        externalId: r.externalId ?? r.isbn ?? String(r.id),
        title: r.title,
        subtitle: r.authors.length > 0 ? r.authors.join(', ') : null,
        imageUrl: r.coverUrl,
        status: requestStatusRegistry.map('books', r.status),
        requestedBy: allUsers ? r.username : viewer.username,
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
  };
}
