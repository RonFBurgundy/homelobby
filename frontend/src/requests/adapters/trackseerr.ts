import { useCallback, useMemo } from 'react';
import {
  FEATURE_IDS,
  createDefaultRequestStatusRegistry,
  type MusicRequestRecord,
  type RequestStatus,
} from '@homelobby/shared';
import { Disc3 } from 'lucide-react';
import { deleteMusicRequest, fetchMusicRequests } from '../../services';
import { musicRef, requestTrackRef } from '../../detail/refs';
import { toExistingRequest } from '../existingRequest';
import { REQUEST_PAGE_SIZE } from '../../components/views/requests/requestPaging';
import { buildMusicReport } from '../../components/views/issues/issuesRegistry';
import { usePagedSource, type SliceFetcher } from '../usePagedSource';
import type { RequestUiAdapter, RequestUiContext, RequestUiSource, UnifiedRequestItem } from '../types';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function mapMusicStatus(req: MusicRequestRecord): RequestStatus {
  return requestStatusRegistry.map('trackseerr', req.status);
}

function useTrackseerrRequestItems(ctx: RequestUiContext): RequestUiSource {
  const { userId, csrfToken, runCancel, scope = 'mine' } = ctx;
  const fetchSlice = useCallback<SliceFetcher<MusicRequestRecord>>(
    (skipPages, pageCount) =>
      fetchMusicRequests({
        page: skipPages + 1,
        pageSize: pageCount * REQUEST_PAGE_SIZE,
        scope,
      }),
    [scope],
  );
  const paged = usePagedSource<MusicRequestRecord>(userId, fetchSlice);

  const records = paged.items;
  const items = useMemo((): readonly UnifiedRequestItem[] => {
    return records.map((r): UnifiedRequestItem => {
      const key = `music-${r.id}`;
      const status = mapMusicStatus(r);
      const existingRequest = toExistingRequest({
        id: `music:${r.id}`,
        sourceId: 'trackseerr',
        domain: 'music',
        mediaType: r.itemType,
        externalId: r.id,
        title: r.title,
        imageUrl: r.coverUrl,
        status,
        requestedBy: r.requestedBy ?? null,
        ...(r.requestedByViewer !== undefined ? { requestedByViewer: r.requestedByViewer } : {}),
        canCancel: r.canCancel,
        cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
        createdAt: r.createdAt,
      });
      // Albums and artists open by catalogue id, never by request id; a single track has only its
      // request window.
      const detailRef =
        r.itemType === 'track'
          ? requestTrackRef(existingRequest)
          : r.foreignId
            ? musicRef(r.itemType, r.foreignId)
            : null;
      return {
        key,
        adapterId: 'trackseerr',
        domain: 'music',
        domainLabel: 'Music',
        icon: Disc3,
        title: r.title,
        subtitle: r.album ? `${r.artist} — ${r.album}` : r.artist,
        coverUrl: r.coverUrl,
        status,
        createdAt: r.createdAt,
        sortTime: Date.parse(r.createdAt) || 0,
        requestedBy: r.requestedBy ?? null,
        ...(r.requestedByViewer !== undefined ? { requestedByViewer: r.requestedByViewer } : {}),
        canCancel: r.canCancel,
        cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
        existingRequest,
        detailRef,
        onCancel: () =>
          runCancel(
            key,
            () => deleteMusicRequest(r.id, csrfToken ?? ''),
            r.cancelRemovesRecordOnly,
          ),
        cancelRequest: () => deleteMusicRequest(r.id, csrfToken ?? '').then(() => undefined),
        groupId: r.group?.id ?? null,
        groupKind: r.group?.kind ?? null,
        groupLabel: r.group?.label ?? null,
        issueTarget: buildMusicReport('request', r.id, r.title, r.artist, r.coverUrl),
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

export const trackseerrRequestAdapter: RequestUiAdapter = {
  id: 'trackseerr',
  domain: 'music',
  label: 'Music',
  icon: Disc3,
  requiresAnyFeature: [FEATURE_IDS.music],
  order: 20,
  useItems: useTrackseerrRequestItems,
};
