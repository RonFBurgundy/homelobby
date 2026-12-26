import { ExternalLink, ListMusic } from 'lucide-react';
import type { RecentRequestItem } from '@homelobby/shared';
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
 * Provides the shared `view-request` primary action for non-media `RequestDetailModal` items
 * (music playlists, single tracks, book requests, or custom integrations) when the request belongs
 * to the viewer, plus the group focus action (e.g. `Open playlist`) when supplied.
 * Media request items' `view-request` / cancel actions are handled by `media.adapter.ts`.
 */
export const requestNavigationAdapter: TitleActionAdapter = {
  id: 'request-navigation',

  matches(target: TitleActionTarget): boolean {
    return target.kind === 'request' && isRequestWrapper(target.payload);
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    if (!isRequestWrapper(target.payload)) {
      return [];
    }
    const { item, onViewRequest, onOpenFocus, focusLabel } = target.payload;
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

    return items;
  },
};

export const adapter: TitleActionAdapter = requestNavigationAdapter;
