import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { BANNER_SEVERITIES, type Announcement } from '@homelobby/shared';
import {
  createAnnouncement,
  deleteAnnouncement,
  fetchAnnouncements,
  updateAnnouncement,
} from '../services/bannersApi';
import { ListRow, StatusChip } from '../components/ui';
import { BANNER_TONES } from '../components/ui/BannerStack';
import {
  EMPTY_ANNOUNCEMENT_DRAFT,
  draftFromAnnouncement,
  inputFromDraft,
  validateDraft,
  type AnnouncementDraft,
} from './announcementForm';

const CONTROL_CLASS =
  'h-11 w-full rounded-[3px] border border-line bg-elevated px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';
const BUTTON_CLASS =
  'tape-deck-btn inline-flex h-11 items-center justify-center gap-1.5 px-4 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50';

export interface AnnouncementEditorProps {
  readonly idPrefix: string;
  readonly initial: AnnouncementDraft;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onSave: (draft: AnnouncementDraft) => void;
  readonly onCancel: () => void;
}

/** Inline editor shared by "new" and "edit". */
export function AnnouncementEditor({
  idPrefix,
  initial,
  saving,
  error,
  onSave,
  onCancel,
}: AnnouncementEditorProps): JSX.Element {
  const [draft, setDraft] = useState<AnnouncementDraft>(initial);
  const [touched, setTouched] = useState(false);
  const problem = validateDraft(draft);
  const set = <K extends keyof AnnouncementDraft>(key: K, value: AnnouncementDraft[K]): void =>
    setDraft((d) => ({ ...d, [key]: value }));
  const shown = error ?? (touched ? problem : null);

  return (
    <form
      className="space-y-3 border-t border-line-subtle pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        setTouched(true);
        if (problem === null) onSave(draft);
      }}
    >
      <div className="space-y-1">
        <label htmlFor={`${idPrefix}-severity`} className="text-xs text-ink-secondary">
          Severity
        </label>
        <select
          id={`${idPrefix}-severity`}
          value={draft.severity}
          disabled={saving}
          onChange={(e) => {
            const next = BANNER_SEVERITIES.find((s) => s === e.target.value);
            if (next) set('severity', next);
          }}
          className={CONTROL_CLASS}
        >
          {BANNER_SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {s === 'info' ? 'Notice' : s === 'warning' ? 'Warning' : 'Critical'}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${idPrefix}-title`} className="text-xs text-ink-secondary">
          Title
        </label>
        <input
          id={`${idPrefix}-title`}
          type="text"
          autoComplete="off"
          maxLength={120}
          value={draft.title}
          disabled={saving}
          onChange={(e) => set('title', e.target.value)}
          className={CONTROL_CLASS}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${idPrefix}-body`} className="text-xs text-ink-secondary">
          Message (plain text)
        </label>
        <textarea
          id={`${idPrefix}-body`}
          rows={3}
          maxLength={1000}
          value={draft.body}
          disabled={saving}
          onChange={(e) => set('body', e.target.value)}
          className="w-full rounded-[3px] border border-line bg-elevated p-3 text-xs text-ink focus:border-amber focus:outline-none disabled:opacity-50"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-starts`} className="text-xs text-ink-secondary">
            Shows from (optional)
          </label>
          <input
            id={`${idPrefix}-starts`}
            type="datetime-local"
            value={draft.startsAt}
            disabled={saving}
            onChange={(e) => set('startsAt', e.target.value)}
            className={CONTROL_CLASS}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${idPrefix}-ends`} className="text-xs text-ink-secondary">
            Hides at (optional)
          </label>
          <input
            id={`${idPrefix}-ends`}
            type="datetime-local"
            value={draft.endsAt}
            disabled={saving}
            onChange={(e) => set('endsAt', e.target.value)}
            className={CONTROL_CLASS}
          />
        </div>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-xs text-ink-secondary">
        <input
          type="checkbox"
          checked={draft.dismissible}
          disabled={saving}
          onChange={(e) => set('dismissible', e.target.checked)}
        />
        People can dismiss it
      </label>
      {shown ? (
        <div
          role="alert"
          className="break-words rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
        >
          {shown}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className={BUTTON_CLASS}>
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
          Save
        </button>
        <button type="button" disabled={saving} onClick={onCancel} className={BUTTON_CLASS}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function windowText(a: Announcement): string {
  const fmt = (iso: string): string => new Date(iso).toLocaleString();
  if (a.startsAt && a.endsAt) return `${fmt(a.startsAt)} to ${fmt(a.endsAt)}`;
  if (a.startsAt) return `From ${fmt(a.startsAt)}`;
  if (a.endsAt) return `Until ${fmt(a.endsAt)}`;
  return 'Always shown';
}

export interface AnnouncementsSectionProps {
  readonly csrfToken: string | null;
}

/** Admin list and inline editor for the announcement banners. */
export function AnnouncementsSection({ csrfToken }: AnnouncementsSectionProps): JSX.Element {
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** `'new'`, an announcement id, or null when no editor is open. */
  const [editing, setEditing] = useState<'new' | number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    setLoadError(null);
    fetchAnnouncements()
      .then((list) => {
        if (mountedRef.current) setItems(list);
      })
      .catch((err: unknown) => {
        console.error('Unable to load announcements', err);
        if (mountedRef.current) setLoadError(err instanceof Error ? err.message : 'Unable to load announcements.');
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = (action: () => Promise<void>, failure: string): void => {
    setSaving(true);
    setSaveError(null);
    action()
      .then(() => {
        if (mountedRef.current) setEditing(null);
        load();
      })
      .catch((err: unknown) => {
        console.error(failure, err);
        if (mountedRef.current) {
          setSaveError(`${failure}${err instanceof Error && err.message ? ` ${err.message}` : ''}`);
        }
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  };

  const save = (draft: AnnouncementDraft): void => {
    if (!csrfToken) return;
    const input = inputFromDraft(draft);
    const target = editing;
    run(async () => {
      if (typeof target === 'number') await updateAnnouncement(target, input, csrfToken);
      else await createAnnouncement(input, csrfToken);
    }, 'Could not save the announcement.');
  };

  const remove = (id: number): void => {
    if (!csrfToken) return;
    run(() => deleteAnnouncement(id, csrfToken), 'Could not delete the announcement.');
  };

  if (items === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
      >
        <span className="min-w-0 break-words">{loadError}</span>
        <button type="button" onClick={load} className={BUTTON_CLASS}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    ) : (
      <div className="flex items-center gap-2 py-6 text-xs text-ink-secondary">
        <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
        Loading announcements...
      </div>
    );
  }

  const canSave = csrfToken !== null;
  return (
    <div className="space-y-4">
      <p className="text-xs text-ink-secondary">
        Messages shown at the top of Discover for everyone. Incidents and maintenance from Uptime Kuma appear there on
        their own.
      </p>
      {editing === 'new' ? (
        <div className="rounded-[4px] border border-line-subtle bg-card p-3">
          <AnnouncementEditor
            idPrefix="announcement-new"
            initial={EMPTY_ANNOUNCEMENT_DRAFT}
            saving={saving}
            error={saveError}
            onSave={save}
            onCancel={() => setEditing(null)}
          />
        </div>
      ) : (
        <button
          type="button"
          disabled={!canSave || saving}
          onClick={() => {
            setSaveError(null);
            setEditing('new');
          }}
          className={BUTTON_CLASS}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          New announcement
        </button>
      )}
      {items.length === 0 ? (
        <p className="rounded-[4px] border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          No announcements yet.
        </p>
      ) : (
        <ul className="space-y-2" aria-label="Announcements">
          {items.map((a) => (
            <ListRow
              key={a.id}
              title={a.title}
              meta={windowText(a)}
              status={<StatusChip tone={BANNER_TONES[a.severity]} label={a.severity} />}
              tools={
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label={`Edit ${a.title}`}
                    disabled={!canSave || saving}
                    onClick={() => {
                      setSaveError(null);
                      setEditing(a.id);
                    }}
                    className={BUTTON_CLASS}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${a.title}`}
                    disabled={!canSave || saving}
                    onClick={() => remove(a.id)}
                    className={BUTTON_CLASS}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              }
            >
              {editing === a.id ? (
                <AnnouncementEditor
                  idPrefix={`announcement-${a.id}`}
                  initial={draftFromAnnouncement(a)}
                  saving={saving}
                  error={saveError}
                  onSave={save}
                  onCancel={() => setEditing(null)}
                />
              ) : null}
            </ListRow>
          ))}
        </ul>
      )}
      {editing === null && saveError ? (
        <div role="alert" className="break-words rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error">
          {saveError}
        </div>
      ) : null}
    </div>
  );
}
