import { useEffect, useId, useMemo, useState } from 'react';
import {
  Check,
  Film,
  Flag,
  Loader2,
  Play,
  Star,
  Tv,
  User,
  X,
} from 'lucide-react';
import type {
  CreateMediaRequest,
  CreateMediaRequestResponse,
  MediaAvailabilityStatus,
  SeerrMediaDetail,
  SeerrMediaItem,
} from '@homelobby/shared';
import { SeerrCollectionSection, SeerrPersonView } from './SeerrPersonCollection';
import { useHistoryLayer } from '../../../hooks/useHistoryLayer';
import { ReportIssueModal } from '../../media/ReportIssueModal';
import { buildSeerrReport } from '../issues/issuesRegistry';
import { useFeatureAvailable } from '../../../features/FeaturesContext';

export interface SeerrMediaDetailModalProps {
  readonly open: boolean;
  readonly detail: SeerrMediaDetail | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly submitting: boolean;
  readonly csrfToken?: string | null;
  readonly onClose: () => void;
  readonly onSubmitRequest: (input: CreateMediaRequest) => Promise<CreateMediaRequestResponse | null>;
  readonly onSelectRecommendation?: (item: SeerrMediaItem) => void;
  /** Called after an issue was submitted through the shared report modal. */
  readonly onIssueReported?: () => void;
  /** When set, a secondary "View request" action is shown (opened from a Recently Requested card). */
  readonly onViewRequest?: () => void;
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
        label: 'Not Requested',
        className: 'border-line bg-obsidian/90 text-ink-secondary backdrop-blur-sm',
        requestable: true,
      };
  }
}

function getNonRequestableLabel(status: MediaAvailabilityStatus): string | null {
  switch (status) {
    case 'available':
      return 'Available in Library';
    case 'processing':
      return 'Processing';
    case 'pending':
      return 'Already Requested';
    default:
      return null;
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
  onClose,
  onSubmitRequest,
  onSelectRecommendation,
  onIssueReported,
  onViewRequest,
}: SeerrMediaDetailModalProps): JSX.Element | null {
  useHistoryLayer(open, onClose);
  const titleId = useId();
  const baseCheckboxId = useId();
  const fourKId = useId();
  const allSeasonsId = useId();

  const [personId, setPersonId] = useState<number | null>(null);
  const [allSeasons, setAllSeasons] = useState<boolean>(true);
  const [selectedSeasons, setSelectedSeasons] = useState<number[]>([]);
  const [is4k, setIs4k] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    readonly kind: 'success' | 'error';
    readonly message: string;
  } | null>(null);

  const [issueOpen, setIssueOpen] = useState<boolean>(false);
  const issuesAvailable = useFeatureAvailable('issues');

  const requestableSeasons = useMemo(() => {
    if (!detail || detail.mediaType !== 'tv') {
      return [];
    }
    return detail.seasons.filter(
      (season) => season.seasonNumber > 0 && getAvailabilityBadge(season.status).requestable,
    );
  }, [detail]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setAllSeasons(true);
    setSelectedSeasons([]);
    setIs4k(false);
    setFeedback(null);
    setIssueOpen(false);
    setPersonId(null);
  }, [open, detail?.id, detail?.mediaType]);

  useEffect(() => {
    if (!open || issueOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (personId !== null) {
          setPersonId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, personId, issueOpen]);

  if (!open) {
    return null;
  }

  const isTv = detail?.mediaType === 'tv' && detail.seasons.length > 0;
  const activeStatus = detail ? (is4k ? detail.status4k : detail.status) : 'unknown';
  const statusInfo = getAvailabilityBadge(activeStatus);

  const canSubmitMovie = detail !== null && detail.mediaType === 'movie' && statusInfo.requestable;
  const canSubmitTv =
    detail !== null &&
    detail.mediaType === 'tv' &&
    (detail.seasons.length === 0
      ? statusInfo.requestable
      : requestableSeasons.length > 0 && (allSeasons || selectedSeasons.length > 0));
  const canSubmit = !submitting && (canSubmitMovie || canSubmitTv);

  const nonRequestableLabel = !statusInfo.requestable ? getNonRequestableLabel(activeStatus) : null;
  const submitLabel =
    detail?.mediaType === 'tv' && detail.seasons.length > 0
      ? requestableSeasons.length === 0 && nonRequestableLabel
        ? nonRequestableLabel
        : allSeasons
          ? 'Request All Seasons'
          : `Request Selected Seasons (${selectedSeasons.length})`
      : nonRequestableLabel ?? 'Request Movie';

  const toggleSeason = (seasonNumber: number) => {
    setAllSeasons(false);
    setSelectedSeasons((prev) =>
      prev.includes(seasonNumber)
        ? prev.filter((n) => n !== seasonNumber)
        : [...prev, seasonNumber].sort((a, b) => a - b),
    );
  };

  const handleSubmit = async () => {
    if (!detail || !canSubmit) {
      return;
    }
    setFeedback(null);

    const payload: CreateMediaRequest =
      detail.mediaType === 'tv' && detail.seasons.length > 0
        ? {
            mediaType: detail.mediaType,
            mediaId: detail.id,
            seasons: allSeasons ? 'all' : selectedSeasons,
            is4k,
          }
        : {
            mediaType: detail.mediaType,
            mediaId: detail.id,
            is4k,
          };

    const result = await onSubmitRequest(payload);
    if (result) {
      setFeedback({
        kind: 'success',
        message: 'Request submitted.',
      });
    } else {
      setFeedback({
        kind: 'error',
        message: 'Unable to submit request. Please try again.',
      });
    }
  };

  const year = detail ? formatYear(detail.releaseDate) : null;
  const runtime = detail ? formatRuntime(detail.runtime) : null;
  const safeTrailerUrl =
    detail?.trailerUrl &&
    (detail.trailerUrl.startsWith('https://') || detail.trailerUrl.startsWith('http://'))
      ? detail.trailerUrl
      : null;
  const canReportIssue =
    detail !== null &&
    typeof detail.mediaDbId === 'number' &&
    detail.mediaDbId > 0 &&
    csrfToken !== null &&
    issuesAvailable;

  const handleSelectTitle = (item: SeerrMediaItem) => {
    onSelectRecommendation?.(item);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[4px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line-subtle px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            {detail?.mediaType === 'tv' ? (
              <Tv className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            ) : (
              <Film className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            )}
            <h3
              id={titleId}
              className="truncate text-sm font-semibold uppercase tracking-wider text-white"
            >
              {detail ? detail.title : 'Media Details'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media details"
            className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body-scroll flex-1 min-h-0 overflow-y-auto">
          {personId !== null && (
            <SeerrPersonView
              personId={personId}
              onBack={() => setPersonId(null)}
              onSelectTitle={handleSelectTitle}
            />
          )}

          {personId === null && loading && !detail && (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-ink-secondary">
              <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
              <span>Loading details...</span>
            </div>
          )}

          {personId === null && error && !loading && (
            <div className="p-5">
              <div
                role="alert"
                className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-xs text-status-error"
              >
                {error}
              </div>
            </div>
          )}

          {personId === null && detail && (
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
                  <div className="aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-[4px] border border-line bg-card sm:w-32">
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
                        className={`inline-flex items-center rounded-[3px] border px-2 py-0.5 text-micro font-semibold uppercase tracking-wider ${statusInfo.className}`}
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

                    <h4 className="text-lg font-bold leading-tight text-white">{detail.title}</h4>

                    {detail.tagline && (
                      <p className="text-xs italic text-ink-secondary">{detail.tagline}</p>
                    )}

                    {detail.genres.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {detail.genres.map((genre) => (
                          <span
                            key={genre}
                            className="rounded-[3px] border border-line bg-card px-2 py-0.5 text-micro text-ink-secondary"
                          >
                            {genre}
                          </span>
                        ))}
                      </div>
                    )}

                    {safeTrailerUrl && (
                      <div className="pt-1">
                        <a
                          href={safeTrailerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber"
                        >
                          <Play className="h-3 w-3 fill-amber text-amber" aria-hidden="true" />
                          <span>Watch Trailer</span>
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Overview + Season Picker + Request Controls */}
              <div className="space-y-4 p-4 sm:p-5">
                {detail.overview.trim().length > 0 && (
                  <p className="text-xs leading-relaxed text-ink-secondary">{detail.overview}</p>
                )}

                {detail.mediaType === 'movie' && detail.collection && (
                  <SeerrCollectionSection
                    collectionId={detail.collection.id}
                    collectionName={detail.collection.name}
                    currentId={detail.id}
                    onSelectTitle={handleSelectTitle}
                  />
                )}

                {isTv && (
                  <div className="rounded-[4px] border border-line-subtle bg-card p-3.5">
                    <div className="mb-3 flex items-center justify-between gap-2 border-b border-line-subtle pb-2.5">
                      <span className="text-xs font-semibold uppercase tracking-wider text-white">
                        Seasons
                      </span>
                      <label
                        htmlFor={allSeasonsId}
                        className="flex cursor-pointer items-center gap-2 text-xs font-medium text-white"
                      >
                        <input
                          id={allSeasonsId}
                          name="seerr-all-seasons"
                          type="checkbox"
                          checked={allSeasons}
                          disabled={requestableSeasons.length === 0}
                          onChange={(event) => {
                            setAllSeasons(event.target.checked);
                            if (event.target.checked) {
                              setSelectedSeasons([]);
                            }
                          }}
                          className="h-4 w-4 rounded-[3px] border-line bg-obsidian accent-amber"
                        />
                        <span>All Seasons</span>
                      </label>
                    </div>

                    <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                      {detail.seasons.map((season) => {
                        const seasonStatus = getAvailabilityBadge(season.status);
                        const disabled =
                          season.seasonNumber <= 0 || !seasonStatus.requestable;
                        const checked =
                          !disabled &&
                          (allSeasons || selectedSeasons.includes(season.seasonNumber));
                        const inputId = `${baseCheckboxId}-season-${season.seasonNumber}`;

                        return (
                          <label
                            key={season.seasonNumber}
                            htmlFor={inputId}
                            className={`flex items-center justify-between gap-3 rounded-[3px] border px-2.5 py-2 text-xs transition-colors ${
                              disabled
                                ? 'cursor-not-allowed border-line-subtle bg-surface opacity-60'
                                : 'cursor-pointer border-line bg-elevated hover:border-amber/40'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <input
                                id={inputId}
                                name={`seerr-season-${season.seasonNumber}`}
                                type="checkbox"
                                checked={checked}
                                disabled={disabled}
                                onChange={() => toggleSeason(season.seasonNumber)}
                                className="h-4 w-4 shrink-0 rounded-[3px] border-line bg-obsidian accent-amber"
                              />
                              <span className="truncate font-medium text-white">
                                {season.name}
                              </span>
                              <span className="shrink-0 text-micro text-ink-secondary">
                                {season.episodeCount}{' '}
                                {season.episodeCount === 1 ? 'ep' : 'eps'}
                              </span>
                            </div>

                            {season.status !== 'unknown' && (
                              <span
                                className={`shrink-0 rounded-[3px] border px-1.5 py-0.5 text-micro font-semibold uppercase ${seasonStatus.className}`}
                              >
                                {seasonStatus.label}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-3 rounded-[4px] border border-line-subtle bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <label
                    htmlFor={fourKId}
                    className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-white"
                  >
                    <input
                      id={fourKId}
                      name="seerr-request-4k"
                      type="checkbox"
                      checked={is4k}
                      onChange={(event) => setIs4k(event.target.checked)}
                      className="h-4 w-4 rounded-[3px] border-line bg-obsidian accent-amber"
                    />
                    <span>Request in 4K</span>
                  </label>

                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={() => {
                      void handleSubmit();
                    }}
                    className="tape-deck-btn h-9 px-4 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber" aria-hidden="true" />
                    ) : (
                      <Check className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                    )}
                    <span>{submitting ? 'Submitting...' : submitLabel}</span>
                  </button>
                </div>

                {onViewRequest && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={onViewRequest}
                      className="tape-deck-btn h-9 px-4 text-xs text-amber"
                    >
                      <span>View request</span>
                    </button>
                  </div>
                )}

                {feedback && (
                  <div
                    role={feedback.kind === 'error' ? 'alert' : 'status'}
                    className={`rounded-[3px] border px-3 py-2 text-xs ${
                      feedback.kind === 'success'
                        ? 'border-status-success/40 bg-status-success/10 text-status-success'
                        : 'border-status-error/40 bg-status-error/10 text-status-error'
                    }`}
                  >
                    {feedback.message}
                  </div>
                )}

                {detail.cast && detail.cast.length > 0 && (
                  <section aria-label="Cast" className="space-y-2">
                    <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
                      Cast
                    </h5>
                    <div className="flex gap-2.5 overflow-x-auto pb-2">
                      {detail.cast.map((member) => (
                        <button
                          key={`${member.id}-${member.character ?? member.name}`}
                          type="button"
                          aria-label={`View ${member.name}`}
                          onClick={() => setPersonId(member.id)}
                          className="w-24 shrink-0 overflow-hidden rounded-[4px] border border-line-subtle bg-card text-left transition-colors hover:border-amber/45 focus:outline-none focus-visible:ring-1 focus-visible:ring-amber"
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
                            <p className="line-clamp-1 text-micro font-semibold text-white">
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
                    <h5 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
                      Similar &amp; Recommended
                    </h5>
                    <div className="flex gap-2.5 overflow-x-auto pb-2">
                      {detail.recommendations.map((rec) => {
                        const recYear = formatYear(rec.releaseDate);
                        return (
                          <button
                            key={`${rec.mediaType}-${rec.id}`}
                            type="button"
                            onClick={() => onSelectRecommendation?.(rec)}
                            disabled={!onSelectRecommendation}
                            className="group w-28 shrink-0 overflow-hidden rounded-[4px] border border-line-subtle bg-card text-left transition-colors hover:border-amber/45 focus:outline-none focus-visible:ring-1 focus-visible:ring-amber disabled:cursor-default"
                          >
                            <div className="aspect-[2/3] w-full overflow-hidden bg-obsidian">
                              {rec.posterUrl ? (
                                <img
                                  src={rec.posterUrl}
                                  alt={rec.title}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-ink-muted">
                                  {rec.mediaType === 'tv' ? (
                                    <Tv className="h-6 w-6" aria-hidden="true" />
                                  ) : (
                                    <Film className="h-6 w-6" aria-hidden="true" />
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="space-y-0.5 p-2">
                              <p className="line-clamp-1 text-micro font-semibold text-white">
                                {rec.title}
                              </p>
                              <div className="flex items-center justify-between text-micro text-ink-secondary">
                                <span>{recYear ?? 'TBA'}</span>
                                {rec.voteAverage !== null && rec.voteAverage > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-amber">
                                    <Star
                                      className="h-2.5 w-2.5 fill-amber text-amber"
                                      aria-hidden="true"
                                    />
                                    <span>{rec.voteAverage.toFixed(1)}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {canReportIssue && (
                  <button
                    type="button"
                    onClick={() => setIssueOpen(true)}
                    className="flex w-full items-center gap-2 rounded-[4px] border border-line-subtle bg-card px-3.5 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-white hover:text-amber"
                  >
                    <Flag className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                    <span>Report Issue</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <ReportIssueModal
        open={issueOpen && canReportIssue}
        descriptor={
          detail !== null && canReportIssue
            ? buildSeerrReport(detail.mediaDbId ?? 0, detail.title, detail.mediaType)
            : null
        }
        csrfToken={csrfToken}
        onClose={() => setIssueOpen(false)}
        {...(onIssueReported ? { onSubmitted: onIssueReported } : {})}
      />
    </div>
  );
}
