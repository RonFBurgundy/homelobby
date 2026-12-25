import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Disc3,
  Flag,
  Loader2,
  Music,
  Plus,
  User,
} from 'lucide-react';
import type {
  CreateMusicRequest,
  MusicDetailResponse,
  MusicDetailTrack,
  MusicDiscoveryItem,
  TrackseerrIssueType,
} from '@homelobby/shared';
import { TrackseerrIssueTypeSchema } from '@homelobby/shared';
import { createIssue } from '../../../services';
import { buildMusicDetailReport, toCreateRequest } from '../issues/issuesRegistry';
import {
  ArtistShowsSection,
  StoreLinksSection,
  releaseGroupMbidFromAlbumId,
} from './MusicShowsAndStores';
import { Modal } from '../../ui';
import { useFeatureAvailable } from '../../../features/FeaturesContext';
import { MusicArtistProfile, useMusicArtistProfile } from '../../music/artistProfile';
import { formatTrackDurationPlaceholder as formatDuration } from '../../../lib';

export type MusicDetailData = MusicDetailResponse & {
  readonly artistDiscoveryId?: string | null;
};

function storeMbidProps(kind: 'album' | 'artist', id: string): { releaseGroupMbid?: string } {
  const mbid = kind === 'album' ? releaseGroupMbidFromAlbumId(id) : undefined;
  return mbid ? { releaseGroupMbid: mbid } : {};
}

export interface MusicDetailModalProps {
  readonly open: boolean;
  readonly detail: MusicDetailData | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly requestingId: string | null;
  readonly csrfToken?: string | null;
  readonly onClose: () => void;
  readonly onOpenAlbum: (albumId: string) => void;
  readonly onOpenArtist?: (artistId: string) => void;
  readonly onRequestDiscoveryItem: (item: MusicDiscoveryItem) => Promise<void>;
  readonly onRequestCustom: (input: CreateMusicRequest, key: string) => Promise<boolean>;
  /** When set, a secondary "View request" action is shown (opened from a Recently Requested card). */
  readonly onViewRequest?: () => void;
}

function releaseYear(dateStr: string | null): string | null {
  if (!dateStr) {
    return null;
  }
  const match = /^(\d{4})/.exec(dateStr);
  return match?.[1] ?? null;
}

function resolveStatusBadge(status: string | null): {
  readonly label: string;
  readonly className: string;
  readonly requestable: boolean;
} {
  const normalized = (status ?? '').toLowerCase();
  if (normalized === 'available' || normalized === 'in_library') {
    return {
      label: 'In library',
      className: 'border-status-success/40 bg-status-success/10 text-status-success',
      requestable: false,
    };
  }
  if (normalized === 'requested' || normalized === 'pending' || normalized === 'approved') {
    return {
      label: 'Requested',
      className: 'border-amber/40 bg-amber/10 text-amber',
      requestable: false,
    };
  }
  if (normalized === 'processing' || normalized === 'monitored' || normalized === 'collecting') {
    return {
      label: 'Processing',
      className: 'border-status-info/40 bg-status-info/10 text-status-info',
      requestable: false,
    };
  }
  if (normalized === 'partial') {
    return {
      label: 'Partial',
      className: 'border-amber/40 bg-amber/10 text-amber',
      requestable: true,
    };
  }
  return {
    label: '',
    className: '',
    requestable: true,
  };
}

export function MusicDetailModal({
  open,
  detail,
  loading,
  error,
  requestingId,
  csrfToken = null,
  onClose,
  onOpenAlbum,
  onOpenArtist,
  onRequestDiscoveryItem,
  onRequestCustom,
  onViewRequest,
}: MusicDetailModalProps): JSX.Element | null {
  const issuesAvailable = useFeatureAvailable('issues');
  const issueTypeId = useId();
  const issueMessageId = useId();
  const profileState = useMusicArtistProfile(
    open && !loading && detail?.kind === 'artist' ? detail.id : null,
  );
  const [requestedTrackIds, setRequestedTrackIds] = useState<ReadonlySet<string>>(new Set());
  const [albumRequestedLocally, setAlbumRequestedLocally] = useState<boolean>(false);
  const [issueOpen, setIssueOpen] = useState<boolean>(false);
  const [issueType, setIssueType] = useState<TrackseerrIssueType>('audio_quality');
  const [issueMessage, setIssueMessage] = useState<string>('');
  const [reportingIssue, setReportingIssue] = useState<boolean>(false);
  const [issueFeedback, setIssueFeedback] = useState<{
    readonly kind: 'success' | 'error';
    readonly message: string;
  } | null>(null);

  useEffect(() => {
    setRequestedTrackIds(new Set());
    setAlbumRequestedLocally(false);
    setIssueOpen(false);
    setIssueType('audio_quality');
    setIssueMessage('');
    setIssueFeedback(null);
  }, [detail?.id, detail?.kind]);

  if (!open) {
    return null;
  }

  const headerChip = detail
    ? resolveStatusBadge(albumRequestedLocally ? 'requested' : detail.status)
    : null;
  const year = detail ? releaseYear(detail.releaseDate) : null;
  const artistProfile = detail?.kind === 'artist' ? profileState.profile : null;
  const artistProfileLoading = detail?.kind === 'artist' && profileState.loading;

  const handleRequestAlbum = async (): Promise<void> => {
    if (!detail) {
      return;
    }
    const key = `detail-album:${detail.id}`;
    const ok = await onRequestCustom(
      {
        itemType: 'album',
        title: detail.title,
        artist: detail.artist ?? 'Unknown artist',
        album: detail.title,
        coverUrl: detail.coverUrl,
        releaseDate: detail.releaseDate,
        foreignId: detail.id,
      },
      key,
    );
    if (ok) {
      setAlbumRequestedLocally(true);
    }
  };

  const handleRequestTrack = async (track: MusicDetailTrack): Promise<void> => {
    if (!detail) {
      return;
    }
    const key = `detail-track:${track.id}`;
    const ok = await onRequestCustom(
      {
        itemType: 'track',
        title: track.title,
        artist: detail.artist ?? 'Unknown artist',
        album: detail.title,
        coverUrl: detail.coverUrl,
        releaseDate: detail.releaseDate,
        foreignId: track.id,
      },
      key,
    );
    if (ok) {
      setRequestedTrackIds((prev) => new Set(prev).add(track.id));
    }
  };

  const handleReportIssueSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const report = detail ? buildMusicDetailReport(detail) : null;
    if (!report || !csrfToken || reportingIssue) {
      return;
    }
    const trimmed = issueMessage.trim();
    if (trimmed.length < 3) {
      setIssueFeedback({
        kind: 'error',
        message: 'Please describe the issue (at least 3 characters).',
      });
      return;
    }

    setReportingIssue(true);
    setIssueFeedback(null);
    try {
      await createIssue(report.provider, toCreateRequest(report, issueType, trimmed), csrfToken);
      setIssueMessage('');
      setIssueFeedback({
        kind: 'success',
        message: 'Issue reported.',
      });
    } catch (err: unknown) {
      setIssueFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to submit issue.',
      });
    } finally {
      setReportingIssue(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={detail ? detail.title : loading ? 'Loading details…' : 'Music details'}
      titleIcon={
        detail?.kind === 'artist' ? (
          <User className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
        ) : (
          <Disc3 className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
        )
      }
      closeLabel="Close music detail modal"
    >
      {loading ? (
        <div className="rounded-card border border-line bg-card p-8 text-center text-xs text-ink-secondary">
          Loading TrackSeerr metadata…
        </div>
      ) : error ? (
        <div className="rounded-card border border-status-error/40 bg-status-error/10 p-4 text-xs text-status-error">
          {error}
        </div>
      ) : detail ? (
        <div className="space-y-5">
          {artistProfile ? (
            <MusicArtistProfile
              profile={artistProfile}
              onOpenAlbum={onOpenAlbum}
              onRequestCustom={onRequestCustom}
              onChanged={profileState.refetch}
            />
          ) : (
            <div className="flex flex-col gap-4 rounded-card border border-line bg-card p-3 sm:flex-row sm:items-center">
              <div className="aspect-square w-28 shrink-0 overflow-hidden rounded-ctl border border-line-subtle bg-surface sm:w-32">
                {detail.coverUrl ? (
                  <img
                    src={detail.coverUrl}
                    alt={`Cover for ${detail.title}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-elevated">
                    <Music className="h-10 w-10 text-amber/50" aria-hidden="true" />
                  </div>
                )}
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-ctl border border-line bg-surface px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider text-ink-secondary">
                    {detail.kind}
                  </span>
                  {headerChip?.label && (
                    <span
                      className={`rounded-ctl border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${headerChip.className}`}
                    >
                      {headerChip.label}
                    </span>
                  )}
                  {year && <span className="text-micro text-ink-muted">{year}</span>}
                </div>

                <div>
                  <h3 className="text-base font-semibold text-ink">
                    {detail.title}
                  </h3>
                  {detail.artist && (
                    <p className="mt-0.5 text-xs text-ink-secondary">
                      {detail.kind === 'album' && detail.artistDiscoveryId ? (
                        <button
                          type="button"
                          onClick={() => onOpenArtist?.(detail.artistDiscoveryId ?? detail.id)}
                          aria-label="View artist"
                          className="text-left text-xs text-ink-secondary underline decoration-line underline-offset-2 transition-colors hover:text-amber hover:decoration-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                        >
                          {detail.artist}
                        </button>
                      ) : (
                        detail.artist
                      )}
                    </p>
                  )}
                </div>

                {onViewRequest && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={onViewRequest}
                      className="tape-deck-btn h-9 px-3 text-micro text-amber"
                    >
                      <span>View request</span>
                    </button>
                  </div>
                )}

                {detail.kind === 'album' && (
                  <div className="pt-1">
                    {headerChip?.requestable ? (
                      <button
                        type="button"
                        disabled={requestingId === `detail-album:${detail.id}`}
                        onClick={() => {
                          void handleRequestAlbum();
                        }}
                        className="tape-deck-btn h-9 px-3 text-micro text-amber"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {requestingId === `detail-album:${detail.id}`
                            ? 'Requesting…'
                            : 'Request album'}
                        </span>
                      </button>
                    ) : (
                      <span className="inline-flex h-8 items-center gap-1 rounded-ctl border border-line-subtle bg-surface px-2.5 text-micro uppercase tracking-wider text-ink-muted">
                        <Check className="h-3 w-3" aria-hidden="true" />
                        <span>{headerChip?.label || 'Requested'}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {detail.kind === 'album' && (
            <section aria-label="Album tracklist" className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                Tracklist ({detail.tracks.length})
              </h4>
              {detail.tracks.length === 0 ? (
                <div className="rounded-card border border-line bg-card p-4 text-center text-xs text-ink-secondary">
                  No track metadata available for this album.
                </div>
              ) : (
                <ul className="divide-y divide-line-subtle rounded-card border border-line bg-card">
                  {detail.tracks.map((track, idx) => {
                    const isRequested = requestedTrackIds.has(track.id);
                    const chip = resolveStatusBadge(isRequested ? 'requested' : track.status);
                    const busy = requestingId === `detail-track:${track.id}`;
                    const trackNum = track.trackNumber ?? idx + 1;

                    return (
                      <li
                        key={track.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="w-6 shrink-0 text-right font-mono text-micro text-ink-muted">
                            {trackNum}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-ink">
                              {track.title}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-mono text-micro text-ink-muted">
                            {formatDuration(track.durationSeconds)}
                          </span>
                          {chip.label && (
                            <span
                              className={`rounded-ctl border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${chip.className}`}
                            >
                              {chip.label}
                            </span>
                          )}
                          {chip.requestable && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                void handleRequestTrack(track);
                              }}
                              aria-label={`Request track ${track.title}`}
                              className="tape-deck-btn h-7 px-2 text-micro text-amber"
                            >
                              <Plus className="h-3 w-3" aria-hidden="true" />
                              <span>{busy ? '…' : 'Request'}</span>
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {detail.kind === 'artist' && artistProfileLoading && (
            <div className="rounded-card border border-line bg-card p-4 text-center text-xs text-ink-secondary">
              Loading artist profile…
            </div>
          )}

          {detail.kind === 'artist' && !artistProfile && !artistProfileLoading && (
            <section aria-label="Artist discography" className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                Discography ({detail.albums.length})
              </h4>
              {detail.albums.length === 0 ? (
                <div className="rounded-card border border-line bg-card p-4 text-center text-xs text-ink-secondary">
                  No albums listed for this artist.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {detail.albums.map((album) => {
                    const chip = resolveStatusBadge(album.status ?? album.requestStatus);
                    const albumYear = releaseYear(album.releaseDate);
                    const busy = requestingId === album.id;
                    const targetAlbumId = album.albumDiscoveryId ?? album.id;

                    return (
                      <article
                        key={album.id}
                        className="flex flex-col overflow-hidden rounded-card border border-line bg-card"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenAlbum(targetAlbumId)}
                          className="group relative aspect-square w-full overflow-hidden border-b border-line-subtle bg-surface text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber"
                        >
                          {album.coverUrl ? (
                            <img
                              src={album.coverUrl}
                              alt={`Cover for ${album.title}`}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-elevated">
                              <Disc3 className="h-8 w-8 text-amber/50" aria-hidden="true" />
                            </div>
                          )}
                          {chip.label && (
                            <span
                              className={`absolute right-1.5 top-1.5 rounded-ctl border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider backdrop-blur-sm ${chip.className}`}
                            >
                              {chip.label}
                            </span>
                          )}
                        </button>

                        <div className="flex flex-1 flex-col justify-between gap-2 p-2">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onOpenAlbum(targetAlbumId)}
                              aria-label={`View album ${album.title}`}
                              className="line-clamp-2 text-left text-xs font-semibold text-ink underline decoration-transparent underline-offset-2 transition-colors hover:text-amber hover:decoration-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                            >
                              {album.title}
                            </button>
                            {albumYear && (
                              <p className="mt-0.5 text-micro text-ink-muted">
                                {albumYear}
                              </p>
                            )}
                          </div>

                          {chip.requestable ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                void onRequestDiscoveryItem(album);
                              }}
                              className="tape-deck-btn h-7 w-full justify-center px-2 text-micro text-amber"
                            >
                              <Plus className="h-3 w-3" aria-hidden="true" />
                              <span>{busy ? 'Sending…' : 'Request'}</span>
                            </button>
                          ) : (
                            <div className="flex h-7 items-center justify-center gap-1 rounded-ctl border border-line-subtle bg-surface text-micro uppercase tracking-wider text-ink-muted">
                              <Check className="h-3 w-3" aria-hidden="true" />
                              <span>{chip.label}</span>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {detail.kind === 'artist' && <ArtistShowsSection artistName={detail.title} />}

          {(detail.kind === 'artist' || detail.artist) && (
            <StoreLinksSection
              artist={detail.kind === 'artist' ? detail.title : (detail.artist ?? '')}
              {...(detail.kind === 'album' ? { album: detail.title } : {})}
              {...storeMbidProps(detail.kind, detail.id)}
            />
          )}

          {csrfToken && issuesAvailable && buildMusicDetailReport(detail) !== null && (
            <div className="rounded-card border border-line-subtle bg-card">
              <button
                type="button"
                aria-expanded={issueOpen}
                onClick={() => setIssueOpen((prev) => !prev)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-ink hover:text-amber"
              >
                <span className="inline-flex items-center gap-2">
                  <Flag className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                  <span>Report issue</span>
                </span>
                {issueOpen ? (
                  <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                )}
              </button>

              {issueOpen && (
                <form
                  onSubmit={(event) => {
                    void handleReportIssueSubmit(event);
                  }}
                  className="space-y-3 border-t border-line-subtle p-3.5"
                >
                  <div>
                    <label
                      htmlFor={issueTypeId}
                      className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary"
                    >
                      Issue type
                    </label>
                    <select
                      id={issueTypeId}
                      name="trackseerr-issue-type"
                      value={issueType}
                      onChange={(event) => {
                        const next = TrackseerrIssueTypeSchema.safeParse(event.target.value);
                        if (next.success) {
                          setIssueType(next.data);
                        }
                      }}
                      className="h-9 w-full rounded-ctl border border-line bg-obsidian px-2.5 text-xs text-ink focus:border-amber focus:outline-none"
                    >
                      <option value="audio_quality">Audio quality</option>
                      <option value="corrupted_file">Corrupted file</option>
                      <option value="wrong_release">Wrong release</option>
                      <option value="missing_tracks">Missing tracks</option>
                      <option value="incorrect_tags">Incorrect tags</option>
                      <option value="request_stuck">Request stuck</option>
                      <option value="playlist_match">Playlist match</option>
                      <option value="other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={issueMessageId}
                      className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary"
                    >
                      Description
                    </label>
                    <textarea
                      id={issueMessageId}
                      name="trackseerr-issue-message"
                      rows={3}
                      minLength={3}
                      maxLength={1000}
                      value={issueMessage}
                      onChange={(event) => setIssueMessage(event.target.value)}
                      placeholder="Describe the audio, tracklist, or metadata issue…"
                      className="w-full rounded-ctl border border-line bg-obsidian p-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
                    />
                  </div>

                  {issueFeedback && (
                    <div
                      role={issueFeedback.kind === 'error' ? 'alert' : 'status'}
                      className={`rounded-ctl border px-3 py-2 text-xs ${
                        issueFeedback.kind === 'success'
                          ? 'border-status-success/40 bg-status-success/10 text-status-success'
                          : 'border-status-error/40 bg-status-error/10 text-status-error'
                      }`}
                    >
                      {issueFeedback.message}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={reportingIssue}
                      className="tape-deck-btn h-8 px-3 text-micro text-amber disabled:opacity-50"
                    >
                      {reportingIssue ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{reportingIssue ? 'Submitting…' : 'Submit issue'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
