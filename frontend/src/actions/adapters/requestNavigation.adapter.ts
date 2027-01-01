import { ExternalLink, ListMusic, XCircle } from 'lucide-react';
import type { RecentRequestItem } from '@homelobby/shared';
import { PartialCancelError, cancelRequestItem } from '../../services';
import { CANCEL_RECORD_ONLY_NOTE, cancelSuccessMessage } from '../cancelMessages';
import { isRecordOwnedByViewer } from '../ownership';
import type { RequestItemActionPayload } from '../targets';
import type {
  TitleActionAdapter,
  TitleActionContext,
  TitleActionItem,
  TitleActionTarget,
} from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isRecentRequestItem(value: unknown): value is RecentRequestItem {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.sourceId === 'string' &&
    typeof value.domain === 'string' &&
    typeof value.mediaType === 'string' &&
    typeof value.title === 'string' &&
    typeof value.status === 'string' &&
    typeof value.createdAt === 'string'
  );
}

function isRequestWrapper(value: unknown): value is RequestItemActionPayload {
  return isRecord(value) && isRecentRequestItem(value.item);
}

/**
 * Actions for a request item of any source:
 * - `cancel-request` whenever the server says `canCancel`, through the generic registry route.
 * - `view-request` for non-media items that belong to the viewer (media items get theirs from
 *   `media.adapter.ts`), plus the group focus action (e.g. `Open playlist`) when supplied.
 */
export const requestNavigationAdapter: TitleActionAdapter = {
  id: 'request-navigation',

  matches(target: TitleActionTarget): boolean {
    return (
      target.kind === 'request' &&
      (isRequestWrapper(target.payload) || isRecentRequestItem(target.payload))
    );
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    const payload: RequestItemActionPayload | null = isRequestWrapper(target.payload)
      ? target.payload
      : isRecentRequestItem(target.payload)
        ? { item: target.payload }
        : null;
    if (payload === null) {
      return [];
    }
    const { item, onViewRequest, onOpenFocus, focusLabel } = payload;
    const items: TitleActionItem[] = [];

    if (
      item.domain !== 'media' &&
      onViewRequest !== undefined &&
      (ctx.isAdmin || isRecordOwnedByViewer(item, ctx.username))
    ) {
      items.push({
        id: 'view-request',
        label: 'View request',
        ariaLabel: 'View request',
        icon: ExternalLink,
        variant: 'accent',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 20,
        onRun: onViewRequest,
      });
    }

    if (onOpenFocus !== undefined && focusLabel !== undefined && focusLabel !== null) {
      items.push({
        id: 'open-library',
        label: focusLabel,
        ariaLabel: focusLabel,
        icon: ListMusic,
        variant: 'accent',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'consume',
        priority: 25,
        onRun: onOpenFocus,
      });
    }

    const { csrfToken } = ctx;
    if (item.canCancel && (payload.onCancelRequest !== undefined || csrfToken)) {
      items.push({
        id: 'cancel-request',
        label: 'Cancel request',
        ariaLabel: 'Cancel request',
        icon: XCircle,
        variant: 'danger',
        confirm: true,
        ...(item.cancelRemovesRecordOnly ? { description: CANCEL_RECORD_ONLY_NOTE } : {}),
        busy: Boolean(payload.cancelling),
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 50,
        onRun: async () => {
          if (payload.onCancelRequest) {
            await payload.onCancelRequest();
            return;
          }
          if (!csrfToken) return;
          try {
            await cancelRequestItem(item.sourceId, item.id, csrfToken);
          } catch (err: unknown) {
            if (err instanceof PartialCancelError) payload.onPartialCancel?.();
            throw err;
          }
          ctx.toast.success(cancelSuccessMessage(item.cancelRemovesRecordOnly));
          payload.onCancelled?.();
        },
      });
    }

    return items;
  },
};

export const adapter: TitleActionAdapter = requestNavigationAdapter;
