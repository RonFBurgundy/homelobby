import { useMemo, useState } from 'react';
import {
  FEATURE_IDS,
  createDefaultRequestStatusRegistry,
  type RequestStatus,
  type SeerrRequestRecord,
} from '@homelobby/shared';
import { Film, Tv } from 'lucide-react';
import { cancelSeerrRequest, fetchSeerrRequests } from '../../services';
import { buildSeerrReport, type ReportIssueDescriptor } from '../../components/views/issues/issuesRegistry';
import { REQUEST_PAGE_SIZE } from '../../components/views/requests/requestPaging';
import { usePagedSource, type SliceFetcher } from '../usePagedSource';
import type { RequestUiAdapter, RequestUiContext, RequestUiSource, UnifiedRequestItem } from '../types';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function mapSeerrStatus(req: SeerrRequestRecord): RequestStatus {
  return requestStatusRegistry.map('seerr', { status: req.status, mediaStatus: req.mediaStatus });
}

/** Builds an issue report descriptor for a Seerr request when Seerr tracks the media and it is available. */
export function seerrRequestIssueTarget(r: SeerrRequestRecord): ReportIssueDescriptor | null {
  if (r.mediaId <= 0) return null;
  if (r.mediaStatus !== 'available' && r.mediaStatus !== 'partially_available') return null;
  return buildSeerrReport(
    r.mediaId,
    r.title,
    r.mediaType,
    r.mediaType === 'tv' ? r.seasons.map((number) => ({ number })) : undefined,
  );
}

const fetchSeerrSlice: SliceFetcher<SeerrRequestRecord> = (skipPages, pageCount) =>
  fetchSeerrRequests({ take: pageCount * REQUEST_PAGE_SIZE, skip: skipPages * REQUEST_PAGE_SIZE });

function useSeerrRequestItems(ctx: RequestUiContext): RequestUiSource {
  const { userId, csrfToken, runCancel } = ctx;
  const paged = usePagedSource<SeerrRequestRecord>(userId, fetchSeerrSlice);
  const [seasonOverrides, setSeasonOverrides] = useState<ReadonlyMap<number, readonly number[]>>(
    () => new Map<number, readonly number[]>(),
  );

  const records = paged.items;
  const items = useMemo((): readonly UnifiedRequestItem[] => {
    return records.map((r): UnifiedRequestItem => {
      const key = `media-${r.id}`;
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
        onCancel: () => runCancel(key, () => cancelSeerrRequest(r.id, csrfToken ?? '')),
        issueTarget: seerrRequestIssueTarget(r),
        groupId: null,
        groupKind: null,
        groupLabel: null,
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
