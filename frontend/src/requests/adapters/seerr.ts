import { useCallback, useMemo, useState } from 'react';
import {
  FEATURE_IDS,
  createDefaultRequestStatusRegistry,
  type RequestStatus,
  type SeerrRequestRecord,
} from '@homelobby/shared';
import { Film, Tv } from 'lucide-react';
import { cancelSeerrRequest, fetchSeerrRequests } from '../../services';
import {
  buildMediaReport,
  type ReportIssueDescriptor,
} from '../../components/views/issues/issuesRegistry';
import { mediaRequestRowActionTarget } from '../../actions';
import { REQUEST_PAGE_SIZE } from '../../components/views/requests/requestPaging';
import { usePagedSource, type SliceFetcher } from '../usePagedSource';
import type { RequestUiAdapter, RequestUiContext, RequestUiSource, UnifiedRequestItem } from '../types';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function mapSeerrStatus(req: SeerrRequestRecord): RequestStatus {
  return requestStatusRegistry.map('seerr', { status: req.status, mediaStatus: req.mediaStatus });
}

/**
 * Builds an issue report descriptor for a media request (including pending and processing
 * requests per audit #12) using the active media issue provider.
 */
export function seerrRequestIssueTarget(
  r: SeerrRequestRecord,
  provider: string = 'seerr',
): ReportIssueDescriptor | null {
  if (r.mediaId <= 0) return null;
  return buildMediaReport(
    provider,
    r.mediaId,
    r.title,
    r.mediaType,
    r.mediaType === 'tv' ? r.seasons.map((number) => ({ number })) : undefined,
  );
}

function useSeerrRequestItems(ctx: RequestUiContext): RequestUiSource {
  const { userId, csrfToken, runCancel, scope = 'mine' } = ctx;
  const fetchSlice = useCallback<SliceFetcher<SeerrRequestRecord>>(
    (skipPages, pageCount) =>
      fetchSeerrRequests({
        take: pageCount * REQUEST_PAGE_SIZE,
        skip: skipPages * REQUEST_PAGE_SIZE,
        scope,
      }),
    [scope],
  );
  const paged = usePagedSource<SeerrRequestRecord>(userId, fetchSlice);
  const [seasonOverrides, setSeasonOverrides] = useState<ReadonlyMap<number, readonly number[]>>(
    () => new Map<number, readonly number[]>(),
  );

  const records = paged.items;
  const items = useMemo((): readonly UnifiedRequestItem[] => {
    return records.map((r): UnifiedRequestItem => {
      const key = `media-${r.id}`;
      const onCancel = () => runCancel(key, () => cancelSeerrRequest(r.id, csrfToken ?? ''));
      return {
        key,
        adapterId: 'seerr',
        domain: 'media',
        domainLabel: r.mediaType === 'tv' ? 'TV Series' : 'Movie',
        icon: r.mediaType === 'tv' ? Tv : Film,
        title: r.title,
        subtitle: r.releaseDate ? r.releaseDate.slice(0, 4) : 'Movies & TV',
        coverUrl: r.posterUrl,
        status: mapSeerrStatus(r),
        createdAt: r.createdAt,
        sortTime: Date.parse(r.createdAt) || 0,
        requestedBy: r.requestedBy,
        ...(r.requestedByViewer !== undefined ? { requestedByViewer: r.requestedByViewer } : {}),
        canCancel: r.status === 'pending',
        seasonEdit:
          r.status === 'pending' && r.mediaType === 'tv'
            ? {
                requestId: r.id,
                mediaId: r.mediaId,
                seasons: seasonOverrides.get(r.id) ?? r.seasons,
              }
            : null,
        onSeasonsSaved: (record) => {
          setSeasonOverrides((prev) => new Map(prev).set(record.id, record.seasons));
        },
        onCancel,
        issueTarget: seerrRequestIssueTarget(r),
        groupId: null,
        groupKind: null,
        groupLabel: null,
        buildRowActionTarget: (controls) =>
          mediaRequestRowActionTarget({
            record: {
              ...r,
              seasons: [...(seasonOverrides.get(r.id) ?? r.seasons)],
            },
            canCancel: r.status === 'pending',
            cancelling: controls.cancelling,
            editing: controls.editing,
            onCancel,
            ...(controls.onToggleEdit ? { onToggleEdit: controls.onToggleEdit } : {}),
            ...(controls.onOpenDetail ? { onOpenDetail: controls.onOpenDetail } : {}),
          }),
      };
    });
  }, [records, csrfToken, runCancel, seasonOverrides]);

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

export const seerrRequestAdapter: RequestUiAdapter = {
  id: 'seerr',
  domain: 'media',
  label: 'Movies & TV',
  icon: Film,
  requiresAnyFeature: [FEATURE_IDS.moviesTv],
  order: 10,
  useItems: useSeerrRequestItems,
};
