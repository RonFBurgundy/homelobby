import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Check,
  Disc3,
  Music,
  Plus,
  User,
} from 'lucide-react';
import type {
  CreateMusicRequest,
  CreateMusicRequestResponse,
  MusicDetailResponse,
  MusicDetailTrack,
  MusicDiscoveryItem,
  RecentRequestItem,
} from '@homelobby/shared';
import {
  RowActions,
  TitleToolRow,
  musicDetailActionTarget,
  musicDetailTrackActionTarget,
  useOpenTitleDetail,
  useQuotaLookup,
  useRequestCancel,
  type CancelableRequest,
} from '../../../actions';
import { CANCEL_RECORD_ONLY_NOTE } from '../../../actions/cancelMessages';
import { existingRequestFromViewer } from '../../../requests/existingRequest';
import { musicRef } from '../../../detail';
import { favoriteArtistsStore } from '../../music/favoriteArtistsStore';
import {
  ArtistShowsSection,
  StoreLinksSection,
  releaseGroupMbidFromAlbumId,
} from './MusicShowsAndStores';
import { ConfirmButton, Modal, StatusChip, useToast } from '../../ui';
import { MusicArtistProfile, useMusicArtistProfile } from '../../music/artistProfile';
import { formatTrackDurationPlaceholder as formatDuration } from '../../../lib';
import { ApiError } from '../../../services';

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
  readonly existingRequest?: RecentRequestItem;
  readonly onClose: () => void;
  readonly onOpenAlbum: (albumId: string) => void;
  readonly onOpenArtist?: (artistId: string) => void;
  /** Throws or resolves false when the request did not go through. */
  readonly onRequestDiscoveryItem: (
    item: MusicDiscoveryItem,
  ) => Promise<void | boolean | CreateMusicRequestResponse>;
  /** Resolves false on failure. Returning the server's answer lets the window offer cancel. */
  readonly onRequestCustom: (
    input: CreateMusicRequest,
    key: string,
  ) => Promise<CreateMusicRequestResponse | boolean>;
  /** Runs after a request was cancelled from this window. */
  readonly onRequestCancelled?: () => void;
  /** When set, a secondary "View request" action is shown (opened from a Recently Requested card). */
  readonly onViewRequest?: () => void;
  /** Track to highlight and scroll into view, e.g. the one an issue was reported on. */
  readonly focusTrackId?: string;
}

function releaseYear(dateStr: string | null): string | null {
  if (!dateStr) {
    return null;
  }
  const match = /^(\d{4})/.exec(dateStr);
  return match?.[1] ?? null;
}

/** The request just submitted, carrying the server's own cancel flags. */
function pendingRequestFrom(res: CreateMusicRequestResponse | boolean): CancelableRequest | null {
  if (typeof res === 'boolean' || res.requestId === null) return null;
  return {
    id: `music:${res.requestId}`,
    sourceId: 'trackseerr',
    canCancel: res.canCancel,
    cancelRemovesRecordOnly: res.cancelRemovesRecordOnly,
  };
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
  existingRequest: openedRequest,
  onClose,
  onOpenAlbum,
  onOpenArtist,
  onRequestDiscoveryItem,
  onRequestCustom,
  onRequestCancelled,
  onViewRequest,
  focusTrackId,
}: MusicDetailModalProps): JSX.Element | null {
  const profileState = useMusicArtistProfile(
    open && !loading && detail?.kind === 'artist' ? detail.id : null,
  );
  useSyncExternalStore(
    favoriteArtistsStore.subscribe,
    favoriteArtistsStore.getSnapshot,
    favoriteArtistsStore.getSnapshot,
  );
  const toast = useToast();
  const openTitleDetail = useOpenTitleDetail();
  const handleOpenArtist = (artistId: string): void => {
    if (onOpenArtist) {
      onOpenArtist(artistId);
      return;
    }
    openTitleDetail?.(musicRef('artist', artistId));
  };
  const [requestedTrackIds, setRequestedTrackIds] = useState<ReadonlySet<string>>(new Set());
  const [albumRequestedLocally, setAlbumRequestedLocally] = useState<boolean>(false);
  const [localRequestingKey, setLocalRequestingKey] = useState<string | null>(null);
  const effectiveRequestingId = requestingId ?? localRequestingKey;
  const [submittedAlbum, setSubmittedAlbum] = useState<CancelableRequest | null>(null);
  const [submittedTracks, setSubmittedTracks] = useState<ReadonlyMap<string, CancelableRequest>>(
    () => new Map(),
  );
  const { isCancelled, controlFor, reset: resetCancelled } = useRequestCancel(csrfToken);
  const [submittedDiscography, setSubmittedDiscography] = useState<
    ReadonlyMap<string, CancelableRequest>
  >(() => new Map());
  const quotas = useQuotaLookup();
  const [requestedAlbumIds, setRequestedAlbumIds] = useState<ReadonlySet<string>>(new Set());
  const [sendingAlbumIds, setSendingAlbumIds] = useState<ReadonlySet<string>>(new Set());

  const focusedRef = useRef<HTMLLIElement | null>(null);
  const scrolledRef = useRef<boolean>(false);
  const hasFocused =
    focusTrackId !== undefined &&
    detail?.kind === 'album' &&
    detail.tracks.some((t) => t.id === focusTrackId);
  useEffect(() => {
    if (!hasFocused || scrolledRef.current) return;
    const el = focusedRef.current;
    if (el === null) return;
    scrolledRef.current = true;
    el.scrollIntoView({ block: 'center' });
  }, [hasFocused]);

  useEffect(() => {
    setRequestedTrackIds(new Set());
    setAlbumRequestedLocally(false);
    setLocalRequestingKey(null);
    setSubmittedAlbum(null);
    setSubmittedTracks(new Map());
    setRequestedAlbumIds(new Set());
    setSendingAlbumIds(new Set());
    setSubmittedDiscography(new Map());
    resetCancelled();
  }, [detail?.id, detail?.kind, resetCancelled]);

  if (!open) {
    return null;
  }

  // Without a request from the opener (Discover, Search), the title detail says what the viewer has open.
  const viewerRequest =
    openedRequest === undefined && detail?.viewerRequest
      ? existingRequestFromViewer(detail.viewerRequest, {
          domain: 'music',
          mediaType: detail.kind,
          externalId: detail.id,
          title: detail.title,
        })
      : undefined;
  const existingRequest = openedRequest ?? viewerRequest;
  const albumRequested =
    albumRequestedLocally ||
    (viewerRequest !== undefined &&
      !isCancelled(viewerRequest) &&
      resolveStatusBadge(detail?.status ?? null).requestable);

  const headerChip = detail
    ? resolveStatusBadge(albumRequested ? 'requested' : detail.status)
    : null;
  const year = detail ? releaseYear(detail.releaseDate) : null;
  const artistProfile = detail?.kind === 'artist' ? profileState.profile : null;
  const artistProfileLoading = detail?.kind === 'artist' && profileState.loading;

  const handleRequestAlbum = async (): Promise<boolean> => {
    if (!detail) {
      return false;
    }
    const key = `detail-album:${detail.id}`;
    if (effectiveRequestingId === key || albumRequestedLocally) {
      return false;
    }
    setLocalRequestingKey(key);
    try {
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
        setSubmittedAlbum(pendingRequestFrom(ok));
        toast.success(`Requested "${detail.title}".`);
      } else {
        toast.error('Unable to submit music request.');
      }
      return ok !== false;
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        setAlbumRequestedLocally(true);
      }
      throw err;
    } finally {
      setLocalRequestingKey((prev) => (prev === key ? null : prev));
    }
  };

  const handleRequestTrack = async (track: MusicDetailTrack): Promise<boolean> => {
    if (!detail) {
      return false;
    }
    const key = `detail-track:${track.id}`;
    if (effectiveRequestingId === key || requestedTrackIds.has(track.id)) {
      return false;
    }
    setLocalRequestingKey(key);
    try {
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
        const submitted = pendingRequestFrom(ok);
        if (submitted !== null) {
          setSubmittedTracks((prev) => new Map(prev).set(track.id, submitted));
        }
        toast.success(`Requested "${track.title}".`);
      } else {
        toast.error('Unable to submit music request.');
      }
      return ok !== false;
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        setRequestedTrackIds((prev) => new Set(prev).add(track.id));
      }
      throw err;
    } finally {
      setLocalRequestingKey((prev) => (prev === key ? null : prev));
    }
  };

  const handleRequestDiscographyAlbum = async (album: MusicDiscoveryItem): Promise<void> => {
    const markRequested = (): void => {
      setRequestedAlbumIds((prev) => new Set(prev).add(album.id));
    };
    setSendingAlbumIds((prev) => new Set(prev).add(album.id));
    try {
      const res = await onRequestDiscoveryItem(album);
      if (res === false) {
        toast.error('Unable to submit music request.');
        return;
      }
      markRequested();
      const submitted = typeof res === 'object' ? pendingRequestFrom(res) : null;
      if (submitted !== null) {
        setSubmittedDiscography((prev) => new Map(prev).set(album.id, submitted));
      }
      toast.success(`Requested "${album.title}".`);
      void quotas.refresh();
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_requested') {
        markRequested();
      }
      console.warn('[music] album request failed', err);
      toast.error(err instanceof Error ? err.message : 'Unable to submit music request.');
    } finally {
      setSendingAlbumIds((prev) => {
        const next = new Set(prev);
        next.delete(album.id);
        return next;
      });
    }
  };

  // The request just made here wins over the one the window was opened with.
  const windowControl =
    controlFor(submittedAlbum, {
      onCancelled: () => {
        setSubmittedAlbum(null);
        setAlbumRequestedLocally(false);
        onRequestCancelled?.();
      },
    }) ??
    controlFor(existingRequest, {
      onCancelled: () => {
        setAlbumRequestedLocally(false);
        onRequestCancelled?.();
      },
    });

  const trackControl = (track: MusicDetailTrack) =>
    controlFor(submittedTracks.get(track.id), {
      ariaLabel: `Cancel request for track ${track.title}`,
      onCancelled: () => {
        setSubmittedTracks((prev) => {
          const next = new Map(prev);
          next.delete(track.id);
          return next;
        });
        setRequestedTrackIds((prev) => {
          const next = new Set(prev);
          next.delete(track.id);
          return next;
        });
        onRequestCancelled?.();
      },
    });

  const discographyControl = (album: MusicDiscoveryItem) =>
    controlFor(submittedDiscography.get(album.id), {
      ariaLabel: `Cancel request for album ${album.title}`,
      onCancelled: () => {
        setSubmittedDiscography((prev) => {
          const next = new Map(prev);
          next.delete(album.id);
          return next;
        });
        setRequestedAlbumIds((prev) => {
          const next = new Set(prev);
          next.delete(album.id);
          return next;
        });
        onRequestCancelled?.();
      },
    });

  const detailActionTarget =
    detail !== null
      ? musicDetailActionTarget(detail, {
          requesting: effectiveRequestingId === `detail-album:${detail.id}`,
          requestedLocally: albumRequested,
          ...(existingRequest ? { existingRequest } : {}),
          ...(windowControl !== null ? { cancelControls: [windowControl] } : {}),
          onRequestAlbum: handleRequestAlbum,
          ...(onOpenArtist ? { onOpenArtist } : {}),
          ...(onViewRequest ? { onViewRequest } : {}),
        })
      : null;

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
            <div className="space-y-3">
              <MusicArtistProfile
                profile={artistProfile}
                onOpenAlbum={onOpenAlbum}
                onRequestCustom={async (input, key) =>
                  (await onRequestCustom(input, key)) !== false
                }
                onChanged={profileState.refetch}
              />
              {detailActionTarget !== null ? (
                <TitleToolRow target={detailActionTarget} csrfToken={csrfToken} />
              ) : null}
            </div>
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
                          onClick={() => handleOpenArtist(detail.artistDiscoveryId ?? detail.id)}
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

                {detailActionTarget !== null ? (
                  <TitleToolRow
                    target={detailActionTarget}
                    csrfToken={csrfToken}
                    className="pt-1"
                  />
                ) : null}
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
                    const busy = effectiveRequestingId === `detail-track:${track.id}`;
                    const trackNum = track.trackNumber ?? idx + 1;
                    const focused = hasFocused && track.id === focusTrackId;
                    const cancelControl = trackControl(track);

                    return (
                      <li
                        key={track.id}
                        ref={focused ? focusedRef : undefined}
                        {...(focused ? { 'aria-current': 'true' as const } : {})}
                        className={`flex items-center justify-between gap-3 px-3 py-2.5${
                          focused ? ' rounded-card ring-1 ring-amber bg-amber/10' : ''
                        }`}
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
                          {focused ? <StatusChip tone="attention" label="Reported" /> : null}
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
                          <RowActions
                            target={musicDetailTrackActionTarget(track, detail, {
                              requesting: busy,
                              requested: isRequested,
                              onRequest: () => handleRequestTrack(track),
                              ...(cancelControl !== null ? { cancelControl } : {}),
                            })}
                            csrfToken={csrfToken}
                          />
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
                    const requestedHere = requestedAlbumIds.has(album.id);
                    const chip = resolveStatusBadge(
                      requestedHere ? 'requested' : (album.status ?? album.requestStatus),
                    );
                    const albumYear = releaseYear(album.releaseDate);
                    const busy = requestingId === album.id || sendingAlbumIds.has(album.id);
                    const targetAlbumId = album.albumDiscoveryId ?? album.id;
                    const cancelControl = discographyControl(album);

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

                          {cancelControl !== null ? (
                            <ConfirmButton
                              size="sm"
                              variant="danger"
                              busy={cancelControl.busy}
                              ariaLabel={cancelControl.ariaLabel ?? cancelControl.label}
                              {...(cancelControl.recordOnly
                                ? { title: CANCEL_RECORD_ONLY_NOTE }
                                : {})}
                              onConfirm={cancelControl.onRun}
                              onError={(err) => {
                                console.warn('[music] cancel failed', err);
                                toast.error(
                                  err instanceof Error ? err.message : 'Unable to cancel request.',
                                );
                              }}
                              className="h-7 w-full justify-center px-2 text-micro"
                            >
                              Cancel request
                            </ConfirmButton>
                          ) : null}

                          {requestedHere ? (
                            <button
                              type="button"
                              disabled
                              aria-label={`Album ${album.title} requested`}
                              className="tape-deck-btn h-7 w-full justify-center px-2 text-micro"
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                              <span>Requested</span>
                            </button>
                          ) : chip.requestable ? (
                            <button
                              type="button"
                              disabled={busy}
                              aria-busy={busy}
                              aria-label={`Request album ${album.title}`}
                              onClick={() => {
                                void handleRequestDiscographyAlbum(album);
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
        </div>
      ) : null}
    </Modal>
  );
}
