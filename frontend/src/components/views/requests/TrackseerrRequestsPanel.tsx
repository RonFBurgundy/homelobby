import { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  ListMusic,
  Music,
  Pause,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { MusicPlaylist, MusicPlaylistTrack } from '@homelobby/shared';
import {
  useTrackseerrRequests,
  type PlaylistTracksTotals,
  type TrackseerrSubTab,
} from '../../../hooks';
import { OnboardingBanner, ViewToolbar } from '../../../components/ui';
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

function NotConfiguredCard(): JSX.Element {
  return (
    <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
      <Music className="mx-auto h-8 w-8 text-amber/70" aria-hidden="true" />
      <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
        TrackSeerr is not configured yet
      </p>
      <p className="mt-1 text-xs text-[var(--text-secondary)]">
        Set TRACKSEERR_URL and TRACKSEERR_API_KEY on the Home Lobby container to browse playlists
        and concerts here.
      </p>
    </div>
  );
}

function MusicPlaylistsSection({
  playlists,
  loading,
  mutating,
  feedback,
  selectedPlaylistId,
  playlistTracks,
  playlistTracksTotals,
  playlistTracksLoading,
  trackseerrUrl,
  requestingId,
  onClearFeedback,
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
  readonly feedback: string | null;
  readonly selectedPlaylistId: string | null;
  readonly playlistTracks: MusicPlaylistTrack[];
  readonly playlistTracksTotals: PlaylistTracksTotals | null;
  readonly playlistTracksLoading: boolean;
  readonly trackseerrUrl: string | null;
  readonly requestingId: string | null;
  readonly onClearFeedback: () => void;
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
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
          Synced Playlists ({playlists.length})
        </h2>
        {trackseerrUrl && (
          <a
            href={trackseerrUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="tape-deck-btn h-8 px-2.5 text-micro text-amber"
          >
            <span>Open in TrackSeerr</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[4px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={onClearFeedback}
            aria-label="Dismiss playlist feedback"
            className="rounded-[3px] p-0.5 text-amber hover:bg-amber/20"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {loading && playlists.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          Loading playlists...
        </div>
      ) : playlists.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
          <ListMusic className="mx-auto h-7 w-7 text-amber/60" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">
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
                className={`flex flex-col rounded-[4px] border bg-[var(--bg-card)] ${
                  isSelected ? 'border-amber/60' : 'border-[var(--border-default)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectPlaylist(pl.id)}
                  className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-[var(--bg-card-hover)]"
                >
                  <div className="aspect-square w-14 shrink-0 overflow-hidden rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    {pl.posterUrl ? (
                      <img
                        src={pl.posterUrl}
                        alt={`Poster for ${pl.name}`}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[var(--bg-surface-elevated)]">
                        <ListMusic className="h-6 w-6 text-amber/60" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {pl.name}
                      </span>
                      <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]">
                        {pl.service}
                      </span>
                      <span
                        className={`rounded-[3px] border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${
                          pl.enabled
                            ? 'border-status-success/40 bg-status-success/10 text-status-success'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                        }`}
                      >
                        {pl.enabled ? 'Enabled' : 'Paused'}
                      </span>
                    </div>
                    <p className="mt-1 text-micro text-[var(--text-secondary)]">
                      {countsLine ??
                        `${pl.trackCount} ${pl.trackCount === 1 ? 'track' : 'tracks'}`}
                    </p>
                    {pl.description && (
                      <p className="mt-0.5 line-clamp-1 text-micro text-[var(--text-muted)]">
                        {pl.description}
                      </p>
                    )}
                  </div>
                </button>

                <div className="flex items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] px-3 py-2">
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
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => {
                      void onDeletePlaylist(pl.id);
                    }}
                    aria-label={`Delete ${pl.name}`}
                    className="tape-deck-btn h-7 px-2 text-micro text-status-error"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </div>

                {isSelected && (
                  <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                    {playlistTracksLoading ? (
                      <p className="text-center text-micro text-[var(--text-secondary)]">
                        Loading tracks...
                      </p>
                    ) : playlistTracks.length === 0 ? (
                      <p className="text-center text-micro text-[var(--text-muted)]">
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
  csrfToken,
  userId,
  onOpenAccount,
}: TrackseerrRequestsPanelProps): JSX.Element {
  const state = useTrackseerrRequests(active, csrfToken, userId);
  const [addPlaylistOpen, setAddPlaylistOpen] = useState<boolean>(false);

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
              <span>Add Playlist</span>
            </button>
          ) : undefined
        }
        onRefresh={state.refresh}
        refreshing={refreshing}
        refreshLabel="Refresh music"
      />
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
      {state.error && (
        <div
          role="alert"
          className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-4 py-2.5 text-xs text-status-error"
        >
          {state.error}
        </div>
      )}

      {state.configured === false ? (
        <NotConfiguredCard />
      ) : activeTab === 'playlists' ? (
        <MusicPlaylistsSection
          playlists={state.playlists}
          loading={state.playlistsLoading}
          mutating={state.playlistMutating}
          feedback={state.playlistFeedback}
          selectedPlaylistId={state.selectedPlaylistId}
          playlistTracks={state.playlistTracks}
          playlistTracksTotals={state.playlistTracksTotals}
          playlistTracksLoading={state.playlistTracksLoading}
          trackseerrUrl={state.trackseerrUrl}
          requestingId={state.requestingId}
          onClearFeedback={state.clearPlaylistFeedback}
          onSelectPlaylist={state.selectPlaylist}
          onTogglePlaylist={state.togglePlaylist}
          onDeletePlaylist={state.removePlaylist}
          onRequestTrack={(track, key, playlistId) =>
            state.submitCustomRequest(toTrackRequest(track), key, playlistId)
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
        onOpenAlbum={(albumId) => state.openDetail('album', albumId)}
        onOpenArtist={(artistId) => state.openDetail('artist', artistId)}
        onRequestDiscoveryItem={state.submitRequest}
        onRequestCustom={state.submitCustomRequest}
      />
    </div>
  );
}
