import { ListPlus, Plus } from 'lucide-react';
import { StatusChip, ToolButton } from '../../ui';
import {
  MAX_BATCH_TRACKS,
  summarizeTracks,
  trackChip,
  type PlaylistTrackEntry,
  type TrackTotalsInput,
} from './playlistSelection';

export interface PlaylistTrackListProps {
  readonly playlistId: string;
  readonly entries: readonly PlaylistTrackEntry[];
  readonly totals: TrackTotalsInput | null;
  readonly selectedKeys: ReadonlySet<string>;
  readonly requestingId: string | null;
  readonly batchBusy: boolean;
  readonly onToggle: (key: string) => void;
  readonly onToggleAll: () => void;
  readonly onRequestOne: (entry: PlaylistTrackEntry) => void;
  readonly onRequestSelected: () => void;
  readonly onRequestMissing: () => void;
}

export function PlaylistTrackList({
  playlistId,
  entries,
  totals,
  selectedKeys,
  requestingId,
  batchBusy,
  onToggle,
  onToggleAll,
  onRequestOne,
  onRequestSelected,
  onRequestMissing,
}: PlaylistTrackListProps): JSX.Element {
  const requestable = entries.filter((entry) => entry.track.requestable);
  const summary = summarizeTracks(
    entries.map((entry) => entry.track),
    totals,
  );
  const count = selectedKeys.size;
  const allSelected = requestable.length > 0 && requestable.every((e) => selectedKeys.has(e.key));
  const overLimit = count > MAX_BATCH_TRACKS;
  const selectAllId = `pl-${playlistId}-select-all`;

  return (
    <div>
      <p className="pb-2 text-micro text-[var(--text-secondary)]" aria-live="polite">
        {summary.inLibrary} of {summary.total} in library · {summary.missing} missing
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-2">
          <input
            id={selectAllId}
            name={selectAllId}
            type="checkbox"
            checked={allSelected}
            disabled={requestable.length === 0 || batchBusy}
            onChange={onToggleAll}
            className="h-4 w-4 accent-amber"
          />
          <label htmlFor={selectAllId} className="text-micro text-[var(--text-secondary)]">
            Select all
          </label>
          <span className="text-micro text-[var(--text-muted)]" aria-live="polite">
            {count} selected
          </span>
        </div>
        <div className="flex items-center gap-2">
          {overLimit && (
            <span className="text-micro text-status-error">Up to {MAX_BATCH_TRACKS} at a time</span>
          )}
          <ToolButton
            icon={<ListPlus />}
            label={`Request missing (${requestable.length})`}
            disabled={requestable.length === 0 || batchBusy}
            onClick={onRequestMissing}
          />
          <ToolButton
            icon={<ListPlus />}
            label={`Request selected (${count})`}
            variant="accent"
            busy={batchBusy}
            busyLabel="Requesting..."
            disabled={count === 0 || overLimit}
            onClick={onRequestSelected}
          />
        </div>
      </div>
      <ul className="max-h-64 divide-y divide-[var(--border-subtle)] overflow-y-auto">
        {entries.map((entry) => {
          const { key, track } = entry;
          const busy = requestingId === key;
          const canRequest = track.requestable;
          const chip = trackChip(track);
          const checkId = `${playlistId}-${key}`;
          return (
            <li key={key} className="flex items-center gap-2 py-2 first:pt-2 last:pb-0">
              {canRequest ? (
                <input
                  id={checkId}
                  name={checkId}
                  type="checkbox"
                  aria-label={`Select ${track.title}`}
                  checked={selectedKeys.has(key)}
                  disabled={batchBusy}
                  onChange={() => onToggle(key)}
                  className="h-4 w-4 shrink-0 accent-amber"
                />
              ) : (
                <span className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                  {track.title}
                </p>
                <p className="truncate text-micro text-[var(--text-secondary)]">
                  {track.artist}
                  {track.album ? ` · ${track.album}` : ''}
                </p>
              </div>
              <StatusChip tone={chip.tone} label={chip.label} />
              {canRequest && (
                <button
                  type="button"
                  disabled={busy || batchBusy}
                  onClick={() => onRequestOne(entry)}
                  className="tape-deck-btn h-7 shrink-0 px-2 text-micro text-amber"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>{busy ? '...' : 'Request Track'}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
