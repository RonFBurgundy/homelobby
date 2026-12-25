import { useEffect, useId, useState } from 'react';
import type { SeerrRequestRecord, SeerrSeasonInfo } from '@homelobby/shared';
import { fetchSeerrMediaDetail, updateSeerrRequestSeasons } from '../../../services';
import { useToast } from '../../ui';
import { seasonEditState } from './seasonEditState';

export interface SeerrSeasonEditorViewProps {
  readonly seasons: readonly SeerrSeasonInfo[];
  readonly current: readonly number[];
  readonly selected: readonly number[];
  readonly saving: boolean;
  readonly error: string | null;
  readonly onToggle: (seasonNumber: number) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

export function SeerrSeasonEditorView({
  seasons,
  current,
  selected,
  saving,
  error,
  onToggle,
  onSave,
  onCancel,
}: SeerrSeasonEditorViewProps): JSX.Element {
  const baseId = useId();
  const state = seasonEditState(seasons, current, selected);
  return (
    <fieldset className="mt-2 space-y-2 rounded-card border border-line-subtle bg-obsidian p-3">
      <legend className="px-1 text-micro uppercase tracking-wider text-ink-secondary">Seasons</legend>
      <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3">
        {seasons.map((season) => {
          const id = `${baseId}-s${season.seasonNumber}`;
          const available = season.status === 'available';
          const alreadyRequested = current.includes(season.seasonNumber);
          // Available seasons cannot be (re)requested; a requested+available season stays locked on.
          const checked = selected.includes(season.seasonNumber);
          return (
            <li key={season.seasonNumber} className="flex items-center gap-2 text-xs text-ink">
              <input
                id={id}
                name={`season-${season.seasonNumber}`}
                type="checkbox"
                checked={checked}
                disabled={available || saving}
                onChange={() => onToggle(season.seasonNumber)}
                className="h-4 w-4 accent-amber"
              />
              <label htmlFor={id} className="flex-1">
                {`Season ${season.seasonNumber} \u00b7 ${season.episodeCount} episodes`}
                {available ? (
                  <span className="ml-2 text-micro text-status-success">Available</span>
                ) : alreadyRequested ? (
                  <span className="ml-2 text-micro text-ink-muted">Requested</span>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onSave}
          disabled={!state.canSave || saving}
          aria-busy={saving ? 'true' : undefined}
          className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-ink disabled:opacity-50 sm:min-h-0"
        >
          {saving ? 'Saving\u2026' : 'Save'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-ink-secondary disabled:opacity-50 sm:min-h-0"
        >
          Cancel
        </button>
      </div>
      <div className="min-h-[1.25rem]">
        {error !== null && (
          <p role="alert" className="text-xs text-status-error">
            {error}
          </p>
        )}
      </div>
    </fieldset>
  );
}

export interface SeerrSeasonEditorProps {
  readonly requestId: number;
  readonly mediaId: number;
  readonly current: readonly number[];
  readonly csrfToken: string | null;
  readonly onSaved: (record: SeerrRequestRecord) => void;
  readonly onClose: () => void;
}

export function SeerrSeasonEditor({
  requestId,
  mediaId,
  current,
  csrfToken,
  onSaved,
  onClose,
}: SeerrSeasonEditorProps): JSX.Element {
  const toast = useToast();
  const [seasons, setSeasons] = useState<readonly SeerrSeasonInfo[] | null>(null);
  const [selected, setSelected] = useState<readonly number[]>(current);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSeerrMediaDetail('tv', mediaId)
      .then((detail) => {
        if (!cancelled) setSeasons(detail.seasons.filter((s) => s.seasonNumber > 0));
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Failed to load seasons.');
      });
    return () => {
      cancelled = true;
    };
  }, [mediaId]);

  const handleSave = (): void => {
    if (!csrfToken) {
      toast.error('Session token missing. Please reload the page.');
      return;
    }
    setSaving(true);
    updateSeerrRequestSeasons(requestId, [...selected].sort((a, b) => a - b), csrfToken)
      .then((record) => {
        setSaving(false);
        toast.success('Seasons updated.');
        onSaved(record);
      })
      .catch((err: unknown) => {
        setSaving(false);
        toast.error(err instanceof Error ? err.message : 'Failed to update seasons.');
      });
  };

  if (seasons === null) {
    return loadError !== null ? (
      <p role="alert" className="mt-2 text-xs text-status-error">
        {loadError}
      </p>
    ) : (
      <div
        aria-busy="true"
        aria-label="Loading seasons"
        className="mt-2 min-h-[9rem] space-y-2 rounded-card border border-line-subtle bg-obsidian p-3"
      >
        <div className="h-4 w-20 animate-pulse rounded-ctl bg-elevated" />
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
          <div className="h-5 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-5 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-5 animate-pulse rounded-ctl bg-elevated" />
        </div>
        <div className="h-7 w-28 animate-pulse rounded-ctl bg-elevated" />
      </div>
    );
  }

  return (
    <SeerrSeasonEditorView
      seasons={seasons}
      current={current}
      selected={selected}
      saving={saving}
      error={null}
      onToggle={(n) =>
        setSelected((prev) => (prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n]))
      }
      onSave={handleSave}
      onCancel={onClose}
    />
  );
}
