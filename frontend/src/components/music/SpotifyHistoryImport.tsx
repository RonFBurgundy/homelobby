import { useId } from 'react';
import { Upload, X } from 'lucide-react';
import type { HistoryImportSourceInfo } from '@homelobby/shared';
import {
  isImportBusy,
  useSpotifyHistoryImport,
  type HistoryImportPhase,
} from '../../hooks/useSpotifyHistoryImport';
import { openOnboardingGuide } from '../../onboarding';
import { Field, Select, SettingsCard, fieldLabelClass } from '../ui';

export interface SpotifyHistoryImportProps {
  readonly csrfToken: string | null;
  readonly canSendToListenbrainz: boolean;
}

export interface SpotifyHistoryImportBodyProps {
  readonly sources: readonly HistoryImportSourceInfo[];
  readonly selectedSourceId: string;
  readonly onSourceChange: (sourceId: string) => void;
  readonly canSendToListenbrainz: boolean;
  readonly sendToListenbrainz: boolean;
  readonly onSendToListenbrainzChange: (checked: boolean) => void;
  readonly phase: HistoryImportPhase;
  readonly disabled: boolean;
  readonly onSelectFile: (file: File) => void;
  readonly onCancel: () => void;
  readonly onOpenGuide: (guideId: 'spotify-history' | 'ytmusic-history') => void;
}

export function formatImportDoneMessage(
  result: Extract<HistoryImportPhase, { readonly kind: 'done' }>,
): string {
  if (result.listenbrainzRequested || result.sentToListenbrainz > 0) {
    return `Done. ${result.imported} added, ${result.sentToListenbrainz} sent to ListenBrainz, ${result.duplicates} already here.`;
  }
  return `Done. ${result.imported} added, ${result.duplicates} already here.`;
}

export function formatSkippedShortMessage(skippedShort: number): string | null {
  return skippedShort > 0 ? `${skippedShort} plays under 30 seconds were skipped.` : null;
}

export function importProgressPercent(phase: HistoryImportPhase): number {
  switch (phase.kind) {
    case 'reading':
      return 0;
    case 'sending':
      return phase.totalBatches > 0 ? Math.round((phase.batchIndex / phase.totalBatches) * 100) : 0;
    case 'finishing':
      return phase.totalPlays > 0 ? Math.min(100, Math.round((phase.imported / phase.totalPlays) * 100)) : 100;
    case 'done':
      return 100;
    default:
      return 0;
  }
}

function progressLabel(phase: Extract<HistoryImportPhase, { readonly kind: 'reading' | 'sending' | 'finishing' }>): string {
  switch (phase.kind) {
    case 'reading':
      return `Reading files… ${phase.filesRead} files, ${phase.playsFound} plays found`;
    case 'sending':
      return `Sending… batch ${phase.batchIndex} of ${phase.totalBatches}`;
    case 'finishing':
      return `Finishing… ${phase.imported} of ${phase.totalPlays} plays processed`;
  }
}

export function SpotifyHistoryImportBody({
  sources,
  selectedSourceId,
  onSourceChange,
  canSendToListenbrainz,
  sendToListenbrainz,
  onSendToListenbrainzChange,
  phase,
  disabled,
  onSelectFile,
  onCancel,
  onOpenGuide,
}: SpotifyHistoryImportBodyProps): JSX.Element | null {
  const formId = useId();
  if (sources.length === 0) {
    return null;
  }

  const busy = isImportBusy(phase);
  const fileInputId = `${formId}-history-file`;
  const sourceSelectId = `${formId}-history-source`;
  const lbCheckboxId = `${formId}-send-lb`;
  const percent = importProgressPercent(phase);
  const supportsSpotify = sources.some((s) => s.formats.includes('spotify'));
  const supportsYtMusic = sources.some((s) => s.formats.includes('ytmusic'));

  return (
    <SettingsCard
      className="xl:col-span-2"
      icon={<Upload className="h-4 w-4 text-amber" aria-hidden="true" />}
      title="Import your listening history"
    >
      <div className="space-y-3">
        <p className="text-xs leading-relaxed text-ink-secondary">
          Pick the ZIP Spotify or Google Takeout emailed you. It&apos;s read on your device and only the list of plays is sent.
          {supportsSpotify ? (
            <>
              {' '}
              <a
                href="#/guides?guide=spotify-history"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenGuide('spotify-history');
                }}
                className="text-amber underline underline-offset-2 hover:text-ink"
              >
                How to get your Spotify data
              </a>
            </>
          ) : null}
          {supportsYtMusic ? (
            <>
              {' '}
              <a
                href="#/guides?guide=ytmusic-history"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenGuide('ytmusic-history');
                }}
                className="text-amber underline underline-offset-2 hover:text-ink"
              >
                How to get your YouTube Music data
              </a>
            </>
          ) : null}
        </p>

        {sources.length > 1 ? (
          <Field label="Import destination" htmlFor={sourceSelectId}>
            <Select
              id={sourceSelectId}
              name="historyImportSource"
              value={selectedSourceId}
              disabled={busy}
              onChange={(e) => onSourceChange(e.target.value)}
            >
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        {canSendToListenbrainz ? (
          <div className="flex items-center gap-2">
            <input
              id={lbCheckboxId}
              name="sendToListenbrainz"
              type="checkbox"
              checked={sendToListenbrainz}
              disabled={busy}
              onChange={(e) => onSendToListenbrainzChange(e.target.checked)}
              className="h-4 w-4 rounded-ctl border border-line bg-card accent-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber disabled:opacity-50"
            />
            <label htmlFor={lbCheckboxId} className="text-xs text-ink">
              Also send to my ListenBrainz
            </label>
          </div>
        ) : null}

        <div>
          <label htmlFor={fileInputId} className={fieldLabelClass}>
            Listening history file (.zip or .json)
          </label>
          <input
            id={fileInputId}
            name="historyFile"
            type="file"
            accept=".zip,.json"
            disabled={disabled || busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                onSelectFile(file);
              }
            }}
            className="block w-full rounded-ctl border border-line bg-card p-1.5 text-xs text-ink-secondary file:mr-3 file:cursor-pointer file:rounded-ctl file:border file:border-line file:bg-elevated file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-amber hover:file:border-amber/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-amber disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>

        {phase.kind === 'reading' || phase.kind === 'sending' || phase.kind === 'finishing' ? (
          <div className="space-y-2 rounded-ctl border border-line-subtle bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-ink">{progressLabel(phase)}</p>
              <button
                type="button"
                onClick={onCancel}
                className="tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-micro text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </button>
            </div>
            <div
              role="progressbar"
              aria-label="Listening history import progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 w-full overflow-hidden rounded-ctl border border-line-subtle bg-obsidian"
            >
              <div
                className="h-full bg-amber transition-all duration-150"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        ) : null}

        {phase.kind === 'done' ? (
          <div
            role="status"
            className="space-y-1 rounded-ctl border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-ink"
          >
            <p>{formatImportDoneMessage(phase)}</p>
            {phase.format === 'spotify' && formatSkippedShortMessage(phase.skippedShort) ? (
              <p className="text-ink-secondary">{formatSkippedShortMessage(phase.skippedShort)}</p>
            ) : null}
            {phase.format === 'ytmusic' ? (
              <p className="text-ink-secondary">
                YouTube Music doesn&apos;t record how long a song played, so every song you started counts, skips included.
              </p>
            ) : null}
          </div>
        ) : null}

        {phase.kind === 'empty' ? (
          <div
            role="status"
            className="space-y-1 rounded-ctl border border-line-subtle bg-card px-3 py-2 text-xs text-ink-secondary"
          >
            {phase.format === 'spotify' ? (
              <>
                <p>No plays of 30 seconds or longer were found.</p>
                {formatSkippedShortMessage(phase.skippedShort) ? (
                  <p>{formatSkippedShortMessage(phase.skippedShort)}</p>
                ) : null}
              </>
            ) : (
              <p>No YouTube Music plays were found.</p>
            )}
          </div>
        ) : null}

        {phase.kind === 'cancelled' ? (
          <p role="status" className="text-xs text-ink-secondary">
            Import cancelled.
          </p>
        ) : null}

        {phase.kind === 'error' ? (
          <p
            role="alert"
            className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {phase.message}
          </p>
        ) : null}
      </div>
    </SettingsCard>
  );
}

export function SpotifyHistoryImport({
  csrfToken,
  canSendToListenbrainz,
}: SpotifyHistoryImportProps): JSX.Element | null {
  const state = useSpotifyHistoryImport({ csrfToken, canSendToListenbrainz });
  if (!state.sourcesLoaded || state.sources.length === 0) {
    return null;
  }
  return (
    <SpotifyHistoryImportBody
      sources={state.sources}
      selectedSourceId={state.selectedSourceId}
      onSourceChange={state.setSelectedSourceId}
      canSendToListenbrainz={canSendToListenbrainz}
      sendToListenbrainz={state.sendToListenbrainz}
      onSendToListenbrainzChange={state.setSendToListenbrainz}
      phase={state.phase}
      disabled={!csrfToken}
      onSelectFile={(file) => {
        void state.startImport(file);
      }}
      onCancel={state.cancelImport}
      onOpenGuide={(guideId) => openOnboardingGuide(guideId)}
    />
  );
}
