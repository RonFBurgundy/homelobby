import type { RecentRequestItem } from '@homelobby/shared';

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
