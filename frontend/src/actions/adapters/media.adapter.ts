import {
  Bookmark,
  BookmarkCheck,
  Check,
  Clapperboard,
  Eye,
  ExternalLink,
  ListChecks,
  Plus,
  SlidersHorizontal,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  FEATURE_IDS,
  type CreateMediaRequest,
  type MediaAvailabilityStatus,
  type RecentRequestItem,
  type SeerrMediaDetail,
  type SeerrRequestRecord,
} from '@homelobby/shared';
import { safeHref } from '../../lib';
import { seerrRef } from '../../detail';
import {
  ApiError,
  cancelRequestItem,
  cancelSeerrRequest,
  submitSeerrMediaRequest,
} from '../../services';
import { cancelRequestAction } from '../cancelAction';
import { CANCEL_RECORD_ONLY_NOTE, cancelSuccessMessage } from '../cancelMessages';
import { actionToMenuItem } from '../renderers/actionHelpers';
import { isRecordOwnedByViewer } from '../ownership';
import type {
  MediaDetailActionPayload,
  MediaRequestRowActionPayload,
  RequestItemActionPayload,
} from '../targets';
import type {
  TitleActionAdapter,
  TitleActionContext,
  TitleActionItem,
  TitleActionTarget,
} from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isMediaDetail(value: unknown): value is SeerrMediaDetail {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'number' &&
    (value.mediaType === 'movie' || value.mediaType === 'tv') &&
    typeof value.title === 'string' &&
    typeof value.status === 'string' &&
    typeof value.status4k === 'string' &&
    Array.isArray(value.seasons)
  );
}

function isMediaDetailWrapper(value: unknown): value is MediaDetailActionPayload {
  return isRecord(value) && isMediaDetail(value.detail);
}

function isSeerrRequestRecord(value: unknown): value is SeerrRequestRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'number' &&
    (value.mediaType === 'movie' || value.mediaType === 'tv') &&
    typeof value.mediaId === 'number' &&
    typeof value.title === 'string' &&
    typeof value.status === 'string' &&
    typeof value.mediaStatus === 'string' &&
    Array.isArray(value.seasons)
  );
}

function isMediaRequestRowPayload(value: unknown): value is MediaRequestRowActionPayload {
  return isRecord(value) && isSeerrRequestRecord(value.record);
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

function isRequestItemWrapper(value: unknown): value is RequestItemActionPayload {
  return isRecord(value) && isRecentRequestItem(value.item);
}

/**
 * Watchlist toggle for title windows; offered for every movie/TV title.
 */
function buildWatchlistAction(
  mediaType: 'movie' | 'tv',
  tmdbId: number,
  title: string,
  ctx: TitleActionContext,
  surfaces: TitleActionItem['surfaces'],
): TitleActionItem | null {
  const onWatchlist = ctx.watchlist.has(mediaType, tmdbId);
  return {
    id: 'save',
    label: onWatchlist ? 'On watchlist' : 'Add to watchlist',
    ariaLabel: onWatchlist ? `Remove ${title} from watchlist` : `Add ${title} to watchlist`,
    icon: onWatchlist ? BookmarkCheck : Bookmark,
    active: onWatchlist,
    busy: ctx.watchlist.isBusy(mediaType, tmdbId),
    availability: ctx.csrfToken
      ? { state: 'enabled' }
      : { state: 'disabled', reason: 'Sign in required to use the watchlist' },
    surfaces,
    group: 'tool',
    priority: 20,
    onRun: async () => {
      await ctx.watchlist.toggle(mediaType, tmdbId, title);
      ctx.toast.success(onWatchlist ? 'Removed from watchlist.' : 'Added to watchlist.');
    },
  };
}

function isRequestableStatus(status: MediaAvailabilityStatus): boolean {
  return status === 'unknown' || status === 'partially_available';
}

/** Extracts a positive numeric request ID from a `RecentRequestItem.id` like `seerr:42` or `ombi:12`. */
export function parseMediaRequestId(id: string): number | null {
  const colonIdx = id.indexOf(':');
  const raw = colonIdx >= 0 ? id.slice(colonIdx + 1) : id;
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function resolveDetailActions(
  target: TitleActionTarget,
  payload: MediaDetailActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const { detail } = payload;
  const capabilities = ctx.mediaBackend?.capabilities;
  const viewer = ctx.mediaBackend?.viewer;
  const canRequest4k =
    capabilities?.request4k === true &&
    (detail.mediaType === 'movie'
      ? viewer?.request4kMovie === true
      : viewer?.request4kTv === true);
  const supportsEditSeasons = capabilities?.editSeasons === true;
  const quotaIntegration = ctx.mediaBackend?.id ?? target.integration;
  const submitting = Boolean(payload.submitting);

  const requestableSeasons =
    detail.mediaType === 'tv'
      ? detail.seasons.filter((s) => s.seasonNumber > 0 && isRequestableStatus(s.status))
      : [];

  const buildRequestPayload = (is4k: boolean): CreateMediaRequest => ({
    mediaType: detail.mediaType,
    mediaId: detail.id,
    is4k,
  });

  const submitRequest = async (is4k: boolean): Promise<void> => {
    const input = buildRequestPayload(is4k);
    const csrfToken = ctx.csrfToken;
    if (!payload.onSubmitRequest && !csrfToken) {
      ctx.toast.error('Session CSRF token missing. Please refresh.');
      return;
    }
    try {
      const result = payload.onSubmitRequest
        ? await payload.onSubmitRequest(input)
        : csrfToken
          ? await submitSeerrMediaRequest(input, csrfToken)
          : null;
      if (result) {
        ctx.toast.success(is4k ? '4K request submitted.' : 'Request submitted.');
        void ctx.quotas.refresh();
        payload.onRequested?.(is4k);
      } else {
        ctx.toast.error('Unable to submit request. Please try again.');
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        payload.onRequested?.(is4k);
      }
      throw err;
    }
  };

  const items: TitleActionItem[] = [];

  // 1. Trailer link (Row 2 icon tool)
  const safeTrailer = detail.trailerUrl ? safeHref(detail.trailerUrl) : undefined;
  if (safeTrailer !== undefined) {
    items.push({
      id: 'trailer',
      label: 'Watch trailer',
      ariaLabel: 'Watch trailer',
      icon: Clapperboard,
      variant: 'accent',
      availability: { state: 'enabled' },
      surfaces: ['window'],
      group: 'tool',
      priority: 20,
      href: safeTrailer,
      external: true,
    });
  }

  // Request-group actions collapse into ONE split button in Row 1.
  const existing = payload.existingRequest;
  const existingRequestId = existing ? parseMediaRequestId(existing.id) : null;
  const isOwnExisting =
    existing !== undefined && isRecordOwnedByViewer(existing, ctx.username);
  const isOwnPending = isOwnExisting && existing.status === 'pending' && existingRequestId !== null;
  const isTvWithSeasons = detail.mediaType === 'tv' && detail.seasons.length > 0;
  const stdRequestable = isTvWithSeasons
    ? requestableSeasons.length > 0
    : isRequestableStatus(detail.status);
  const fourKRequestable = canRequest4k && isRequestableStatus(detail.status4k);

  // Offered from the server's `canCancel` alone, whoever made the request and whatever its state.
  const cancelItem: TitleActionItem | null =
    existing !== undefined &&
    existing.canCancel &&
    (payload.onCancelRequest !== undefined || ctx.csrfToken)
      ? cancelRequestAction({
          key: 'cancel-request',
          label: 'Cancel request',
          recordOnly: existing.cancelRemovesRecordOnly,
          busy: Boolean(payload.cancelling),
          onRun: async () => {
            if (payload.onCancelRequest) {
              await payload.onCancelRequest();
              return;
            }
            if (!ctx.csrfToken) return;
            await cancelRequestItem(existing.sourceId, existing.id, ctx.csrfToken);
            ctx.toast.success(cancelSuccessMessage(existing.cancelRemovesRecordOnly));
          },
        })
      : null;

  // The server only lets the requester edit the seasons of their own pending request.
  const editSeasonsItem: TitleActionItem | null =
    supportsEditSeasons &&
    detail.mediaType === 'tv' &&
    payload.onEditSeasons !== undefined &&
    existing?.requestedByViewer === true &&
    existing.status === 'pending'
      ? {
          id: 'edit-seasons',
          label: 'Edit seasons',
          ariaLabel: 'Edit seasons',
          icon: ListChecks,
          variant: 'default',
          active: Boolean(payload.editingSeasons),
          availability: { state: 'enabled' },
          surfaces: ['window'],
          group: 'request',
          priority: 25,
          onRun: payload.onEditSeasons,
        }
      : null;

  // Right after requesting, the key stays a disabled "Requested" (the request contract) with cancel in
  // its menu; a show with unrequested seasons keeps "Request…" alongside cancel and edit.
  if (
    isOwnPending &&
    !payload.justRequested &&
    !(isTvWithSeasons && stdRequestable)
  ) {
    // Pending request belonging to the viewer: default becomes 'Requested' state with menu options.
    items.push({
      id: 'request',
      label: 'Requested',
      ariaLabel: 'Requested',
      icon: Check,
      variant: 'accent',
      active: true,
      availability: { state: 'enabled' },
      surfaces: ['window'],
      group: 'request',
      priority: 10,
    });

    if (payload.onViewRequest !== undefined) {
      items.push({
        id: 'view-request',
        label: 'View request',
        ariaLabel: 'View request',
        icon: ExternalLink,
        variant: 'default',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 20,
        onRun: payload.onViewRequest,
      });
    }

    if (editSeasonsItem !== null) {
      items.push(editSeasonsItem);
    }

    if (fourKRequestable) {
      items.push({
        id: 'request-4k',
        label: submitting ? 'Submitting…' : 'Request in 4K',
        ariaLabel: 'Request in 4K',
        icon: Sparkles,
        variant: 'default',
        busy: submitting,
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 30,
        onRun: () => submitRequest(true),
      });
    }

    if (cancelItem !== null) {
      items.push(cancelItem);
    }
  } else if (isTvWithSeasons) {
    // TV titles with seasons always go through the inline season picker (no one-click whole-series or separate 4K button).
    const hasPendingSeason = detail.seasons.some(
      (s) => s.seasonNumber > 0 && s.status === 'pending',
    );
    if (stdRequestable || fourKRequestable) {
      items.push({
        id: 'request',
        label: 'Request\u2026',
        ariaLabel: 'Request\u2026',
        icon: Plus,
        variant: 'accent',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 10,
        quota: { integration: quotaIntegration, kind: detail.mediaType },
        ...(payload.requestPanelId !== undefined
          ? {
              ariaControls: payload.requestPanelId,
              ariaExpanded: Boolean(payload.seasonPickerOpen),
            }
          : {}),
        ...(payload.requestButtonRef !== undefined
          ? { buttonRef: payload.requestButtonRef }
          : {}),
        ...(payload.onChooseSeasons ? { onRun: payload.onChooseSeasons } : {}),
      });
    }

    // View request (when this request belongs to the viewer or viewer is an admin)
    const canViewRequest =
      payload.onViewRequest !== undefined &&
      (existing === undefined ? ctx.username !== null : ctx.isAdmin || isOwnExisting);
    const manageItems = [editSeasonsItem, cancelItem].filter(
      (entry): entry is TitleActionItem => entry !== null,
    );

    if (!stdRequestable && !fourKRequestable && hasPendingSeason) {
      // With no other key to lead the button, manage actions sit in the "Requested" key's menu.
      const menuItems = canViewRequest
        ? []
        : manageItems.map((entry) => actionToMenuItem(entry, ctx));
      items.push({
        id: 'request',
        label: 'Requested',
        ariaLabel: 'Requested',
        icon: Check,
        variant: 'accent',
        active: true,
        availability: { state: 'disabled', reason: 'Already requested' },
        surfaces: ['window'],
        group: 'request',
        priority: 10,
        ...(menuItems.length > 0 ? { menuItems } : {}),
      });
      if (canViewRequest) {
        items.push(...manageItems);
      }
    } else {
      items.push(...manageItems);
    }

    if (canViewRequest && payload.onViewRequest !== undefined) {
      items.push({
        id: 'view-request',
        label: 'View request',
        ariaLabel: 'View request',
        icon: ExternalLink,
        variant: !stdRequestable && !fourKRequestable ? 'accent' : 'default',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 40,
        onRun: payload.onViewRequest,
      });
    }
  } else {
    const stdPending = detail.status === 'pending';
    const fourKPending = canRequest4k && detail.status4k === 'pending';
    const canViewRequest =
      payload.onViewRequest !== undefined &&
      (existing === undefined ? ctx.username !== null : ctx.isAdmin || isOwnExisting);

    const request4kItem: TitleActionItem | null = fourKRequestable
      ? {
          id: 'request-4k',
          label: submitting ? 'Submitting\u2026' : 'Request in 4K',
          ariaLabel: 'Request in 4K',
          icon: Sparkles,
          variant: stdRequestable ? 'default' : 'accent',
          busy: submitting,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          group: 'request',
          priority: 20,
          ...(stdRequestable
            ? {}
            : { quota: { integration: quotaIntegration, kind: detail.mediaType } }),
          ...(!stdRequestable && payload.requestButtonRef !== undefined
            ? { buttonRef: payload.requestButtonRef }
            : {}),
          onRun: () => submitRequest(true),
        }
      : null;

    const optionsItem: TitleActionItem | null =
      (stdRequestable || fourKRequestable) && payload.onChooseOptions !== undefined
        ? {
            id: 'request-options',
            label: 'Advanced options\u2026',
            ariaLabel: 'Advanced request options',
            icon: SlidersHorizontal,
            variant: 'default',
            active: Boolean(payload.requestOptionsOpen),
            availability: { state: 'enabled' },
            surfaces: ['window'],
            group: 'request',
            priority: 25,
            onRun: payload.onChooseOptions,
          }
        : null;

    const viewRequestItem: TitleActionItem | null =
      canViewRequest && payload.onViewRequest !== undefined
        ? {
            id: 'view-request',
            label: 'View request',
            ariaLabel: 'View request',
            icon: ExternalLink,
            variant: !stdRequestable && !fourKRequestable ? 'accent' : 'default',
            availability: { state: 'enabled' },
            surfaces: ['window'],
            group: 'request',
            priority: 40,
            onRun: payload.onViewRequest,
          }
        : null;

    if (stdPending) {
      // Standard title already requested: keep primary Requested key disabled while leaving 4K/options in the menu.
      // Cancel stays in the menu so the primary key keeps reading "Requested".
      const menuActions = [request4kItem, optionsItem, viewRequestItem, cancelItem].filter(
        (entry): entry is TitleActionItem => entry !== null,
      );
      const menuItems = menuActions.map((entry) => actionToMenuItem(entry, ctx));
      items.push({
        id: 'request',
        label: 'Requested',
        ariaLabel: 'Requested',
        icon: Check,
        variant: 'accent',
        active: true,
        availability: { state: 'disabled', reason: 'Already requested' },
        surfaces: ['window'],
        group: 'request',
        priority: 10,
        ...(menuItems.length > 0 ? { menuItems } : {}),
      });
    } else {
      // 2. Standard request option for movies / seasonless TV (omitted when already available or non-requestable)
      if (stdRequestable) {
        const stdLabel = detail.mediaType === 'tv' ? 'Request series' : 'Request';

        items.push({
          id: 'request',
          label: submitting ? 'Submitting\u2026' : stdLabel,
          ariaLabel: detail.mediaType === 'movie' ? 'Request movie' : stdLabel,
          icon: Plus,
          variant: 'accent',
          busy: submitting,
          availability: { state: 'enabled' },
          surfaces: ['window'],
          group: 'request',
          priority: 10,
          quota: { integration: quotaIntegration, kind: detail.mediaType },
          ...(payload.requestButtonRef !== undefined
            ? { buttonRef: payload.requestButtonRef }
            : {}),
          onRun: () => submitRequest(false),
        });
      }

      // 3. 4K request option (only when backend supports 4K and 4K is still requestable or pending standalone)
      if (request4kItem !== null) {
        items.push(request4kItem);
      } else if (!stdRequestable && fourKPending) {
        items.push({
          id: 'request-4k',
          label: '4K requested',
          ariaLabel: '4K requested',
          icon: Check,
          variant: 'accent',
          active: true,
          availability: { state: 'disabled', reason: '4K already requested' },
          surfaces: ['window'],
          group: 'request',
          priority: 20,
        });
      }

      // 3b. Seerr-style advanced options panel trigger (only when caller supplies onChooseOptions for advanced viewers)
      if (optionsItem !== null) {
        items.push(optionsItem);
      }

      // 4. View request (when this request belongs to the viewer or viewer is an admin)
      if (viewRequestItem !== null) {
        items.push(viewRequestItem);
      }
      if (cancelItem !== null) {
        items.push(cancelItem);
      }
    }
  }

  // 5. Watchlist toggle (Row 2 icon key).
  const watchlist = buildWatchlistAction(
    detail.mediaType,
    detail.id,
    detail.title,
    ctx,
    ['window'],
  );
  if (watchlist !== null) {
    items.push(watchlist);
  }

  return items;
}

function resolveMediaRequestRowActions(
  target: TitleActionTarget,
  payload: MediaRequestRowActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const { record } = payload;
  const capabilities = ctx.mediaBackend?.capabilities;
  const supportsEditSeasons = capabilities?.editSeasons === true;
  const items: TitleActionItem[] = [];

  // 1. View title -> opens detail window
  const detailRef = target.detailRef ?? (record.mediaId > 0 ? seerrRef(record.mediaType, record.mediaId) : null);
  if (detailRef !== null) {
    items.push({
      id: 'open-detail',
      label: 'View title',
      ariaLabel: 'View title',
      icon: Eye,
      variant: 'default',
      availability: { state: 'enabled' },
      surfaces: ['row-tools'],
      priority: 10,
      onRun: () => {
        if (payload.onOpenDetail) {
          payload.onOpenDetail(detailRef);
        } else {
          ctx.openDetail(detailRef);
        }
      },
    });
  }

  // 2. Edit seasons (only when backend declares capabilities.editSeasons and request is pending TV)
  if (
    supportsEditSeasons &&
    record.requestedByViewer === true &&
    record.status === 'pending' &&
    record.mediaType === 'tv' &&
    payload.onToggleEdit !== undefined
  ) {
    items.push({
      id: 'edit-seasons',
      label: 'Edit seasons',
      ariaLabel: 'Edit seasons',
      icon: ListChecks,
      variant: 'default',
      active: Boolean(payload.editing),
      availability: { state: 'enabled' },
      surfaces: ['row-tools'],
      priority: 80,
      onRun: payload.onToggleEdit,
    });
  }

  // 3. Cancel request (server-computed capability only)
  if (
    (payload.canCancel ?? record.canCancel) &&
    (payload.onCancel !== undefined || ctx.csrfToken)
  ) {
    items.push({
      id: 'cancel-request',
      label: 'Cancel',
      ariaLabel: 'Cancel',
      icon: XCircle,
      variant: 'danger',
      confirm: true,
      ...(record.cancelRemovesRecordOnly ? { description: CANCEL_RECORD_ONLY_NOTE } : {}),
      busy: Boolean(payload.cancelling),
      availability: { state: 'enabled' },
      surfaces: ['row-tools'],
      priority: 100,
      onRun: async () => {
        if (payload.onCancel) {
          await payload.onCancel();
          return;
        }
        if (!ctx.csrfToken) return;
        await cancelSeerrRequest(record.id, ctx.csrfToken);
        ctx.toast.success(cancelSuccessMessage(record.cancelRemovesRecordOnly));
      },
    });
  }

  return items;
}

function resolveMediaRecentRequestActions(
  payload: RequestItemActionPayload,
  ctx: TitleActionContext,
): readonly TitleActionItem[] {
  const { item } = payload;
  const isOwn = isRecordOwnedByViewer(item, ctx.username);
  if (!isOwn && !ctx.isAdmin) {
    return [];
  }
  const capabilities = ctx.mediaBackend?.capabilities;
  const supportsEditSeasons = capabilities?.editSeasons === true;
  const requestId = parseMediaRequestId(item.id);
  const items: TitleActionItem[] = [];

  if (isOwn && item.status === 'pending' && requestId !== null) {
    items.push({
      id: 'request',
      label: 'Requested',
      ariaLabel: 'Requested',
      icon: Check,
      variant: 'accent',
      active: true,
      availability: { state: 'enabled' },
      surfaces: ['window'],
      group: 'request',
      priority: 10,
    });

    if (payload.onViewRequest !== undefined) {
      items.push({
        id: 'view-request',
        label: 'View request',
        ariaLabel: 'View request',
        icon: ExternalLink,
        variant: 'default',
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 20,
        onRun: payload.onViewRequest,
      });
    }

    if (
      supportsEditSeasons &&
      item.requestedByViewer === true &&
      item.mediaType === 'tv' &&
      payload.onEditSeasons !== undefined
    ) {
      items.push({
        id: 'edit-seasons',
        label: 'Edit seasons',
        ariaLabel: 'Edit seasons',
        icon: ListChecks,
        variant: 'default',
        active: Boolean(payload.editingSeasons),
        availability: { state: 'enabled' },
        surfaces: ['window'],
        group: 'request',
        priority: 25,
        onRun: payload.onEditSeasons,
      });
    }

    return items;
  }

  if (payload.onViewRequest !== undefined) {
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
      onRun: payload.onViewRequest,
    });
  }

  return items;
}

/**
 * Capability-driven title action adapter for Movies & TV backends (Seerr, Ombi, or any
 * registered media backend). Never branches on integration name — reads `ctx.mediaBackend.capabilities`.
 */
export const mediaAdapter: TitleActionAdapter = {
  id: 'media',
  requiresAnyFeature: [FEATURE_IDS.moviesTv],

  matches(target: TitleActionTarget): boolean {
    if (isMediaDetailWrapper(target.payload) || isMediaDetail(target.payload)) {
      return true;
    }
    if (target.kind === 'media-request' && isMediaRequestRowPayload(target.payload)) {
      return true;
    }
    if (target.kind === 'request') {
      const item = isRequestItemWrapper(target.payload)
        ? target.payload.item
        : isRecentRequestItem(target.payload)
          ? target.payload
          : null;
      if (item !== null && item.domain === 'media') {
        return true;
      }
    }
    return false;
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    if (isMediaDetailWrapper(target.payload)) {
      return resolveDetailActions(target, target.payload, ctx);
    }
    if (isMediaDetail(target.payload)) {
      return resolveDetailActions(target, { detail: target.payload }, ctx);
    }
    if (target.kind === 'media-request' && isMediaRequestRowPayload(target.payload)) {
      return resolveMediaRequestRowActions(target, target.payload, ctx);
    }
    if (target.kind === 'request') {
      if (isRequestItemWrapper(target.payload) && target.payload.item.domain === 'media') {
        return resolveMediaRecentRequestActions(target.payload, ctx);
      }
      if (isRecentRequestItem(target.payload) && target.payload.domain === 'media') {
        return resolveMediaRecentRequestActions({ item: target.payload }, ctx);
      }
    }
    return [];
  },
};

export const adapter: TitleActionAdapter = mediaAdapter;
