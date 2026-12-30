import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Loader2, Pencil, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { BANNER_SEVERITIES, type Announcement } from '@homelobby/shared';
import {
  createAnnouncement,
  deleteAnnouncement,
  fetchAnnouncements,
  updateAnnouncement,
} from '../services/bannersApi';
import { keepInView, removeById, replaceById } from '../lib';
import { ConfirmButton, Field, ListRow, Modal, StatusChip, ToolButton, ToolTray, useToast } from '../components/ui';
import { BANNER_TONES } from '../components/ui/BannerStack';
import {
  EMPTY_ANNOUNCEMENT_DRAFT,
  draftFromAnnouncement,
  inputFromDraft,
  validateDraft,
  type AnnouncementDraft,
} from './announcementForm';

const CONTROL_CLASS =
  'h-11 w-full rounded-ctl border border-line bg-elevated px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';
const CANCEL_BUTTON_CLASS =
  'tape-deck-btn inline-flex h-9 items-center justify-center gap-1.5 px-4 text-xs disabled:cursor-not-allowed disabled:opacity-50';
const SAVE_BUTTON_CLASS =
  'tape-deck-btn inline-flex h-9 items-center justify-center gap-1.5 px-4 text-xs text-amber disabled:cursor-not-allowed disabled:opacity-50';

export interface AnnouncementEditorProps {
  readonly idPrefix: string;
  readonly initial: AnnouncementDraft;
  readonly saving: boolean;
  readonly onSave: (draft: AnnouncementDraft) => void;
  readonly onCancel: () => void;
  readonly formId?: string;
  readonly hideActions?: boolean;
}

/** Shared announcement form used inside the "New announcement" modal and inline row editor. */
export function AnnouncementEditor({
  idPrefix,
  initial,
  saving,
  onSave,
  onCancel,
  formId,
  hideActions = false,
}: AnnouncementEditorProps): JSX.Element {
  const [draft, setDraft] = useState<AnnouncementDraft>(initial);
  const [touched, setTouched] = useState(false);
  const problem = validateDraft(draft);
  const set = <K extends keyof AnnouncementDraft>(key: K, value: AnnouncementDraft[K]): void =>
    setDraft((d) => ({ ...d, [key]: value }));
  const shown = touched ? problem : null;

  return (
    <form
      id={formId}
      className={hideActions ? 'space-y-3' : 'mt-3 space-y-3'}
      onSubmit={(event) => {
        event.preventDefault();
        setTouched(true);
        if (problem === null) onSave(draft);
      }}
    >
      <div className="space-y-1">
        <Field label="Severity" htmlFor={`${idPrefix}-severity`}>
          <select
            id={`${idPrefix}-severity`}
            name="severity"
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
        </Field>
      </div>
      <div className="space-y-1">
        <Field label="Title" htmlFor={`${idPrefix}-title`}>
          <input
            id={`${idPrefix}-title`}
            name="title"
            type="text"
            autoComplete="off"
            maxLength={120}
            value={draft.title}
            disabled={saving}
            onChange={(e) => set('title', e.target.value)}
            className={CONTROL_CLASS}
          />
        </Field>
      </div>
      <div className="space-y-1">
        <Field label="Message (plain text)" htmlFor={`${idPrefix}-body`}>
          <textarea
            id={`${idPrefix}-body`}
            name="body"
            rows={3}
            maxLength={1000}
            value={draft.body}
            disabled={saving}
            onChange={(e) => set('body', e.target.value)}
            className="w-full rounded-ctl border border-line bg-elevated p-3 text-xs text-ink focus:border-amber focus:outline-none disabled:opacity-50"
          />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Field label="Shows from (optional)" htmlFor={`${idPrefix}-starts`}>
            <input
              id={`${idPrefix}-starts`}
              name="startsAt"
              type="datetime-local"
              value={draft.startsAt}
              disabled={saving}
              onChange={(e) => set('startsAt', e.target.value)}
              className={CONTROL_CLASS}
            />
          </Field>
        </div>
        <div className="space-y-1">
          <Field label="Hides at (optional)" htmlFor={`${idPrefix}-ends`}>
            <input
              id={`${idPrefix}-ends`}
              name="endsAt"
              type="datetime-local"
              value={draft.endsAt}
              disabled={saving}
              onChange={(e) => set('endsAt', e.target.value)}
              className={CONTROL_CLASS}
            />
          </Field>
        </div>
      </div>
      <label
        htmlFor={`${idPrefix}-dismissible`}
        className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-ink-secondary"
      >
        <input
          id={`${idPrefix}-dismissible`}
          name="dismissible"
          type="checkbox"
          checked={draft.dismissible}
          disabled={saving}
          onChange={(e) => set('dismissible', e.target.checked)}
          className="h-4 w-4 shrink-0 accent-amber disabled:opacity-50"
        />
        People can dismiss it
      </label>
      <p
        role={shown ? 'alert' : undefined}
        className="min-h-[1.25rem] break-words text-xs text-status-error"
      >
        {shown ?? ''}
      </p>
      {!hideActions && (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={saving} onClick={onCancel} className={CANCEL_BUTTON_CLASS}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cancel</span>
          </button>
          <button type="submit" disabled={saving} className={SAVE_BUTTON_CLASS}>
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{saving ? 'Saving…' : 'Save'}</span>
          </button>
        </div>
      )}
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

function AnnouncementsSkeleton(): JSX.Element {
  return (
    <ul aria-label="Loading announcements" aria-busy="true" className="space-y-2">
      {[0, 1, 2].map((idx) => (
        <li
          key={idx}
          className="h-[68px] animate-pulse rounded-card border border-line-subtle bg-card"
        />
      ))}
    </ul>
  );
}

export interface AnnouncementsSectionProps {
  readonly csrfToken: string | null;
}

/** Admin list and inline editor for the announcement banners. */
export function AnnouncementsSection({ csrfToken }: AnnouncementsSectionProps): JSX.Element {
  const toast = useToast();
  const baseId = useId();
  const createFormId = `${baseId}-announcement-create`;
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** Currently open inline row announcement id, or null when collapsed. */
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const mountedRef = useRef(true);
  const rowRefs = useRef<Map<number, HTMLLIElement>>(new Map());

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

  const closeInlineEditor = useCallback((anchorId: number | null): void => {
    const rowEl = anchorId !== null ? (rowRefs.current.get(anchorId) ?? null) : null;
    keepInView(rowEl, () => {
      setEditingId(null);
    });
  }, []);

  const toggleInlineEditor = useCallback(
    (id: number): void => {
      const rowEl = rowRefs.current.get(id) ?? null;
      keepInView(rowEl, () => {
        setCreating(false);
        setEditingId((prev) => (prev === id ? null : id));
      });
    },
    [],
  );

  const saveNew = (draft: AnnouncementDraft): void => {
    if (!csrfToken) return;
    setSaving(true);
    createAnnouncement(inputFromDraft(draft), csrfToken)
      .then((created) => {
        if (!mountedRef.current) return;
        setItems((prev) => (prev ? [created, ...prev] : [created]));
        setCreating(false);
        toast.success('Announcement created');
      })
      .catch((err: unknown) => {
        console.error('Could not save the announcement.', err);
        if (mountedRef.current) {
          toast.error(
            `Could not save the announcement.${err instanceof Error && err.message ? ` ${err.message}` : ''}`,
          );
        }
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  };

  const saveEdit = (id: number, draft: AnnouncementDraft): void => {
    if (!csrfToken) return;
    setSaving(true);
    updateAnnouncement(id, inputFromDraft(draft), csrfToken)
      .then((updated) => {
        if (!mountedRef.current) return;
        const rowEl = rowRefs.current.get(id) ?? null;
        keepInView(rowEl, () => {
          setItems((prev) => (prev ? replaceById(prev, updated) : [updated]));
          setEditingId(null);
        });
        toast.success('Announcement saved');
      })
      .catch((err: unknown) => {
        console.error('Could not save the announcement.', err);
        if (mountedRef.current) {
          toast.error(
            `Could not save the announcement.${err instanceof Error && err.message ? ` ${err.message}` : ''}`,
          );
        }
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  };

  const remove = (id: number): Promise<void> => {
    if (!csrfToken) return Promise.resolve();
    setSaving(true);
    return deleteAnnouncement(id, csrfToken)
      .then(() => {
        if (!mountedRef.current) return;
        const rowEl = rowRefs.current.get(id) ?? null;
        keepInView(rowEl, () => {
          setItems((prev) => (prev ? removeById(prev, id) : prev));
          if (editingId === id) {
            setEditingId(null);
          }
        });
        toast.success('Announcement deleted');
      })
      .catch((err: unknown) => {
        console.error('Could not delete the announcement.', err);
        if (mountedRef.current) {
          toast.error(
            `Could not delete the announcement.${err instanceof Error && err.message ? ` ${err.message}` : ''}`,
          );
        }
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  };

  if (items === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
      >
        <span className="min-w-0 break-words">{loadError}</span>
        <button type="button" onClick={load} className={CANCEL_BUTTON_CLASS}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    ) : (
      <div className="space-y-4">
        <p className="text-xs text-ink-secondary">
          Messages shown at the top of Discover for everyone. Incidents and maintenance from Uptime Kuma appear there on
          their own.
        </p>
        <div className="h-9 w-40 animate-pulse rounded-ctl bg-elevated" />
        <AnnouncementsSkeleton />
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
      <button
        type="button"
        disabled={!canSave || saving}
        onClick={() => setCreating(true)}
        className={SAVE_BUTTON_CLASS}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>New announcement</span>
      </button>
      {items.length === 0 ? (
        <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          No announcements yet.
        </p>
      ) : (
        <ul className="space-y-2" aria-label="Announcements">
          {items.map((a) => {
            const isEditing = editingId === a.id;
            const editorId = `${baseId}-announcement-edit-${a.id}`;
            return (
              <li
                key={a.id}
                ref={(node) => {
                  if (node) {
                    rowRefs.current.set(a.id, node);
                  } else {
                    rowRefs.current.delete(a.id);
                  }
                }}
              >
                <ListRow
                  as="div"
                  title={a.title}
                  meta={windowText(a)}
                  status={<StatusChip tone={BANNER_TONES[a.severity]} label={a.severity} />}
                  tools={
                    <ToolTray>
                      <ToolButton
                        icon={<Pencil className="h-3.5 w-3.5" />}
                        label="Edit"
                        ariaLabel={`Edit ${a.title}`}
                        ariaExpanded={isEditing}
                        ariaControls={isEditing ? editorId : undefined}
                        variant={isEditing ? 'accent' : 'default'}
                        disabled={!canSave || saving}
                        onClick={() => toggleInlineEditor(a.id)}
                      />
                      <ConfirmButton
                        size="md"
                        variant="danger"
                        disabled={!canSave || saving}
                        ariaLabel={`Delete ${a.title}`}
                        onConfirm={() => remove(a.id)}
                        className="tape-deck-btn inline-flex items-center gap-1 text-tiny disabled:opacity-50 min-h-[40px] sm:min-h-0 px-2.5 py-1 text-ink-secondary hover:text-status-error"
                      >
                        <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">
                          <Trash2 className="h-3.5 w-3.5" />
                        </span>
                        <span className="hidden sm:inline">Delete</span>
                      </ConfirmButton>
                    </ToolTray>
                  }
                >
                  {isEditing ? (
                    <div id={editorId}>
                      <AnnouncementEditor
                        idPrefix={`announcement-${a.id}`}
                        initial={draftFromAnnouncement(a)}
                        saving={saving}
                        onSave={(draft) => saveEdit(a.id, draft)}
                        onCancel={() => closeInlineEditor(a.id)}
                      />
                    </div>
                  ) : null}
                </ListRow>
              </li>
            );
          })}
        </ul>
      )}
      <Modal
        open={creating}
        onClose={() => {
          if (!saving) setCreating(false);
        }}
        title="New announcement"
        size="md"
        dismissible={!saving}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setCreating(false)}
              className={CANCEL_BUTTON_CLASS}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </button>
            <button
              type="submit"
              form={createFormId}
              disabled={saving || !canSave}
              className={SAVE_BUTTON_CLASS}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{saving ? 'Saving…' : 'Save'}</span>
            </button>
          </div>
        }
      >
        <AnnouncementEditor
          idPrefix="announcement-new"
          formId={createFormId}
          hideActions
          initial={EMPTY_ANNOUNCEMENT_DRAFT}
          saving={saving}
          onSave={saveNew}
          onCancel={() => setCreating(false)}
        />
      </Modal>
    </div>
  );
}
