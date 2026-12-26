import { Plus } from 'lucide-react';
import type { CollectionGapVolumeActionPayload } from '../targets';
import type { TitleActionAdapter, TitleActionContext, TitleActionItem, TitleActionTarget } from '../types';
import { BOOKS_QUOTA_INTEGRATION } from './books.adapter';

function isGapPayload(value: unknown): value is CollectionGapVolumeActionPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'collection-gap-volume' &&
    typeof (value as { onRequest?: unknown }).onRequest === 'function'
  );
}

/** Request action for a volume missing from a series the viewer already collects. */
export const collectionGapAdapter: TitleActionAdapter = {
  id: 'collection-gap',

  matches(target: TitleActionTarget): boolean {
    return target.kind === 'collection-gap-volume' && isGapPayload(target.payload);
  },

  resolve(target: TitleActionTarget, _ctx: TitleActionContext): readonly TitleActionItem[] {
    if (!isGapPayload(target.payload)) {
      return [];
    }
    const { busy, canRequest, contentType, onRequest } = target.payload;
    return [
      {
        id: 'request',
        label: 'Request',
        ariaLabel: `Request ${target.title}`,
        icon: Plus,
        variant: 'accent',
        busy,
        availability: canRequest
          ? { state: 'enabled' }
          : { state: 'disabled', reason: 'Requests are not available for your account' },
        surfaces: ['row-tools'],
        priority: 50,
        quota: { integration: BOOKS_QUOTA_INTEGRATION, kind: contentType },
        onRun: onRequest,
      },
    ];
  },
};

export const adapter: TitleActionAdapter = collectionGapAdapter;
