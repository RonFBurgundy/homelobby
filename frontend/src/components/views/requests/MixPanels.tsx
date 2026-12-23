import type { ReactNode } from 'react';
import type {
  MusicMix,
  MusicMixErrorCode,
  MusicMixResult,
  MusicMixTrack,
  MusicMixType,
} from '@homelobby/shared';
import { StatusChip, type StatusTone } from '../../ui';

export function mixTypeLabel(mixType: MusicMixType, seedArtist: string | null): string {
  switch (mixType) {
    case 'discover_weekly':
      return 'Discover Weekly';
    case 'daily_blend':
      return 'Daily Blend';
    case 'artist_radio':
      return `${seedArtist ?? 'Artist'} Radio`;
  }
}

export function formatMixMeta(mix: MusicMix): string {
  if (mix.lastGeneratedAt === null) {
    return `${mix.trackCount} tracks · never generated`;
  }
  const parsed = new Date(mix.lastGeneratedAt);
  const when = Number.isNaN(parsed.getTime()) ? mix.lastGeneratedAt : parsed.toLocaleDateString();
  return `${mix.trackCount} tracks · last generated ${when}`;
}

export function mixErrorMessage(code: MusicMixErrorCode | null): string {
  switch (code) {
    case 'insufficient_history':
      return 'TrackSeerr needs more listening history (or favourite artists) to build this mix.';
    case 'cooldown':
      return 'This mix was generated recently; try again in a few minutes.';
    case 'already_running':
      return 'This mix is already being generated.';
    case 'mix_limit':
      return "You've reached the maximum of 10 mixes.";
    case 'invalid':
      return 'Check the mix settings.';
    case 'music_unlinked':
      return 'Music features need a linked Plex account.';
    case null:
      return "Couldn't reach TrackSeerr. Try again.";
  }
}

export function formatResultSummary(result: MusicMixResult): string {
  return `${result.available} of ${result.total} in library · ${result.missing} missing · ${result.acquisitionsQueued} requested`;
}

function toneForTrackStatus(status: string): StatusTone {
  const s = status.toLowerCase();
  if (s.includes('available') || s.includes('library')) return 'success';
  if (s.includes('missing')) return 'attention';
  if (s.includes('request') || s.includes('queue') || s.includes('pending')) return 'info';
  return 'neutral';
}

export interface MixErrorCalloutProps {
  readonly code: MusicMixErrorCode | null;
  readonly onOpenAccount?: () => void;
}

export function MixErrorCallout({ code, onOpenAccount }: MixErrorCalloutProps): JSX.Element {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-status-error/40 bg-status-error/10 px-4 py-2.5 text-xs text-status-error"
    >
      <span>{mixErrorMessage(code)}</span>
      {code === 'insufficient_history' && onOpenAccount && (
        <button
          type="button"
          onClick={onOpenAccount}
          className="tape-deck-btn h-8 px-3 text-micro text-amber"
        >
          Set up favourite artists
        </button>
      )}
    </div>
  );
}

export function MixTrackList({ tracks }: { readonly tracks: ReadonlyArray<MusicMixTrack> }): JSX.Element {
  if (tracks.length === 0) {
    return <p className="text-xs text-[var(--text-secondary)]">No tracks.</p>;
  }
  return (
    <ul className="divide-y divide-line-subtle">
      {tracks.map((track, index) => (
        <li
          key={`${track.artist}-${track.title}-${index}`}
          className="flex items-center justify-between gap-2 py-1.5 text-xs"
        >
          <span className="min-w-0 truncate text-white">
            {track.artist} — {track.title}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            <StatusChip tone="neutral" label={track.origin} />
            {track.status !== null && (
              <StatusChip tone={toneForTrackStatus(track.status)} label={track.status} />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PanelShell({ children, label }: { readonly children: ReactNode; readonly label: string }): JSX.Element {
  return (
    <div
      aria-label={label}
      className="rounded-[4px] border border-line-subtle bg-obsidian p-3"
    >
      {children}
    </div>
  );
}

export function MixPreviewPanel({ tracks }: { readonly tracks: ReadonlyArray<MusicMixTrack> }): JSX.Element {
  return (
    <PanelShell label="Mix preview">
      <MixTrackList tracks={tracks} />
    </PanelShell>
  );
}

export interface MixResultPanelProps {
  readonly result: MusicMixResult | null;
  readonly generating?: boolean;
  readonly checking?: boolean;
  readonly onCheckResult?: () => void;
}

export function MixResultPanel({
  result,
  generating = false,
  checking = false,
  onCheckResult,
}: MixResultPanelProps): JSX.Element {
  return (
    <PanelShell label="Mix result">
      {generating && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[var(--text-secondary)]">
            Generating… this can take a few minutes.
          </p>
          {onCheckResult && (
            <button
              type="button"
              onClick={onCheckResult}
              disabled={checking}
              className="tape-deck-btn h-8 px-3 text-micro text-amber disabled:opacity-50"
            >
              {checking ? 'Checking...' : 'Check result'}
            </button>
          )}
        </div>
      )}
      {result === null ? (
        <p className="text-xs text-[var(--text-secondary)]">Not generated yet.</p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-white">{formatResultSummary(result)}</p>
            {result.synced && <StatusChip tone="success" label="Synced to Plex" />}
          </div>
          {result.syncError !== null && (
            <p role="alert" className="text-xs text-status-error">
              {result.syncError}
            </p>
          )}
          <MixTrackList tracks={result.tracks} />
        </div>
      )}
    </PanelShell>
  );
}
