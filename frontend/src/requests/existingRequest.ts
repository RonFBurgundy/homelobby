import type { RecentRequestItem, ViewerRequest } from '@homelobby/shared';

export type ExistingRequestInput = Pick<
  RecentRequestItem,
  | 'id'
  | 'sourceId'
  | 'domain'
  | 'mediaType'
  | 'externalId'
  | 'title'
  | 'status'
  | 'canCancel'
  | 'cancelRemovesRecordOnly'
  | 'createdAt'
> &
  Partial<Pick<RecentRequestItem, 'requestedBy' | 'requestedByViewer' | 'book' | 'imageUrl'>>;

/** A request row (or a request just submitted) in the shape title windows are opened with. */
export function toExistingRequest(input: ExistingRequestInput): RecentRequestItem {
  return {
    subtitle: null,
    group: null,
    ...input,
    imageUrl: input.imageUrl ?? null,
    requestedBy: input.requestedBy ?? null,
    book: input.book ?? null,
  };
}

/** The viewer's own open request, as a title detail reports it, in the shape windows are opened with. */
export function existingRequestFromViewer(
  viewer: ViewerRequest,
  title: Pick<ExistingRequestInput, 'domain' | 'mediaType' | 'externalId' | 'title'>,
): RecentRequestItem {
  return toExistingRequest({
    ...title,
    id: viewer.id,
    sourceId: viewer.sourceId,
    status: viewer.status,
    canCancel: viewer.canCancel,
    cancelRemovesRecordOnly: viewer.cancelRemovesRecordOnly,
    requestedByViewer: viewer.requestedByViewer ?? true,
    createdAt: '',
  });
}
