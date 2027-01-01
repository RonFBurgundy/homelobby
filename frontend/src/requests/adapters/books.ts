import { useCallback, useMemo } from 'react';
import {
  FEATURE_IDS,
  createDefaultRequestStatusRegistry,
  type BookRequestRecord,
  type RequestStatus,
} from '@homelobby/shared';
import { BookOpen } from 'lucide-react';
import { discoverBookRef } from '../../detail/refs';
import { deleteBookRequestById, fetchBookRequests } from '../../services';
import { REQUEST_PAGE_SIZE } from '../../components/views/requests/requestPaging';
import { bookDownloadView } from '../../components/views/requests/bookDownload';
import { buildBookReport } from '../../components/views/issues/issuesRegistry';
import { toExistingRequest } from '../existingRequest';
import { usePagedSource, type SliceFetcher } from '../usePagedSource';
import type { RequestUiAdapter, RequestUiContext, RequestUiSource, UnifiedRequestItem } from '../types';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function mapBookStatus(req: BookRequestRecord): RequestStatus {
  return requestStatusRegistry.map('books', req.status);
}

function useBooksRequestItems(ctx: RequestUiContext): RequestUiSource {
  const { userId, csrfToken, runCancel, scope = 'mine' } = ctx;
  const fetchSlice = useCallback<SliceFetcher<BookRequestRecord>>(
    (skipPages, pageCount) =>
      fetchBookRequests({
        limit: pageCount * REQUEST_PAGE_SIZE,
        offset: skipPages * REQUEST_PAGE_SIZE,
        scope,
      }),
    [scope],
  );
  const paged = usePagedSource<BookRequestRecord>(userId, fetchSlice);

  const records = paged.items;
  const items = useMemo((): readonly UnifiedRequestItem[] => {
    return records.map((r): UnifiedRequestItem => {
      const key = `books-${r.id}`;
      return {
        key,
        adapterId: 'books',
        domain: 'books',
        domainLabel: r.kind === 'audiobook' ? 'Audiobook' : 'Book',
        icon: BookOpen,
        title: r.title,
        subtitle: r.authors.length > 0 ? r.authors.join(', ') : 'Books & Audio',
        coverUrl: r.coverUrl,
        status: mapBookStatus(r),
        createdAt: r.createdAt,
        sortTime: Date.parse(r.createdAt) || 0,
        requestedBy: r.requestedBy ?? r.username ?? null,
        ...(r.requestedByViewer !== undefined ? { requestedByViewer: r.requestedByViewer } : {}),
        canCancel: r.canCancel,
        cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
        detailRef: discoverBookRef(
          {
            id: r.externalId ?? `request-${r.id}`,
            title: r.title,
            authors: r.authors,
            year: r.publishYear,
            coverUrl: r.coverUrl,
            description: null,
            rating: null,
            isbn: r.isbn,
            seriesName: null,
            seriesPosition: null,
            provider: 'openlibrary',
            genres: [],
          },
          r.kind,
        ),
        existingRequest: toExistingRequest({
          id: `book:${r.id}`,
          sourceId: 'books',
          domain: 'books',
          mediaType: r.kind === 'audiobook' ? 'audiobook' : 'book',
          externalId: r.externalId ?? r.isbn ?? String(r.id),
          title: r.title,
          imageUrl: r.coverUrl,
          status: mapBookStatus(r),
          requestedBy: r.requestedBy ?? r.username ?? null,
          ...(r.requestedByViewer !== undefined ? { requestedByViewer: r.requestedByViewer } : {}),
          canCancel: r.canCancel,
          cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
          createdAt: r.createdAt,
          book: {
            requestId: r.id,
            kind: r.kind,
            authors: [...r.authors],
            publishYear: r.publishYear,
            isbn: r.isbn,
          },
        }),
        onCancel: () =>
          runCancel(
            key,
            () => deleteBookRequestById(r.id, csrfToken ?? ''),
            r.cancelRemovesRecordOnly,
          ),
        issueTarget: buildBookReport(
          r.kind === 'audiobook' ? 'audiobook' : 'book',
          `request:${r.externalId ?? r.id}`,
          r.title,
          r.authors[0],
          r.coverUrl,
        ),
        groupId: null,
        groupKind: null,
        groupLabel: null,
        download: r.status === 'approved' ? bookDownloadView(r.download) : null,
      };
    });
  }, [records, csrfToken, runCancel]);

  return {
    items,
    loading: paged.loading,
    loadingMore: paged.loadingMore,
    error: paged.error,
    loadMoreError: paged.loadMoreError,
    hasMore: paged.hasMore,
    configured: true,
    loadMore: paged.loadMore,
    refresh: paged.reload,
  };
}

export const booksRequestAdapter: RequestUiAdapter = {
  id: 'books',
  domain: 'books',
  label: 'Books & Audio',
  icon: BookOpen,
  requiresAnyFeature: [FEATURE_IDS.books, FEATURE_IDS.audiobooks],
  order: 30,
  useItems: useBooksRequestItems,
};
