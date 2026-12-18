import { useMemo } from 'react';
import {
  FEATURE_IDS,
  createDefaultRequestStatusRegistry,
  type BookRequestRecord,
  type RequestStatus,
} from '@homelobby/shared';
import { BookOpen } from 'lucide-react';
import { deleteBookRequestById, fetchBookRequests } from '../../services';
import { REQUEST_PAGE_SIZE } from '../../components/views/requests/requestPaging';
import { bookDownloadView } from '../../components/views/requests/bookDownload';
import { buildBookReport } from '../../components/views/issues/issuesRegistry';
import { usePagedSource, type SliceFetcher } from '../usePagedSource';
import type { RequestUiAdapter, RequestUiContext, RequestUiSource, UnifiedRequestItem } from '../types';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function mapBookStatus(req: BookRequestRecord): RequestStatus {
  return requestStatusRegistry.map('books', req.status);
}

const fetchBookSlice: SliceFetcher<BookRequestRecord> = (skipPages, pageCount) =>
  fetchBookRequests({ limit: pageCount * REQUEST_PAGE_SIZE, offset: skipPages * REQUEST_PAGE_SIZE });

function useBooksRequestItems(ctx: RequestUiContext): RequestUiSource {
  const { userId, csrfToken, runCancel } = ctx;
  const paged = usePagedSource<BookRequestRecord>(userId, fetchBookSlice);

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
        canCancel: r.status === 'pending',
        onCancel: () => runCancel(key, () => deleteBookRequestById(r.id, csrfToken ?? '')),
        issueTarget: buildBookReport(
          r.kind === 'audiobook' ? 'audiobook' : 'book',
          r.externalId ?? String(r.id),
          r.title,
          r.authors[0],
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
