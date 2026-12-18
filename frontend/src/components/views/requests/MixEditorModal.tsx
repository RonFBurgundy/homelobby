import { useEffect, useId, useState, type FormEvent } from 'react';
import { Plus, Save, Shuffle, X } from 'lucide-react';
import {
  CreateMusicMixRequestSchema,
  UpdateMusicMixRequestSchema,
  type CreateMusicMixRequest,
  type MusicMix,
  type MusicMixType,
  type UpdateMusicMixRequest,
} from '@homelobby/shared';
import { useHistoryLayer } from '../../../hooks/useHistoryLayer';

export interface MixFormState {
  readonly mixType: MusicMixType;
  readonly name: string;
  readonly seedArtist: string;
  readonly trackCount: string;
  /** Discovery share as a whole percent, 0-100. */
  readonly discoveryPercent: number;
  readonly seedWindowDays: string;
  /** Comma-separated genre list. */
  readonly excludedGenres: string;
  readonly autoAcquireMissing: boolean;
  readonly maxWeeklyAcquisitions: string;
  readonly enabled: boolean;
}

export type MixBuildResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

export const MIX_TYPE_OPTIONS: ReadonlyArray<{ readonly value: MusicMixType; readonly label: string }> = [
  { value: 'discover_weekly', label: 'Discover Weekly' },
  { value: 'daily_blend', label: 'Daily Blend' },
  { value: 'artist_radio', label: 'Artist Radio' },
];

export const DEFAULT_MIX_FORM: MixFormState = {
  mixType: 'discover_weekly',
  name: '',
  seedArtist: '',
  trackCount: '30',
  discoveryPercent: 70,
  seedWindowDays: '14',
  excludedGenres: '',
  autoAcquireMissing: false,
  maxWeeklyAcquisitions: '10',
  enabled: true,
};

export function mixToForm(mix: MusicMix): MixFormState {
  return {
    mixType: mix.mixType,
    name: mix.name,
    seedArtist: mix.seedArtist ?? '',
    trackCount: String(mix.trackCount),
    discoveryPercent: Math.round(mix.discoveryRatio * 100),
    seedWindowDays: String(mix.seedWindowDays),
    excludedGenres: mix.excludedGenres.join(', '),
    autoAcquireMissing: mix.autoAcquireMissing,
    maxWeeklyAcquisitions: String(mix.maxWeeklyAcquisitions),
    enabled: mix.enabled,
  };
}

export function parseGenres(raw: string): string[] {
  return raw
    .split(',')
    .map((g) => g.trim())
    .filter((g) => g.length > 0);
}

function toNumber(raw: string): number {
  return raw.trim().length === 0 ? Number.NaN : Number(raw);
}

function formatIssue(path: ReadonlyArray<PropertyKey>, message: string): string {
  const field = path.length > 0 ? String(path[0]) : '';
  return field ? `${field}: ${message}` : message;
}

export function buildMixPayload(form: MixFormState): MixBuildResult<CreateMusicMixRequest> {
  const isRadio = form.mixType === 'artist_radio';
  const seedArtist = form.seedArtist.trim();
  if (isRadio && seedArtist.length === 0) {
    return { ok: false, error: 'Artist Radio needs a seed artist.' };
  }
  const name = form.name.trim();
  const candidate: Record<string, unknown> = {
    mixType: form.mixType,
    trackCount: toNumber(form.trackCount),
    discoveryRatio: form.discoveryPercent / 100,
    excludedGenres: parseGenres(form.excludedGenres),
    autoAcquireMissing: form.autoAcquireMissing,
    maxWeeklyAcquisitions: toNumber(form.maxWeeklyAcquisitions),
    enabled: form.enabled,
  };
  if (name.length > 0) candidate.name = name;
  if (isRadio) candidate.seedArtist = seedArtist;
  else candidate.seedWindowDays = toNumber(form.seedWindowDays);

  const parsed = CreateMusicMixRequestSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue ? formatIssue(issue.path, issue.message) : 'Check the mix settings.' };
  }
  return { ok: true, value: parsed.data };
}

function sameList(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function buildMixUpdate(
  initial: MusicMix,
  form: MixFormState,
): MixBuildResult<UpdateMusicMixRequest> {
  const isRadio = initial.mixType === 'artist_radio';
  const changes: Record<string, unknown> = {};

  const name = form.name.trim();
  if (name.length > 0 && name !== initial.name) changes.name = name;

  if (isRadio) {
    const seed = form.seedArtist.trim();
    if (seed.length === 0) return { ok: false, error: 'Artist Radio needs a seed artist.' };
    if (seed !== (initial.seedArtist ?? '')) changes.seedArtist = seed;
  } else {
    const days = toNumber(form.seedWindowDays);
    if (days !== initial.seedWindowDays) changes.seedWindowDays = days;
  }

  const count = toNumber(form.trackCount);
  if (count !== initial.trackCount) changes.trackCount = count;

  const ratio = form.discoveryPercent / 100;
  if (Math.round(initial.discoveryRatio * 100) !== form.discoveryPercent) changes.discoveryRatio = ratio;

  const genres = parseGenres(form.excludedGenres);
  if (!sameList(genres, initial.excludedGenres)) changes.excludedGenres = genres;

  if (form.autoAcquireMissing !== initial.autoAcquireMissing) {
    changes.autoAcquireMissing = form.autoAcquireMissing;
  }
  const maxReq = toNumber(form.maxWeeklyAcquisitions);
  if (maxReq !== initial.maxWeeklyAcquisitions) changes.maxWeeklyAcquisitions = maxReq;
  if (form.enabled !== initial.enabled) changes.enabled = form.enabled;

  if (Object.keys(changes).length === 0) {
    return { ok: false, error: 'Nothing to save' };
  }
  const parsed = UpdateMusicMixRequestSchema.safeParse(changes);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue ? formatIssue(issue.path, issue.message) : 'Check the mix settings.' };
  }
  return { ok: true, value: parsed.data };
}

const LABEL_CLASS =
  'mb-1.5 block font-mono text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]';
const INPUT_CLASS =
  'h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian px-3 text-xs text-white placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none disabled:opacity-50';

export interface MixEditorModalProps {
  readonly open: boolean;
  readonly initial?: MusicMix;
  readonly submitting: boolean;
  /** Resolves to an error message to show in the modal, or null on success. */
  readonly onCreate: (payload: CreateMusicMixRequest) => Promise<string | null>;
  readonly onUpdate: (id: string, payload: UpdateMusicMixRequest) => Promise<string | null>;
  readonly onClose: () => void;
}

export function MixEditorModal({
  open,
  initial,
  submitting,
  onCreate,
  onUpdate,
  onClose,
}: MixEditorModalProps): JSX.Element | null {
  useHistoryLayer(open, onClose);
  const uid = useId();
  const [form, setForm] = useState<MixFormState>(DEFAULT_MIX_FORM);
  const [error, setError] = useState<string | null>(null);
  const editing = initial !== undefined;

  useEffect(() => {
    if (!open) return;
    setForm(initial ? mixToForm(initial) : DEFAULT_MIX_FORM);
    setError(null);
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const patch = (next: Partial<MixFormState>): void => setForm((prev) => ({ ...prev, ...next }));
  const isRadio = form.mixType === 'artist_radio';
  const id = (suffix: string): string => `${uid}-${suffix}`;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    if (initial) {
      const built = buildMixUpdate(initial, form);
      if (!built.ok) {
        setError(built.error);
        return;
      }
      const failure = await onUpdate(initial.id, built.value);
      if (failure) setError(failure);
      return;
    }
    const built = buildMixPayload(form);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    const failure = await onCreate(built.value);
    if (failure) setError(failure);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        className="flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:h-auto sm:max-h-[90dvh] sm:max-w-lg sm:rounded-[4px]"
      >
        <div className="flex items-center justify-between border-b border-line-subtle px-4 py-3">
          <div className="flex items-center gap-2">
            <Shuffle className="h-4 w-4 text-amber" aria-hidden="true" />
            <h2
              id={id('title')}
              className="font-mono text-xs font-bold uppercase tracking-wider text-white"
            >
              {editing ? 'Edit Mix' : 'New Mix'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mix editor"
            className="tape-deck-btn inline-flex h-8 w-8 items-center justify-center p-0 text-neutral-300"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="modal-body-scroll flex flex-1 flex-col justify-between gap-4 overflow-y-auto p-4"
        >
          <div className="space-y-4">
            <div>
              <label htmlFor={id('type')} className={LABEL_CLASS}>
                Type
              </label>
              <select
                id={id('type')}
                name="mixType"
                value={form.mixType}
                disabled={editing}
                onChange={(e) => {
                  const match = MIX_TYPE_OPTIONS.find((o) => o.value === e.target.value);
                  if (match) patch({ mixType: match.value });
                }}
                className={INPUT_CLASS}
              >
                {MIX_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            {isRadio && (
              <div>
                <label htmlFor={id('seed')} className={LABEL_CLASS}>
                  Seed artist
                </label>
                <input
                  id={id('seed')}
                  name="seedArtist"
                  type="text"
                  required
                  value={form.seedArtist}
                  onChange={(e) => patch({ seedArtist: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
            )}

            <div>
              <label htmlFor={id('name')} className={LABEL_CLASS}>
                Name
              </label>
              <input
                id={id('name')}
                name="mixName"
                type="text"
                maxLength={120}
                value={form.name}
                onChange={(e) => patch({ name: e.target.value })}
                placeholder="Optional, a default name is used if empty"
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor={id('count')} className={LABEL_CLASS}>
                Track count (5-100)
              </label>
              <input
                id={id('count')}
                name="trackCount"
                type="number"
                min={5}
                max={100}
                value={form.trackCount}
                onChange={(e) => patch({ trackCount: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor={id('ratio')} className={LABEL_CLASS}>
                Discovery vs familiar: {form.discoveryPercent}% new
              </label>
              <input
                id={id('ratio')}
                name="discoveryRatio"
                type="range"
                min={0}
                max={100}
                step={1}
                value={form.discoveryPercent}
                onChange={(e) => patch({ discoveryPercent: Number(e.target.value) })}
                className="w-full accent-amber"
              />
            </div>

            {!isRadio && (
              <div>
                <label htmlFor={id('window')} className={LABEL_CLASS}>
                  Listening window days (1-90)
                </label>
                <input
                  id={id('window')}
                  name="seedWindowDays"
                  type="number"
                  min={1}
                  max={90}
                  value={form.seedWindowDays}
                  onChange={(e) => patch({ seedWindowDays: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
            )}

            <div>
              <label htmlFor={id('genres')} className={LABEL_CLASS}>
                Excluded genres
              </label>
              <input
                id={id('genres')}
                name="excludedGenres"
                type="text"
                value={form.excludedGenres}
                onChange={(e) => patch({ excludedGenres: e.target.value })}
                placeholder="Comma-separated, e.g. country, metal"
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                id={id('acquire')}
                name="autoAcquireMissing"
                type="checkbox"
                checked={form.autoAcquireMissing}
                onChange={(e) => patch({ autoAcquireMissing: e.target.checked })}
                className="h-4 w-4 accent-amber"
              />
              <label htmlFor={id('acquire')} className="text-xs text-white">
                Auto-request missing tracks
              </label>
            </div>

            {form.autoAcquireMissing && (
              <div>
                <label htmlFor={id('maxreq')} className={LABEL_CLASS}>
                  Max requests per week (0-100)
                </label>
                <input
                  id={id('maxreq')}
                  name="maxWeeklyAcquisitions"
                  type="number"
                  min={0}
                  max={100}
                  value={form.maxWeeklyAcquisitions}
                  onChange={(e) => patch({ maxWeeklyAcquisitions: e.target.value })}
                  className={INPUT_CLASS}
                />
                <p className="mt-1.5 text-micro text-[var(--text-muted)]">
                  Counts against your request quota.
                </p>
              </div>
            )}

            {editing && (
              <div className="flex items-center gap-2">
                <input
                  id={id('enabled')}
                  name="enabled"
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                  className="h-4 w-4 accent-amber"
                />
                <label htmlFor={id('enabled')} className="text-xs text-white">
                  Enabled
                </label>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                {error}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line-subtle pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="tape-deck-btn h-8 px-3 text-micro text-neutral-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
            >
              {editing ? (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{submitting ? 'Saving...' : editing ? 'Save Mix' : 'Create Mix'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
