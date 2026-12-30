import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Film, Loader2, Star, Tv, User } from 'lucide-react';
import type {
  CreateMediaRequest,
  CreateMediaRequestResponse,
  MediaAvailabilityStatus,
  MediaRequestOptions,
  RecentRequestItem,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrSeasonInfo,
} from '@homelobby/shared';
import {
  buildAdvancedRequestPayload,
  hasAdvancedOptions,
} from './SeerrAdvancedOptionsSection';
import { SeerrMovieRequestPanel } from './SeerrMovieRequestPanel';
import { SeerrCollectionSection } from './SeerrPersonCollection';
import { SeerrSeasonEditor } from './SeerrSeasonEditor';
import {
  SeerrSeasonPicker,
  filterValidSelection,
  getSelectableSeasonNumbers,
  isSeasonStandardRequestable,
  toggleSeasonInSelection,
} from './SeerrSeasonPicker';
import { MediaPosterCard } from '../../media';
import { Modal, StatusChip, useToast, type StatusTone } from '../../ui';
import {
  TitleToolRow,
  parseMediaRequestId,
  seerrMediaActionTarget,
  useMediaBackend,
  useOpenTitleDetail,
  useQuotaLookup,
  useRequestCancel,
} from '../../../actions';
import { personRef } from '../../../detail';
import { useMediaRequestOptions } from '../../../hooks';
import { keepInView, revealElementInView } from '../../../lib';
import {
  existingRequestFromViewer,
  toExistingRequest,
} from '../../../requests/existingRequest';
import { ApiError } from '../../../services';

export interface SeerrMediaDetailModalProps {
  readonly open: boolean;
  readonly detail: SeerrMediaDetail | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly submitting: boolean;
  readonly csrfToken?: string | null;
  readonly existingRequest?: RecentRequestItem;
  readonly onClose: () => void;
  readonly onSubmitRequest: (
    input: CreateMediaRequest,
  ) => Promise<CreateMediaRequestResponse | null>;
  readonly onRequestCancelled?: () => void;
  readonly onSelectRecommendation?: (item: SeerrMediaItem) => void;
  readonly onOpenPerson?: (personId: number) => void;
  /** Called after an issue was submitted through the shared report modal. */
  readonly onIssueReported?: () => void;
  /** When set, a secondary "View in Requests" action is shown (opened from a Recently Requested card). */
  readonly onViewRequest?: () => void;
  /** Optional pre-resolved request options (primarily for isolated tests). */
  readonly initialRequestOptions?: MediaRequestOptions | null;
  /** Optional initial open state for the inline TV season picker (primarily for tests). */
  readonly initialSeasonPickerOpen?: boolean;
  /** Optional initial open state for the inline movie options panel (primarily for tests). */
  readonly initialMovieOptionsOpen?: boolean;
}

export interface FocusableElement {
  focus(options?: FocusOptions): void;
}

/** Closes the inline request panel and restores focus to the Request button without scrolling. */
export function closeInlineRequestPanel(
  closeState: () => void,
  returnFocusTo: FocusableElement | null | undefined,
): void {
  closeState();
  returnFocusTo?.focus({ preventScroll: true });
}

/** Handles Escape inside the inline request panel so it closes the panel instead of the modal. */
export function handleInlineRequestPanelEscape(
  event: { readonly key: string; preventDefault(): void; stopPropagation(): void },
  closeState: () => void,
  returnFocusTo: FocusableElement | null | undefined,
): boolean {
  if (event.key !== 'Escape') {
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  closeInlineRequestPanel(closeState, returnFocusTo);
  return true;
}

function getAvailabilityBadge(status: MediaAvailabilityStatus): {
  readonly label: string;
  readonly className: string;
  readonly requestable: boolean;
} {
  switch (status) {
    case 'available':
      return {
        label: 'Available',
        className: 'border-status-success/60 bg-obsidian/90 text-status-success backdrop-blur-sm',
        requestable: false,
      };
    case 'partially_available':
      return {
        label: 'Partial',
        className: 'border-amber/60 bg-obsidian/90 text-amber backdrop-blur-sm',
        requestable: true,
      };
    case 'processing':
      return {
        label: 'Processing',
        className: 'border-status-info/60 bg-obsidian/90 text-status-info backdrop-blur-sm',
        requestable: false,
      };
    case 'pending':
      return {
        label: 'Requested',
        className: 'border-amber/60 bg-obsidian/90 text-amber backdrop-blur-sm',
        requestable: false,
      };
    default:
      return {
        label: 'Not requested',
        className: 'border-line bg-obsidian/90 text-ink-secondary backdrop-blur-sm',
        requestable: true,
      };
  }
}

function seasonSummaryChip(season: SeerrSeasonInfo): {
  readonly tone: StatusTone;
  readonly label: string;
  readonly title: string;
} {
  const epText = `${season.episodeCount} ${season.episodeCount === 1 ? 'ep' : 'eps'}`;
  switch (season.status) {
    case 'available':
      return {
        tone: 'success',
        label: `S${season.seasonNumber} \u2713`,
        title: `${season.name} \u00b7 Available (${epText})`,
      };
    case 'partially_available':
      return {
        tone: 'attention',
        label: `S${season.seasonNumber} partial`,
        title: `${season.name} \u00b7 Partial (${epText})`,
      };
    case 'processing':
      return {
        tone: 'info',
        label: `S${season.seasonNumber} processing`,
        title: `${season.name} \u00b7 Processing (${epText})`,
      };
    case 'pending':
      return {
        tone: 'attention',
        label: `S${season.seasonNumber} requested`,
        title: `${season.name} \u00b7 Requested (${epText})`,
      };
    default:
      return {
        tone: 'neutral',
        label: `S${season.seasonNumber} \u2014`,
        title: `${season.name} \u00b7 Not requested (${epText})`,
      };
  }
}

function formatYear(dateStr: string | null): string | null {
  if (!dateStr) {
    return null;
  }
  const match = /^(\d{4})/.exec(dateStr);
  return match?.[1] ?? null;
}

function formatRuntime(minutes: number | null): string | null {
  if (!minutes || minutes <= 0) {
    return null;
  }
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) {
    return `${mins}m`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function SeerrMediaDetailModal({
  open,
  detail,
  loading,
  error,
  submitting,
  csrfToken = null,
  existingRequest: openedRequest,
  onClose,
  onSubmitRequest,
  onRequestCancelled,
  onSelectRecommendation,
  onOpenPerson,
  onIssueReported,
  onViewRequest,
  initialRequestOptions,
  initialSeasonPickerOpen = false,
  initialMovieOptionsOpen = false,
}: SeerrMediaDetailModalProps): JSX.Element | null {
  const toast = useToast();
  const quotas = useQuotaLookup();
  const mediaBackend = useMediaBackend();
  const openTitleDetail = useOpenTitleDetail();
  const requestPanelId = useId();
  const requestPanelHeadingId = useId();
  const [selectedSeasons, setSelectedSeasons] = useState<number[]>([]);
  const [request4k, setRequest4k] = useState<boolean>(false);
  const [seasonPickerOpen, setSeasonPickerOpen] = useState<boolean>(initialSeasonPickerOpen);
  const [movieOptionsOpen, setMovieOptionsOpen] = useState<boolean>(initialMovieOptionsOpen);
  const [requestedSeasonOverrides, setRequestedSeasonOverrides] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [requestedMovieOverrides, setRequestedMovieOverrides] = useState<{
    readonly standard: boolean;
    readonly fourK: boolean;
  }>({ standard: false, fourK: false });
  // Requests made from this window, newest first; only ones the viewer can still cancel.
  const [submittedRequests, setSubmittedRequests] = useState<readonly RecentRequestItem[]>([]);
  const { isCancelled, controlFor, reset: resetCancelled } = useRequestCancel(csrfToken);
  // Without a request from the opener (Discover, Search), the title detail says what the viewer has open.
  const viewerRequest = useMemo(
    () =>
      detail?.viewerRequest
        ? existingRequestFromViewer(detail.viewerRequest, {
            domain: 'media',
            mediaType: detail.mediaType,
            externalId: String(detail.id),
            title: detail.title,
          })
        : undefined,
    [detail],
  );
  const knownRequest = openedRequest ?? viewerRequest;
  const existingRequest = [
    ...submittedRequests,
    ...(knownRequest ? [knownRequest] : []),
    // An opened request cancelled here can leave another open one (HD and 4K).
    ...(openedRequest && viewerRequest ? [viewerRequest] : []),
  ].find((request) => !isCancelled(request));
  const [editingSeasons, setEditingSeasons] = useState<boolean>(false);
  const [localSubmitting, setLocalSubmitting] = useState<boolean>(false);
  const effectiveSubmitting = submitting || localSubmitting;
  const requestButtonRef = useRef<HTMLButtonElement | null>(null);
  const panelHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);

  const effectiveDetail = useMemo<SeerrMediaDetail | null>(() => {
    if (!detail) {
      return null;
    }
    if (detail.mediaType === 'tv') {
      if (requestedSeasonOverrides.size === 0) {
        return detail;
      }
      return {
        ...detail,
        seasons: detail.seasons.map((season) =>
          requestedSeasonOverrides.has(season.seasonNumber) &&
          isSeasonStandardRequestable(season.status)
            ? { ...season, status: 'pending' as const }
            : season,
        ),
      };
    }
    if (!requestedMovieOverrides.standard && !requestedMovieOverrides.fourK) {
      return detail;
    }
    const nextStatus =
      requestedMovieOverrides.standard &&
      (detail.status === 'unknown' || detail.status === 'partially_available')
        ? ('pending' as const)
        : detail.status;
    const nextStatus4k =
      requestedMovieOverrides.fourK &&
      (detail.status4k === 'unknown' || detail.status4k === 'partially_available')
        ? ('pending' as const)
        : detail.status4k;
    if (nextStatus === detail.status && nextStatus4k === detail.status4k) {
      return detail;
    }
    return {
      ...detail,
      status: nextStatus,
      status4k: nextStatus4k,
    };
  }, [detail, requestedSeasonOverrides, requestedMovieOverrides]);

  const supports4kTv =
    mediaBackend?.capabilities.request4k === true &&
    mediaBackend.viewer.request4kTv === true;
  const supports4kMovie =
    mediaBackend?.capabilities.request4k === true &&
    mediaBackend.viewer.request4kMovie === true;
  const quotaIntegration = mediaBackend?.id ?? 'seerr';
  const tvQuotaEntry = quotas.get(quotaIntegration, 'tv');
  const quotaLeft =
    tvQuotaEntry !== null && tvQuotaEntry.bucket.limit !== null
      ? (tvQuotaEntry.bucket.remaining ??
        Math.max(0, tvQuotaEntry.bucket.limit - tvQuotaEntry.bucket.used))
      : null;
  const movieQuotaEntry = quotas.get(quotaIntegration, 'movie');
  const movieQuotaLeft =
    movieQuotaEntry !== null && movieQuotaEntry.bucket.limit !== null
      ? (movieQuotaEntry.bucket.remaining ??
        Math.max(0, movieQuotaEntry.bucket.limit - movieQuotaEntry.bucket.used))
      : null;

  const shouldLoadRequestOptions = open && effectiveDetail !== null && mediaBackend !== null;
  const requestOpts = useMediaRequestOptions({
    enabled: shouldLoadRequestOptions,
    mediaType: effectiveDetail?.mediaType ?? null,
    tmdbId: effectiveDetail?.id ?? null,
    ...(initialRequestOptions !== undefined ? { initialOptions: initialRequestOptions } : {}),
  });
  const canUseAdvancedOptions = hasAdvancedOptions(requestOpts.options);

  const requestableSeasons = useMemo(() => {
    if (!effectiveDetail || effectiveDetail.mediaType !== 'tv') {
      return [];
    }
    return effectiveDetail.seasons.filter(
      (season) => season.seasonNumber > 0 && isSeasonStandardRequestable(season.status),
    );
  }, [effectiveDetail]);

  const pendingSeasonNumbers = useMemo(() => {
    if (!effectiveDetail || effectiveDetail.mediaType !== 'tv') {
      return [];
    }
    return effectiveDetail.seasons
      .filter((season) => season.seasonNumber > 0 && season.status === 'pending')
      .map((season) => season.seasonNumber);
  }, [effectiveDetail]);

  const existingRequestId = useMemo(
    () => (existingRequest ? parseMediaRequestId(existingRequest.id) : null),
    [existingRequest],
  );

  const isTvMedia = effectiveDetail?.mediaType === 'tv' && effectiveDetail.seasons.length > 0;
  const inlinePanelMode: 'tv' | 'movie' | null =
    seasonPickerOpen && isTvMedia
      ? 'tv'
      : effectiveDetail?.mediaType === 'movie' && movieOptionsOpen && canUseAdvancedOptions
        ? 'movie'
        : null;

  useEffect(() => {
    if (!open) {
      return;
    }
    setSelectedSeasons([]);
    setRequest4k(false);
    setSeasonPickerOpen(initialSeasonPickerOpen);
    setMovieOptionsOpen(initialMovieOptionsOpen);
    setRequestedSeasonOverrides(new Set());
    setRequestedMovieOverrides({ standard: false, fourK: false });
    setSubmittedRequests([]);
    resetCancelled();
    setEditingSeasons(false);
    setLocalSubmitting(false);
  }, [open, detail?.id, detail?.mediaType, initialSeasonPickerOpen, initialMovieOptionsOpen, resetCancelled]);

  const resetInlinePanelState = useCallback((): void => {
    setSeasonPickerOpen(false);
    setSelectedSeasons([]);
    setRequest4k(false);
    setMovieOptionsOpen(false);
  }, []);

  const handleCloseInlinePanel = useCallback((): void => {
    closeInlineRequestPanel(resetInlinePanelState, requestButtonRef.current);
  }, [resetInlinePanelState]);

  useEffect(() => {
    if (inlinePanelMode === null) {
      return;
    }
    panelHeadingRef.current?.focus({ preventScroll: true });
    const frame =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => {
            revealElementInView(confirmButtonRef.current, requestButtonRef.current);
          })
        : null;
    if (frame === null) {
      revealElementInView(confirmButtonRef.current, requestButtonRef.current);
    }
    return () => {
      if (frame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frame);
      }
    };
  }, [inlinePanelMode]);

  useEffect(() => {
    if (inlinePanelMode === null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      handleInlineRequestPanelEscape(
        event,
        resetInlinePanelState,
        requestButtonRef.current,
      );
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [inlinePanelMode, resetInlinePanelState]);

  const cancelControl = controlFor(existingRequest, {
    onCancelled: () => {
      setRequestedSeasonOverrides(new Set());
      setRequestedMovieOverrides({ standard: false, fourK: false });
      setEditingSeasons(false);
      onRequestCancelled?.();
    },
  });
  const cancelling = cancelControl?.busy === true;
  const cancelRun = cancelControl?.onRun;

  const handleToggleEditSeasons = useCallback((): void => {
    setEditingSeasons((prev) => !prev);
  }, []);

  const handleOpenSeasonPicker = useCallback((): void => {
    const stdAvailable = requestableSeasons.length > 0;
    const fourKPossible =
      supports4kTv &&
      effectiveDetail !== null &&
      getAvailabilityBadge(effectiveDetail.status4k).requestable;
    const initial4k = !stdAvailable && fourKPossible;
    if (initial4k && requestOpts.options?.canAdvanced) {
      requestOpts.loadFor4k(true);
    }
    keepInView(requestButtonRef.current, () => {
      setSeasonPickerOpen(true);
      setSelectedSeasons([]);
      setRequest4k(initial4k);
    });
  }, [requestableSeasons.length, supports4kTv, effectiveDetail, requestOpts]);

  const handleOpenMovieOptions = useCallback((): void => {
    const stdAvailable =
      effectiveDetail !== null && getAvailabilityBadge(effectiveDetail.status).requestable;
    const fourKPossible =
      supports4kMovie &&
      effectiveDetail !== null &&
      getAvailabilityBadge(effectiveDetail.status4k).requestable;
    if (!stdAvailable && fourKPossible && requestOpts.options?.canAdvanced) {
      requestOpts.loadFor4k(true);
    }
    keepInView(requestButtonRef.current, () => {
      setMovieOptionsOpen(true);
    });
  }, [effectiveDetail, supports4kMovie, requestOpts]);

  const handleMovieRequested = useCallback((is4k: boolean): void => {
    setRequestedMovieOverrides((prev) =>
      is4k
        ? prev.fourK
          ? prev
          : { ...prev, fourK: true }
        : prev.standard
          ? prev
          : { ...prev, standard: true },
    );
  }, []);

  const submitWithLocalLock = useCallback(
    async (input: CreateMediaRequest): Promise<CreateMediaRequestResponse | null> => {
      if (submitting || localSubmitting) {
        return null;
      }
      setLocalSubmitting(true);
      try {
        const res = await onSubmitRequest(input);
        // Whether this can be cancelled is the server's call, never inferred from the status.
        if (res && res.requestId !== null && (res.canCancel || res.status === 'pending') && detail) {
          const sourceId = mediaBackend?.id ?? 'seerr';
          const submitted = toExistingRequest({
            id: `${sourceId}:${res.requestId}`,
            sourceId,
            domain: 'media',
            mediaType: detail.mediaType,
            externalId: String(detail.id),
            title: detail.title,
            status: res.status === 'pending' ? 'pending' : 'processing',
            requestedByViewer: input.onBehalfOfSeerrUserId === undefined,
            canCancel: res.canCancel,
            cancelRemovesRecordOnly: res.cancelRemovesRecordOnly,
            createdAt: new Date().toISOString(),
          });
          setSubmittedRequests((prev) => [submitted, ...prev]);
        }
        return res;
      } finally {
        setLocalSubmitting(false);
      }
    },
    [onSubmitRequest, submitting, localSubmitting, detail, mediaBackend?.id],
  );

  const actionTarget = useMemo(() => {
    if (!effectiveDetail) {
      return null;
    }
    return seerrMediaActionTarget(effectiveDetail, {
      seasonPickerOpen,
      requestOptionsOpen: movieOptionsOpen,
      submitting: effectiveSubmitting,
      cancelling,
      editingSeasons,
      requestPanelId,
      requestButtonRef,
      ...(existingRequest ? { existingRequest } : {}),
      justRequested:
        existingRequest !== undefined && submittedRequests.includes(existingRequest),
      onSubmitRequest: submitWithLocalLock,
      onRequested: handleMovieRequested,
      onChooseSeasons: handleOpenSeasonPicker,
      ...(effectiveDetail.mediaType === 'movie' && canUseAdvancedOptions
        ? { onChooseOptions: handleOpenMovieOptions }
        : {}),
      ...(onViewRequest ? { onViewRequest } : {}),
      ...(cancelRun ? { onCancelRequest: async () => cancelRun() } : {}),
      ...(existingRequest?.requestedByViewer === true &&
      existingRequest.status === 'pending' &&
      existingRequestId !== null &&
      effectiveDetail.mediaType === 'tv'
        ? { onEditSeasons: handleToggleEditSeasons }
        : {}),
    });
  }, [
    effectiveDetail,
    seasonPickerOpen,
    movieOptionsOpen,
    effectiveSubmitting,
    cancelling,
    editingSeasons,
    existingRequest,
    existingRequestId,
    submittedRequests,
    submitWithLocalLock,
    handleMovieRequested,
    handleOpenSeasonPicker,
    canUseAdvancedOptions,
    handleOpenMovieOptions,
    onViewRequest,
    cancelRun,
    handleToggleEditSeasons,
  ]);

  const summarySeasons = useMemo(() => {
    if (!effectiveDetail || effectiveDetail.mediaType !== 'tv') {
      return [];
    }
    const regular = effectiveDetail.seasons.filter((s) => s.seasonNumber > 0);
    return regular.length > 0 ? regular : effectiveDetail.seasons;
  }, [effectiveDetail]);

  if (!open) {
    return null;
  }

  const isTv = effectiveDetail?.mediaType === 'tv' && effectiveDetail.seasons.length > 0;
  const activeStatus = effectiveDetail ? effectiveDetail.status : 'unknown';
  const statusInfo = getAvailabilityBadge(activeStatus);

  const handleToggleSeason = (seasonNumber: number) => {
    setSelectedSeasons((prev) => toggleSeasonInSelection(prev, seasonNumber));
  };

  const handleSelectAllMissing = () => {
    if (!effectiveDetail) {
      return;
    }
    setSelectedSeasons(getSelectableSeasonNumbers(effectiveDetail.seasons, request4k));
  };

  const handleToggle4k = (next4k: boolean) => {
    setRequest4k(next4k);
    if (effectiveDetail) {
      setSelectedSeasons((prev) => filterValidSelection(prev, effectiveDetail.seasons, next4k));
    }
  };

  const handleSelectServer = (serverId: number) => {
    requestOpts.selectServer(serverId);
    const chosen = requestOpts.options?.servers.find((s) => s.id === serverId);
    if (chosen && chosen.is4k !== request4k) {
      handleToggle4k(chosen.is4k);
    }
  };

  const handleSubmitSeasons = async () => {
    if (!effectiveDetail || selectedSeasons.length === 0 || effectiveSubmitting) {
      return;
    }
    const effectiveIs4k = requestOpts.serverControls4k
      ? requestOpts.selectedServer?.is4k === true
      : request4k;
    const advancedFields = buildAdvancedRequestPayload(
      requestOpts.options,
      requestOpts.selected,
      'tv',
      {
        onBehalfOfSeerrUserId: requestOpts.onBehalfOfSeerrUserId,
        ignoreQuota: requestOpts.ignoreQuota,
      },
    );
    try {
      const res = await submitWithLocalLock({
        mediaType: effectiveDetail.mediaType,
        mediaId: effectiveDetail.id,
        seasons: [...selectedSeasons],
        is4k: effectiveIs4k,
        ...advancedFields,
      });
      if (res) {
        toast.success(effectiveIs4k ? '4K request submitted.' : 'Request submitted.');
        void quotas.refresh();
        if (!effectiveIs4k) {
          setRequestedSeasonOverrides((prev) => {
            const next = new Set(prev);
            for (const n of selectedSeasons) {
              next.add(n);
            }
            return next;
          });
        }
        setSeasonPickerOpen(false);
        setSelectedSeasons([]);
      } else {
        toast.error('Unable to submit request. Please try again.');
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        if (!effectiveIs4k) {
          setRequestedSeasonOverrides((prev) => {
            const next = new Set(prev);
            for (const n of selectedSeasons) {
              next.add(n);
            }
            return next;
          });
        }
        setSeasonPickerOpen(false);
        setSelectedSeasons([]);
      }
      toast.error(
        err instanceof Error ? err.message : 'Unable to submit request. Please try again.',
      );
    }
  };

  const handleSubmitMovieOptions = async () => {
    if (!effectiveDetail || effectiveDetail.mediaType !== 'movie' || effectiveSubmitting) {
      return;
    }
    const effectiveIs4k = requestOpts.selectedServer?.is4k === true;
    const advancedFields = buildAdvancedRequestPayload(
      requestOpts.options,
      requestOpts.selected,
      'movie',
      {
        onBehalfOfSeerrUserId: requestOpts.onBehalfOfSeerrUserId,
        ignoreQuota: requestOpts.ignoreQuota,
      },
    );
    try {
      const res = await submitWithLocalLock({
        mediaType: 'movie',
        mediaId: effectiveDetail.id,
        is4k: effectiveIs4k,
        ...advancedFields,
      });
      if (res) {
        toast.success(effectiveIs4k ? '4K request submitted.' : 'Request submitted.');
        void quotas.refresh();
        handleMovieRequested(effectiveIs4k);
        setMovieOptionsOpen(false);
      } else {
        toast.error('Unable to submit request. Please try again.');
      }
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        handleMovieRequested(effectiveIs4k);
        setMovieOptionsOpen(false);
      }
      toast.error(
        err instanceof Error ? err.message : 'Unable to submit request. Please try again.',
      );
    }
  };

  const year = detail ? formatYear(detail.releaseDate) : null;
  const runtime = detail ? formatRuntime(detail.runtime) : null;

  const handleSelectTitle = (item: SeerrMediaItem) => {
    onSelectRecommendation?.(item);
  };

  const handleOpenPerson = (memberId: number): void => {
    if (onOpenPerson) {
      onOpenPerson(memberId);
      return;
    }
    openTitleDetail?.(personRef('seerr', String(memberId)));
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={detail ? detail.title : 'Media details'}
      titleIcon={
        detail?.mediaType === 'tv' ? (
          <Tv className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
        ) : (
          <Film className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
        )
      }
      closeLabel="Close media details"
      bodyClassName="!p-0"
    >
      {loading && !detail && (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-ink-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
          <span>Loading details…</span>
        </div>
      )}

      {error && !loading && (
        <div className="p-5">
          <div
            role="alert"
            className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-xs text-status-error"
          >
            {error}
          </div>
        </div>
      )}

      {detail && actionTarget !== null && (
        <div>
          {/* Backdrop + Poster Header */}
          <div className="relative overflow-hidden border-b border-line-subtle bg-obsidian">
            {detail.backdropUrl && (
              <img
                src={detail.backdropUrl}
                alt=""
                aria-hidden="true"
                className="h-44 w-full object-cover opacity-35 sm:h-52"
              />
            )}
            <div
              className={`${
                detail.backdropUrl
                  ? 'bg-gradient-to-t from-surface via-surface/80 to-transparent'
                  : ''
              } flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:p-5 ${
                detail.backdropUrl ? 'sm:-mt-28 relative z-10' : ''
              }`}
            >
              <div className="aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:w-32">
                {detail.posterUrl ? (
                  <img
                    src={detail.posterUrl}
                    alt={detail.title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-ink-muted">
                    {detail.mediaType === 'tv' ? (
                      <Tv className="h-8 w-8" aria-hidden="true" />
                    ) : (
                      <Film className="h-8 w-8" aria-hidden="true" />
                    )}
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-ctl border px-2 py-0.5 text-micro font-semibold uppercase tracking-wider ${statusInfo.className}`}
                  >
                    {statusInfo.label}
                  </span>
                  {year && <span className="text-xs text-ink-secondary">{year}</span>}
                  {runtime && <span className="text-xs text-ink-secondary">{runtime}</span>}
                  {detail.voteAverage !== null && detail.voteAverage > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber">
                      <Star className="h-3.5 w-3.5 fill-amber text-amber" aria-hidden="true" />
                      <span>{detail.voteAverage.toFixed(1)}</span>
                    </span>
                  )}
                </div>

                <h4 className="text-lg font-bold leading-tight text-ink">{detail.title}</h4>

                {detail.tagline && (
                  <p className="text-xs italic text-ink-secondary">{detail.tagline}</p>
                )}

                {detail.genres.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {detail.genres.map((genre) => (
                      <span
                        key={genre}
                        className="rounded-ctl border border-line bg-card px-2 py-0.5 text-micro text-ink-secondary"
                      >
                        {genre}
                      </span>
                    ))}
                  </div>
                )}

                <TitleToolRow
                  target={actionTarget}
                  csrfToken={csrfToken}
                  {...(onIssueReported ? { onIssueReported } : {})}
                  className="pt-1"
                />
              </div>
            </div>
          </div>

          {/* Inline Request Panel + Overview + Season Chips + Cast + Recommendations */}
          <div className="space-y-4 p-4 sm:p-5">
            <div className="sr-only" aria-live="polite">
              {inlinePanelMode === 'tv'
                ? 'Choose seasons panel opened'
                : inlinePanelMode === 'movie'
                  ? 'Request options panel opened'
                  : ''}
            </div>

            {editingSeasons && existingRequestId !== null && detail.mediaType === 'tv' && (
              <SeerrSeasonEditor
                requestId={existingRequestId}
                mediaId={detail.id}
                current={pendingSeasonNumbers}
                csrfToken={csrfToken}
                onSaved={() => {
                  setEditingSeasons(false);
                  onRequestCancelled?.();
                }}
                onClose={() => setEditingSeasons(false)}
              />
            )}

            {inlinePanelMode !== null && (
              <section
                id={requestPanelId}
                role="region"
                aria-labelledby={requestPanelHeadingId}
                className="request-panel-enter"
              >
                {inlinePanelMode === 'tv' && effectiveDetail !== null ? (
                  <SeerrSeasonPicker
                    seasons={effectiveDetail.seasons}
                    selectedSeasons={selectedSeasons}
                    request4k={
                      requestOpts.serverControls4k
                        ? requestOpts.selectedServer?.is4k === true
                        : request4k
                    }
                    supports4k={supports4kTv}
                    submitting={effectiveSubmitting}
                    quotaLeft={quotaLeft}
                    headingRef={panelHeadingRef}
                    headingId={requestPanelHeadingId}
                    confirmButtonRef={confirmButtonRef}
                    onToggleSeason={handleToggleSeason}
                    onSelectAllMissing={handleSelectAllMissing}
                    onClear={() => setSelectedSeasons([])}
                    onToggle4k={handleToggle4k}
                    onSubmit={() => void handleSubmitSeasons()}
                    onCancel={handleCloseInlinePanel}
                    advancedOptions={requestOpts.options}
                    advancedSelected={requestOpts.selected}
                    advancedLoading={requestOpts.loading}
                    advancedError={requestOpts.error}
                    onSelectServer={handleSelectServer}
                    onSelectProfile={requestOpts.selectProfile}
                    onSelectRootFolder={requestOpts.selectRootFolder}
                    onSelectLanguageProfile={requestOpts.selectLanguageProfile}
                    onToggleTag={requestOpts.toggleTag}
                    onBehalfOfSeerrUserId={requestOpts.onBehalfOfSeerrUserId}
                    onBehalfOfName={requestOpts.selectedOnBehalfOfUser?.displayName ?? null}
                    ignoreQuota={requestOpts.ignoreQuota}
                    onSelectOnBehalfOfUser={requestOpts.selectOnBehalfOfUser}
                    onToggleIgnoreQuota={requestOpts.setIgnoreQuota}
                  />
                ) : (
                  <SeerrMovieRequestPanel
                    options={requestOpts.options}
                    selected={requestOpts.selected}
                    selectedServer={requestOpts.selectedServer}
                    loading={requestOpts.loading}
                    error={requestOpts.error}
                    submitting={effectiveSubmitting}
                    quotaLeft={movieQuotaLeft}
                    headingRef={panelHeadingRef}
                    headingId={requestPanelHeadingId}
                    confirmButtonRef={confirmButtonRef}
                    onSelectServer={handleSelectServer}
                    onSelectProfile={requestOpts.selectProfile}
                    onSelectRootFolder={requestOpts.selectRootFolder}
                    onToggleTag={requestOpts.toggleTag}
                    onBehalfOfSeerrUserId={requestOpts.onBehalfOfSeerrUserId}
                    onBehalfOfName={requestOpts.selectedOnBehalfOfUser?.displayName ?? null}
                    ignoreQuota={requestOpts.ignoreQuota}
                    onSelectOnBehalfOfUser={requestOpts.selectOnBehalfOfUser}
                    onToggleIgnoreQuota={requestOpts.setIgnoreQuota}
                    onSubmit={() => void handleSubmitMovieOptions()}
                    onCancel={handleCloseInlinePanel}
                  />
                )}
              </section>
            )}

            {detail.overview.trim().length > 0 && (
              <p className="text-xs leading-relaxed text-ink-secondary">{detail.overview}</p>
            )}

            {isTv && !seasonPickerOpen && summarySeasons.length > 0 && (
              <section aria-label="Seasons" className="space-y-1.5">
                <h5 className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-secondary">
                  Seasons
                </h5>
                <div className="flex flex-wrap items-center gap-1.5">
                  {summarySeasons.map((season) => {
                    const chip = seasonSummaryChip(season);
                    return (
                      <StatusChip
                        key={season.seasonNumber}
                        tone={chip.tone}
                        label={chip.label}
                        title={chip.title}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            {detail.mediaType === 'movie' && detail.collection && (
              <SeerrCollectionSection
                collectionId={detail.collection.id}
                collectionName={detail.collection.name}
                currentId={detail.id}
                onSelectTitle={handleSelectTitle}
              />
            )}

            {detail.cast && detail.cast.length > 0 && (
              <section aria-label="Cast" className="space-y-2">
                <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-ink/90">
                  Cast
                </h5>
                <div className="flex gap-2.5 overflow-x-auto pb-2">
                  {detail.cast.map((member) => (
                    <button
                      key={`${member.id}-${member.character ?? member.name}`}
                      type="button"
                      aria-label={`View ${member.name}`}
                      onClick={() => handleOpenPerson(member.id)}
                      className="w-24 shrink-0 overflow-hidden rounded-card border border-line-subtle bg-card text-left transition-colors hover:border-amber/45 focus:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                    >
                      <div className="aspect-[2/3] w-full overflow-hidden bg-obsidian">
                        {member.profileUrl ? (
                          <img
                            src={member.profileUrl}
                            alt={member.name}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-ink-muted">
                            <User className="h-6 w-6" aria-hidden="true" />
                          </div>
                        )}
                      </div>
                      <div className="space-y-0.5 p-1.5">
                        <p className="line-clamp-1 text-micro font-semibold text-ink">
                          {member.name}
                        </p>
                        {member.character && (
                          <p className="line-clamp-1 text-micro text-ink-secondary">
                            {member.character}
                          </p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {detail.recommendations && detail.recommendations.length > 0 && (
              <section aria-label="Similar and Recommended" className="space-y-2">
                <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-ink/90">
                  Similar &amp; Recommended
                </h5>
                <div className="flex gap-2.5 overflow-x-auto pb-2">
                  {detail.recommendations.map((rec) => (
                    <MediaPosterCard
                      key={`${rec.mediaType}-${rec.id}`}
                      item={rec}
                      onOpen={handleSelectTitle}
                      className="w-28 shrink-0"
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
