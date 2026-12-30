import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  ListMusic,
  Music,
  Pause,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import type { MusicPlaylist, MusicPlaylistTrack } from '@homelobby/shared';
import { useOpenTitleDetail } from '../../../actions';
import { musicRef } from '../../../detail';
import {
  useTrackseerrRequests,
  type PlaylistTracksTotals,
  type TrackseerrSubTab,
} from '../../../hooks';
import { keepInView, safeHref } from '../../../lib';
import { fetchAccountSummary } from '../../../services/accountApi';
import { ConfirmButton, OnboardingBanner, ViewToolbar, useToast } from '../../../components/ui';
import { consumeRequestsFocus } from '../../../navigation/requestsFocus';
import { AddPlaylistModal } from './AddPlaylistModal';
import { MusicDetailModal } from './MusicDetailModal';
import { PlexPlaylistsGroup } from './PlexPlaylistsGroup';
import { PlaylistTrackList } from './PlaylistTrackList';
import {
  MAX_BATCH_TRACKS,
  buildBatchItems,
  describePlaylistCounts,
  markRequested,
  selectAllRequestable,
  toTrackRequest,
  toggleSelection,
  type PlaylistTrackEntry,
} from './playlistSelection';
import { TrackseerrConcertsTab } from './TrackseerrConcertsTab';
import { TrackseerrMixesTab } from './TrackseerrMixesTab';

export interface TrackseerrRequestsPanelProps {
  readonly active: boolean;
  readonly isAdmin?: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly onOpenAccount?: () => void;
}

const SUB_TABS: ReadonlyArray<{
  readonly id: Extract<TrackseerrSubTab, 'playlists' | 'mixes' | 'concerts'>;
  readonly label: string;
}> = [
  { id: 'playlists', label: 'Playlists' },
  { id: 'mixes', label: 'Mixes' },
  { id: 'concerts', label: 'Concerts' },
];

type UnavailableReason = 'checking' | 'unlinked' | 'unconfigured' | 'unknown';

/**
 * The music endpoints answer `configured: false` both when TrackSeerr is not set up and when this
 * account is not linked to it. The account summary only lists integrations that are set up, so it
 * tells the two apart.
 */
function NotConfiguredCard({ isAdmin }: { readonly isAdmin: boolean }): JSX.Element {
  const [reason, setReason] = useState<UnavailableReason>('checking');

  useEffect(() => {
    let cancelled = false;
    fetchAccountSummary()
      .then((summary) => {
        if (cancelled) return;
        setReason(summary.integrations.trackseerr === undefined ? 'unconfigured' : 'unlinked');
      })
      .catch((err: unknown) => {
        console.warn(
          'Could not check the TrackSeerr account link',
          err instanceof Error ? err.message : err,
        );
        if (!cancelled) setReason('unknown');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      aria-busy={reason === 'checking' ? 'true' : undefined}
      className="min-h-[8rem] rounded-card border border-line bg-card p-6 text-center"
    >
      <Music className="mx-auto h-8 w-8 text-amber/70" aria-hidden="true" />
      {reason === 'unlinked' ? (
        <p className="mt-2 text-sm font-medium text-ink">
          Your account isn&apos;t linked to TrackSeerr yet. Ask the server admin to add you.
        </p>
      ) : reason === 'unconfigured' ? (
        <>
          <p className="mt-2 text-sm font-medium text-ink">TrackSeerr is not configured yet</p>
          <p className="mt-1 text-xs text-ink-secondary">
            {isAdmin
              ? 'Set TRACKSEERR_URL and TRACKSEERR_API_KEY on the Home Lobby container to browse playlists and concerts here.'
              : 'Ask the server admin to set it up.'}
          </p>
        </>
      ) : reason === 'unknown' ? (
        <p className="mt-2 text-sm font-medium text-ink">
          Music is unavailable for your account right now.
        </p>
      ) : null}
    </div>
  );
}

function MusicPlaylistsSection({
  playlists,
  loading,
  mutating,
  selectedPlaylistId,
  playlistTracks,
  playlistTracksTotals,
  playlistTracksLoading,
  trackseerrUrl,
  requestingId,
  onSelectPlaylist,
  onTogglePlaylist,
  onDeletePlaylist,
  onRequestTrack,
  onRequestBatch,
  batchRequesting,
}: {
  readonly playlists: MusicPlaylist[];
  readonly loading: boolean;
  readonly mutating: boolean;
  readonly selectedPlaylistId: string | null;
  readonly playlistTracks: MusicPlaylistTrack[];
  readonly playlistTracksTotals: PlaylistTracksTotals | null;
  readonly playlistTracksLoading: boolean;
  readonly trackseerrUrl: string | null;
  readonly requestingId: string | null;
  readonly onSelectPlaylist: (id: string) => void;
  readonly onTogglePlaylist: (playlistId: string, enabled: boolean) => Promise<void>;
  readonly onDeletePlaylist: (playlistId: string) => Promise<void>;
  readonly onRequestTrack: (
    track: MusicPlaylistTrack,
    key: string,
    playlistId: string,
  ) => Promise<boolean>;
  readonly onRequestBatch: (tracks: MusicPlaylistTrack[]) => Promise<boolean>;
  readonly batchRequesting: boolean;
}): JSX.Element {
  const [requestedTrackKeys, setRequestedTrackKeys] = useState<ReadonlySet<string>>(new Set());

  const [selectedTrackKeys, setSelectedTrackKeys] = useState<ReadonlySet<string>>(new Set());
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const setCardRef = useCallback((id: string, el: HTMLDivElement | null): void => {
    if (el) cardRefs.current.set(id, el);
    else cardRefs.current.delete(id);
  }, []);

  const handleAnchoredSelect = useCallback(
    (id: string): void => {
      keepInView(cardRefs.current.get(id) ?? null, () => {
        onSelectPlaylist(id);
      });
    },
    [onSelectPlaylist],
  );

  useEffect(() => {
    setSelectedTrackKeys(new Set());
  }, [selectedPlaylistId]);

  const handleRequestSelected = async (entries: readonly PlaylistTrackEntry[]): Promise<void> => {
    const chosen = entries.filter((entry) => selectedTrackKeys.has(entry.key));
    const ok = await onRequestBatch(chosen.map((entry) => entry.track));
    if (ok) {
      setRequestedTrackKeys((prev) => {
        const next = new Set(prev);
        for (const entry of chosen) {
          next.add(entry.key);
        }
        return next;
      });
      setSelectedTrackKeys(new Set());
    }
  };

  const handleRequestMissing = async (entries: readonly PlaylistTrackEntry[]): Promise<void> => {
    const chosen = entries.filter((entry) => entry.track.requestable).slice(0, MAX_BATCH_TRACKS);
    const ok = await onRequestBatch(chosen.map((entry) => entry.track));
    if (ok) {
      setRequestedTrackKeys((prev) => {
        const next = new Set(prev);
        for (const entry of chosen) {
          next.add(entry.key);
        }
        return next;
      });
      setSelectedTrackKeys(new Set());
    }
  };

  const handleRequest = async (
    track: MusicPlaylistTrack,
    key: string,
    playlistId: string,
  ): Promise<void> => {
    const ok = await onRequestTrack(track, key, playlistId);
    if (ok) {
      setRequestedTrackKeys((prev) => new Set(prev).add(key));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          Synced Playlists ({playlists.length})
        </h2>
        {(() => {
          const safeTrackseerrUrl = safeHref(trackseerrUrl);
          return safeTrackseerrUrl ? (
            <a
              href={safeTrackseerrUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tape-deck-btn h-8 px-2.5 text-micro text-amber"
            >
              <span>Open in TrackSeerr</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : null;
        })()}
      </div>

      {loading && playlists.length === 0 ? (
        <div
          aria-busy="true"
          aria-label="Loading playlists"
          className="grid min-h-[10rem] grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
        >
          <div className="h-28 animate-pulse rounded-card border border-line bg-card" />
          <div className="h-28 animate-pulse rounded-card border border-line bg-card" />
          <div className="h-28 animate-pulse rounded-card border border-line bg-card" />
        </div>
      ) : playlists.length === 0 ? (
        <div className="rounded-card border border-line bg-card p-6 text-center">
          <ListMusic className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-ink">
            No synced playlists found
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {playlists.map((pl) => {
            const isSelected = selectedPlaylistId === pl.id;
            const entries: PlaylistTrackEntry[] = isSelected
              ? playlistTracks.map((track, index) => {
                  const key = `pl:${pl.id}:${index}:${track.title}`;
                  return { key, track: requestedTrackKeys.has(key) ? markRequested(track) : track };
                })
              : [];
            const requestableEntries = entries.filter((e) => e.track.requestable);
            const allSelected =
              requestableEntries.length > 0 &&
              requestableEntries.every((e) => selectedTrackKeys.has(e.key));
            const countsLine = describePlaylistCounts(pl);
            return (
              <div
                key={pl.id}
                ref={(el) => setCardRef(pl.id, el)}
                className={`flex flex-col rounded-card border bg-card ${
                  isSelected ? 'border-amber/60' : 'border-line'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleAnchoredSelect(pl.id)}
                  className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-card-hover"
                >
                  <div className="aspect-square w-14 shrink-0 overflow-hidden rounded-ctl border border-line-subtle bg-surface">
                    {pl.posterUrl ? (
                      <img
                        src={pl.posterUrl}
                        alt={`Poster for ${pl.name}`}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-elevated">
                        <ListMusic className="h-6 w-6 text-amber/60" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-ink">
                        {pl.name}
                      </span>
                      <span className="rounded-ctl border border-line bg-surface px-1.5 py-0.5 text-micro uppercase tracking-wider text-ink-secondary">
                        {pl.service}
                      </span>
                      <span
                        className={`rounded-ctl border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${
                          pl.enabled
                            ? 'border-status-success/40 bg-status-success/10 text-status-success'
                            : 'border-line-subtle bg-surface text-ink-muted'
                        }`}
                      >
                        {pl.enabled ? 'Enabled' : 'Paused'}
                      </span>
                    </div>
                    <p className="mt-1 text-micro text-ink-secondary">
                      {countsLine ??
                        `${pl.trackCount} ${pl.trackCount === 1 ? 'track' : 'tracks'}`}
                    </p>
                    {pl.description && (
                      <p className="mt-0.5 line-clamp-1 text-micro text-ink-muted">
                        {pl.description}
                      </p>
                    )}
                  </div>
                </button>

                <div className="flex items-center justify-end gap-1.5 border-t border-line-subtle px-3 py-2">
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => {
                      void onTogglePlaylist(pl.id, !pl.enabled);
                    }}
                    aria-label={pl.enabled ? `Pause ${pl.name}` : `Resume ${pl.name}`}
                    className="tape-deck-btn h-7 px-2 text-micro"
                  >
                    {pl.enabled ? (
                      <Pause className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Play className="h-3 w-3 text-amber" aria-hidden="true" />
                    )}
                    <span>{pl.enabled ? 'Pause' : 'Resume'}</span>
                  </button>
                  <ConfirmButton
                    variant="danger"
                    disabled={mutating}
                    onConfirm={() => onDeletePlaylist(pl.id)}
                    ariaLabel={`Delete ${pl.name}`}
                    className="tape-deck-btn inline-flex h-7 items-center gap-1 px-2 text-micro text-status-error disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Delete</span>
                  </ConfirmButton>
                </div>

                {isSelected && (
                  <div className="border-t border-line-subtle bg-surface p-3">
                    {playlistTracksLoading ? (
                      <div
                        aria-busy="true"
                        aria-label="Loading playlist tracks"
                        className="min-h-[8rem] space-y-2"
                      >
                        <div className="h-8 animate-pulse rounded-ctl bg-elevated" />
                        <div className="h-8 animate-pulse rounded-ctl bg-elevated" />
                        <div className="h-8 animate-pulse rounded-ctl bg-elevated" />
                      </div>
                    ) : playlistTracks.length === 0 ? (
                      <p className="text-center text-micro text-ink-muted">
                        No tracks in this playlist.
                      </p>
                    ) : (
                      <PlaylistTrackList
                        playlistId={pl.id}
                        entries={entries}
                        totals={playlistTracksTotals}
                        selectedKeys={selectedTrackKeys}
                        requestingId={requestingId}
                        batchBusy={batchRequesting}
                        onToggle={(key) => setSelectedTrackKeys((prev) => toggleSelection(prev, key))}
                        onToggleAll={() =>
                          setSelectedTrackKeys(
                            allSelected
                              ? new Set()
                              : selectAllRequestable(entries, (e) => e.track.requestable),
                          )
                        }
                        onRequestOne={(entry) => {
                          void handleRequest(entry.track, entry.key, pl.id);
                        }}
                        onRequestSelected={() => {
                          void handleRequestSelected(entries);
                        }}
                        onRequestMissing={() => {
                          void handleRequestMissing(entries);
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <PlexPlaylistsGroup active />
    </div>
  );
}

export function TrackseerrRequestsPanel({
  active,
  isAdmin = false,
  csrfToken,
  userId,
  onOpenAccount,
}: TrackseerrRequestsPanelProps): JSX.Element {
  const toast = useToast();
  const openTitleDetail = useOpenTitleDetail();
  const state = useTrackseerrRequests(active, csrfToken, userId);
  const [addPlaylistOpen, setAddPlaylistOpen] = useState<boolean>(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastErrorRef = useRef<string | null>(null);

  // Consume a pending "open this playlist" deep link when the panel becomes active.
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    if (!active) {
      return;
    }
    const focus = consumeRequestsFocus('music');
    if (focus === null || focus.section !== 'playlists') {
      return;
    }
    const current = stateRef.current;
    current.setSubTab('playlists');
    if (focus.itemId !== undefined && current.selectedPlaylistId !== focus.itemId) {
      current.selectPlaylist(focus.itemId);
    }
  }, [active]);

  const isDetailOpen =
    state.detail !== null || state.detailLoading || state.detailError !== null;
  const activeTab =
    state.subTab === 'concerts' ? 'concerts' : state.subTab === 'mixes' ? 'mixes' : 'playlists';
  const refreshing =
    state.loading || state.requestsLoading || state.playlistsLoading || state.accountLoading;
  const showInitialPlaylistsError =
    state.error !== null &&
    activeTab === 'playlists' &&
    state.playlists.length === 0 &&
    !state.playlistsLoading;

  useEffect(() => {
    if (state.playlistFeedback) {
      toast.success(state.playlistFeedback);
      state.clearPlaylistFeedback();
    }
  }, [state.playlistFeedback, state.clearPlaylistFeedback, toast]);

  useEffect(() => {
    if (state.error && !showInitialPlaylistsError && state.error !== lastErrorRef.current) {
      toast.error(state.error);
    }
    lastErrorRef.current = state.error;
  }, [state.error, showInitialPlaylistsError, toast]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 empty:hidden [&:not(:empty)]:pb-3">
        <OnboardingBanner placement="music" csrfToken={csrfToken} />
      </div>
      <div className="shrink-0 pb-4">
        <ViewToolbar
        left={
          <nav
            aria-label="TrackSeerr sections"
            className="tape-transport-bay flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            {SUB_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => state.setSubTab(tab.id)}
                  className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro sm:text-xs"
                >
                  {isActive && <span className="tape-deck-indicator" aria-hidden="true" />}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        }
        right={
          activeTab === 'playlists' && state.configured !== false ? (
            <button
              type="button"
              onClick={() => setAddPlaylistOpen(true)}
              className="tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-micro text-amber"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add playlist</span>
            </button>
          ) : undefined
        }
        onRefresh={state.refresh}
        refreshing={refreshing}
        refreshLabel="Refresh music"
      />
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto">
      {showInitialPlaylistsError && state.error && (
        <div
          role="alert"
          className="rounded-card border border-status-error/40 bg-status-error/10 px-4 py-2.5 text-xs text-status-error"
        >
          {state.error}
        </div>
      )}

      {state.configured === false ? (
        <NotConfiguredCard isAdmin={isAdmin} />
      ) : activeTab === 'playlists' ? (
        <MusicPlaylistsSection
          playlists={state.playlists}
          loading={state.playlistsLoading}
          mutating={state.playlistMutating}
          selectedPlaylistId={state.selectedPlaylistId}
          playlistTracks={state.playlistTracks}
          playlistTracksTotals={state.playlistTracksTotals}
          playlistTracksLoading={state.playlistTracksLoading}
          trackseerrUrl={state.trackseerrUrl}
          requestingId={state.requestingId}
          onSelectPlaylist={state.selectPlaylist}
          onTogglePlaylist={state.togglePlaylist}
          onDeletePlaylist={state.removePlaylist}
          onRequestTrack={(track, key, playlistId) =>
            state.submitCustomRequest(toTrackRequest(track), key, playlistId).then((res) => res !== false)
          }
          onRequestBatch={(tracks) => state.submitBatchRequest(buildBatchItems(tracks))}
          batchRequesting={state.batchRequesting}
        />
      ) : activeTab === 'mixes' ? (
        <TrackseerrMixesTab
          active={active && activeTab === 'mixes'}
          csrfToken={csrfToken}
          onOpenAccount={onOpenAccount}
        />
      ) : (
        <TrackseerrConcertsTab
          active={active && activeTab === 'concerts'}
          csrfToken={csrfToken}
          userId={userId}
          onOpenAccount={onOpenAccount ?? (() => {})}
        />
      )}
      </div>

      <AddPlaylistModal
        open={addPlaylistOpen}
        submitting={state.playlistMutating}
        onSubmit={state.addPlaylist}
        onClose={() => setAddPlaylistOpen(false)}
      />

      <MusicDetailModal
        open={isDetailOpen}
        detail={state.detail}
        loading={state.detailLoading}
        error={state.detailError}
        requestingId={state.requestingId}
        csrfToken={csrfToken}
        onClose={state.closeDetail}
        onOpenAlbum={(albumId) =>
          openTitleDetail
            ? openTitleDetail(musicRef('album', albumId))
            : state.openDetail('album', albumId)
        }
        onOpenArtist={(artistId) =>
          openTitleDetail
            ? openTitleDetail(musicRef('artist', artistId))
            : state.openDetail('artist', artistId)
        }
        onRequestDiscoveryItem={state.submitRequest}
        onRequestCustom={state.submitCustomRequest}
        onRequestCancelled={state.reloadDetail}
      />
    </div>
  );
}
