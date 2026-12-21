import { useCallback, useEffect, useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type {
  OnboardingAction,
  OnboardingAdminResponse,
  OnboardingAdminTemplate,
  OnboardingExtraLink,
  OnboardingPlacement,
} from '@homelobby/shared';
import {
  ONBOARDING_ACTION_LABEL_MAX,
  ONBOARDING_EXTRA_LINKS_MAX,
  ONBOARDING_PLACEMENTS,
  ONBOARDING_PLACEMENTS_MAX,
  actionIsEditable,
  actionLabelCounter,
  bodyCounter,
  buildCreatePayload,
  buildTemplateUpdate,
  draftFromTemplate,
  emptyNewCardDraft,
  renderLimitedMarkdown,
  resetDraftField,
  slugifyOnboardingId,
  titleCounter,
  validateDraft,
  validateNewCardDraft,
  type CounterState,
  type NewCardDraft,
  type TemplateDraft,
} from '../../onboarding';
import {
  createAdminOnboardingTemplate,
  deleteAdminOnboardingTemplate,
  fetchAdminOnboarding,
  updateAdminOnboardingTemplate,
} from '../../services/onboardingApi';

export interface AdminOnboardingSectionProps {
  readonly csrfToken: string | null;
}

const INPUT_CLASS =
  'h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]';
const LABEL_CLASS = 'text-xs font-semibold text-[var(--text-primary)]';

function Counter({ state }: { readonly state: CounterState }): JSX.Element {
  return (
    <span
      className={`font-mono text-micro ${state.over ? 'text-status-error' : 'text-[var(--text-secondary)]'}`}
    >
      {state.label}
    </span>
  );
}

interface ActionFieldsEditorProps {
  readonly baseId: string;
  readonly actionLabel: string;
  readonly action: OnboardingAction;
  readonly extraLinks: readonly OnboardingExtraLink[];
  readonly onActionLabelChange: (value: string) => void;
  readonly onActionChange: (action: OnboardingAction) => void;
  readonly onExtraLinksChange: (links: OnboardingExtraLink[]) => void;
  readonly defaultActionLabel?: string;
  readonly defaultAction?: OnboardingAction;
  readonly defaultExtraLinks?: readonly OnboardingExtraLink[];
  readonly onResetActionLabel?: () => void;
  readonly onResetAction?: () => void;
  readonly onResetExtraLinks?: () => void;
}

function ActionFieldsEditor({
  baseId,
  actionLabel,
  action,
  extraLinks,
  onActionLabelChange,
  onActionChange,
  onExtraLinksChange,
  defaultActionLabel,
  defaultAction,
  defaultExtraLinks,
  onResetActionLabel,
  onResetAction,
  onResetExtraLinks,
}: ActionFieldsEditorProps): JSX.Element {
  const actionLabelId = `${baseId}-action-label`;
  const actionTypeId = `${baseId}-action-type`;
  const actionTargetId = `${baseId}-action-target`;
  const targetValue = action.type === 'link' ? action.url : action.type === 'route' ? action.route : '';

  const updateExtraLink = (index: number, field: 'label' | 'url', value: string): void => {
    const next = extraLinks.map((item, i) => (i === index ? { ...item, [field]: value } : item));
    onExtraLinksChange(next);
  };

  const addExtraLink = (): void => {
    if (extraLinks.length >= ONBOARDING_EXTRA_LINKS_MAX) return;
    onExtraLinksChange([...extraLinks, { label: '', url: '' }]);
  };

  const removeExtraLink = (index: number): void => {
    onExtraLinksChange(extraLinks.filter((_, i) => i !== index));
  };

  const actionChanged =
    defaultAction !== undefined && JSON.stringify(action) !== JSON.stringify(defaultAction);
  const extraLinksChanged =
    defaultExtraLinks !== undefined &&
    JSON.stringify(extraLinks) !== JSON.stringify(defaultExtraLinks);

  return (
    <div className="space-y-3 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={actionLabelId} className={LABEL_CLASS}>
            Primary button label
          </label>
          <span className="flex items-center gap-2">
            <Counter state={actionLabelCounter(actionLabel)} />
            {onResetActionLabel &&
              defaultActionLabel !== undefined &&
              actionLabel.trim() !== defaultActionLabel && (
                <button
                  type="button"
                  onClick={onResetActionLabel}
                  className="text-xs text-amber underline"
                >
                  Reset to default
                </button>
              )}
          </span>
        </div>
        <input
          id={actionLabelId}
          name="actionLabel"
          type="text"
          maxLength={ONBOARDING_ACTION_LABEL_MAX}
          value={actionLabel}
          onChange={(event) => onActionLabelChange(event.target.value)}
          placeholder="Open app"
          className={INPUT_CLASS}
        />
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className={LABEL_CLASS}>Action</span>
          {onResetAction && actionChanged && (
            <button type="button" onClick={onResetAction} className="text-xs text-amber underline">
              Reset to default
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[160px_minmax(0,1fr)]">
          <div>
            <label htmlFor={actionTypeId} className="sr-only">
              Action type
            </label>
            <select
              id={actionTypeId}
              name="actionType"
              value={action.type}
              onChange={(event) => {
                const nextType = event.target.value;
                if (nextType === 'link') {
                  onActionChange({ type: 'link', url: '' });
                } else if (nextType === 'route') {
                  onActionChange({ type: 'route', route: '#/' });
                }
              }}
              className={INPUT_CLASS}
            >
              <option value="link">Link</option>
              <option value="route">In-app route</option>
            </select>
          </div>
          <div>
            <label htmlFor={actionTargetId} className="sr-only">
              Action target
            </label>
            <input
              id={actionTargetId}
              name="actionTarget"
              type="text"
              value={targetValue}
              onChange={(event) => {
                const nextValue = event.target.value;
                if (action.type === 'link') {
                  onActionChange({ type: 'link', url: nextValue });
                } else if (action.type === 'route') {
                  onActionChange({ type: 'route', route: nextValue });
                }
              }}
              placeholder={action.type === 'link' ? 'https://…' : '#/account'}
              className={INPUT_CLASS}
            />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={LABEL_CLASS}>Extra links</span>
            {onResetExtraLinks && extraLinksChanged && (
              <button
                type="button"
                onClick={onResetExtraLinks}
                className="text-xs text-amber underline"
              >
                Reset to default
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={addExtraLink}
            disabled={extraLinks.length >= ONBOARDING_EXTRA_LINKS_MAX}
            className="tape-deck-btn h-8 px-2.5 text-micro text-amber disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Link</span>
          </button>
        </div>

        {extraLinks.length > 0 && (
          <div className="space-y-2">
            {extraLinks.map((link, index) => {
              const linkLabelId = `${baseId}-extra-label-${index}`;
              const linkUrlId = `${baseId}-extra-url-${index}`;
              return (
                <div
                  key={index}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]"
                >
                  <div>
                    <label htmlFor={linkLabelId} className="sr-only">
                      Extra link {index + 1} label
                    </label>
                    <input
                      id={linkLabelId}
                      name={`extraLinks[${index}].label`}
                      type="text"
                      maxLength={ONBOARDING_ACTION_LABEL_MAX}
                      value={link.label}
                      onChange={(event) => updateExtraLink(index, 'label', event.target.value)}
                      placeholder="Get the App"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label htmlFor={linkUrlId} className="sr-only">
                      Extra link {index + 1} URL
                    </label>
                    <input
                      id={linkUrlId}
                      name={`extraLinks[${index}].url`}
                      type="text"
                      value={link.url}
                      onChange={(event) => updateExtraLink(index, 'url', event.target.value)}
                      placeholder="https://… or #/guides"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeExtraLink(index)}
                    aria-label={`Remove extra link ${index + 1}`}
                    className="tape-deck-btn h-9 px-2.5 text-xs text-status-error"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

interface TemplateEditorProps {
  readonly template: OnboardingAdminTemplate;
  readonly csrfToken: string | null;
  readonly onSaved: (response: OnboardingAdminResponse) => void;
  readonly onDeleted: () => void;
}

export function TemplateEditor({
  template,
  csrfToken,
  onSaved,
  onDeleted,
}: TemplateEditorProps): JSX.Element {
  const baseId = useId();
  const [draft, setDraft] = useState<TemplateDraft>(() => draftFromTemplate(template));
  const [saving, setSaving] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(draftFromTemplate(template));
  }, [template]);

  const update = buildTemplateUpdate(template, draft);
  const validation = validateDraft(draft);
  const muted = !template.applicable;
  const editableAction = actionIsEditable(template.action);

  const handleSave = (): void => {
    if (!csrfToken || !update || validation) return;
    setSaving(true);
    setError(null);
    updateAdminOnboardingTemplate(template.id, update, csrfToken)
      .then(onSaved)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save this template.');
      })
      .finally(() => setSaving(false));
  };

  const togglePlacement = (placement: OnboardingPlacement): void => {
    const exists = draft.placements.includes(placement);
    if (exists) {
      setDraft({ ...draft, placements: draft.placements.filter((item) => item !== placement) });
      return;
    }
    if (draft.placements.length >= ONBOARDING_PLACEMENTS_MAX) return;
    setDraft({ ...draft, placements: [...draft.placements, placement] });
  };

  const handleDelete = (): void => {
    if (!csrfToken || !template.custom) return;
    if (typeof window !== 'undefined' && !window.confirm(`Delete custom card "${template.title}"?`)) {
      return;
    }
    setDeleting(true);
    setError(null);
    deleteAdminOnboardingTemplate(template.id, csrfToken)
      .then(onDeleted)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to delete this card.');
      })
      .finally(() => setDeleting(false));
  };

  return (
    <li
      className={`space-y-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4 ${muted ? 'opacity-60' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono text-micro uppercase tracking-wider text-[var(--text-secondary)]">
            {template.id} · {template.placements.join(', ')}
          </p>
          {muted && (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Not applicable — service not configured
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            role="switch"
            aria-checked={draft.enabled}
            aria-label={`Enable ${template.id}`}
            onClick={() => setDraft({ ...draft, enabled: !draft.enabled })}
            className={`tape-deck-btn h-8 px-3 text-micro ${draft.enabled ? 'text-amber' : 'text-neutral-300'}`}
          >
            {draft.enabled ? 'On' : 'Off'}
          </button>
          <span className="text-[var(--text-secondary)]">
            default: {template.enabledByDefault ? 'on' : 'off'}
          </span>
          {draft.enabled !== template.enabledByDefault && (
            <button
              type="button"
              onClick={() => setDraft(resetDraftField(template, draft, 'enabled'))}
              className="text-amber underline"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${baseId}-title`} className={LABEL_CLASS}>
            Title
          </label>
          <span className="flex items-center gap-2">
            <Counter state={titleCounter(draft.title)} />
            {draft.title.trim() !== template.defaultTitle && (
              <button
                type="button"
                onClick={() => setDraft(resetDraftField(template, draft, 'title'))}
                className="text-xs text-amber underline"
              >
                Reset to default
              </button>
            )}
          </span>
        </div>
        <input
          id={`${baseId}-title`}
          name="title"
          type="text"
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          className={INPUT_CLASS}
        />
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${baseId}-body`} className={LABEL_CLASS}>
            Body
          </label>
          <span className="flex items-center gap-2">
            <Counter state={bodyCounter(draft.body)} />
            {draft.body.trim() !== template.defaultBody && (
              <button
                type="button"
                onClick={() => setDraft(resetDraftField(template, draft, 'body'))}
                className="text-xs text-amber underline"
              >
                Reset to default
              </button>
            )}
          </span>
        </div>
        <textarea
          id={`${baseId}-body`}
          name="body"
          rows={4}
          value={draft.body}
          onChange={(event) => setDraft({ ...draft, body: event.target.value })}
          className="w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-2 text-xs text-[var(--text-primary)]"
        />
        <p className="text-micro text-[var(--text-secondary)]">
          Supports **bold**, *italic*, - lists and [links](https://example.com) or [app routes](#/guides).
        </p>
      </div>

      {template.custom ? (
        <fieldset className="space-y-1.5">
          <legend className={LABEL_CLASS}>Placements (1–{ONBOARDING_PLACEMENTS_MAX})</legend>
          <div className="flex flex-wrap gap-2">
            {ONBOARDING_PLACEMENTS.map((placement) => {
              const checkboxId = `${baseId}-placement-${placement}`;
              const checked = draft.placements.includes(placement);
              return (
                <label
                  key={placement}
                  htmlFor={checkboxId}
                  className="flex cursor-pointer items-center gap-1.5 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-micro text-[var(--text-primary)]"
                >
                  <input
                    id={checkboxId}
                    name={`placement-${placement}`}
                    type="checkbox"
                    checked={checked}
                    onChange={() => togglePlacement(placement)}
                    className="accent-[var(--accent-amber)]"
                  />
                  <span>{placement}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : (
        <p className="text-xs text-[var(--text-secondary)]">
          Placements: {template.placements.join(', ')}
        </p>
      )}

      {editableAction ? (
        <ActionFieldsEditor
          baseId={baseId}
          actionLabel={draft.actionLabel}
          action={draft.action}
          extraLinks={draft.extraLinks}
          onActionLabelChange={(actionLabel) => setDraft({ ...draft, actionLabel })}
          onActionChange={(action) => setDraft({ ...draft, action })}
          onExtraLinksChange={(extraLinks) => setDraft({ ...draft, extraLinks })}
          defaultActionLabel={template.defaultActionLabel}
          defaultAction={template.defaultAction}
          defaultExtraLinks={template.defaultExtraLinks}
          onResetActionLabel={() => setDraft(resetDraftField(template, draft, 'actionLabel'))}
          onResetAction={() => setDraft(resetDraftField(template, draft, 'action'))}
          onResetExtraLinks={() => setDraft(resetDraftField(template, draft, 'extraLinks'))}
        />
      ) : (
        <p className="text-xs text-[var(--text-secondary)]">Action is fixed</p>
      )}

      <div aria-label="Preview" className="rounded-[3px] border border-amber/30 bg-card p-3">
        <p className="font-mono text-xs font-bold uppercase tracking-wider text-white">
          {draft.title}
        </p>
        <div className="mt-1 text-xs text-[var(--text-secondary)]">
          {renderLimitedMarkdown(draft.body)}
        </div>
      </div>

      {(error ?? (update ? validation : null)) && (
        <p role="alert" className="text-xs text-status-error">
          {error ?? validation}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        {template.custom && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={deleting || saving || !csrfToken}
            className="tape-deck-btn h-9 px-4 text-xs text-status-error disabled:opacity-50"
          >
            {deleting ? 'Deleting...' : 'Delete'}
          </button>
        )}
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || deleting || !update || validation !== null || !csrfToken}
          className="tape-deck-btn h-9 px-4 text-xs text-amber disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </li>
  );
}

interface NewCardFormProps {
  readonly csrfToken: string | null;
  readonly onCreated: (response: OnboardingAdminResponse) => void;
  readonly onCancel: () => void;
}

export function NewCardForm({ csrfToken, onCreated, onCancel }: NewCardFormProps): JSX.Element {
  const baseId = useId();
  const [draft, setDraft] = useState<NewCardDraft>(() => emptyNewCardDraft());
  const [idEdited, setIdEdited] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const togglePlacement = (placement: OnboardingPlacement): void => {
    const exists = draft.placements.includes(placement);
    if (exists) {
      setDraft({ ...draft, placements: draft.placements.filter((p) => p !== placement) });
      return;
    }
    if (draft.placements.length >= ONBOARDING_PLACEMENTS_MAX) return;
    setDraft({ ...draft, placements: [...draft.placements, placement] });
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!csrfToken) return;
    const validation = validateNewCardDraft(draft);
    if (validation) {
      setError(validation);
      return;
    }
    setSubmitting(true);
    setError(null);
    createAdminOnboardingTemplate(buildCreatePayload(draft), csrfToken)
      .then((response) => {
        onCreated(response);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to create onboarding card.');
      })
      .finally(() => setSubmitting(false));
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-[4px] border border-amber/40 bg-[var(--bg-card)] p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-amber">
          New onboarding card
        </h3>
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          aria-label="Enable new card"
          onClick={() => setDraft({ ...draft, enabled: !draft.enabled })}
          className={`tape-deck-btn h-8 px-3 text-micro ${draft.enabled ? 'text-amber' : 'text-neutral-300'}`}
        >
          {draft.enabled ? 'On' : 'Off'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`${baseId}-new-title`} className={LABEL_CLASS}>
              Title
            </label>
            <Counter state={titleCounter(draft.title)} />
          </div>
          <input
            id={`${baseId}-new-title`}
            name="title"
            type="text"
            value={draft.title}
            onChange={(event) => {
              const title = event.target.value;
              setDraft((prev) => ({
                ...prev,
                title,
                id: idEdited ? prev.id : slugifyOnboardingId(title),
              }));
            }}
            placeholder="Get the Plex App"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${baseId}-new-id`} className={LABEL_CLASS}>
            Card ID
          </label>
          <input
            id={`${baseId}-new-id`}
            name="id"
            type="text"
            value={draft.id}
            onChange={(event) => {
              setIdEdited(true);
              setDraft({ ...draft, id: event.target.value });
            }}
            placeholder="get-the-plex-app"
            className={INPUT_CLASS}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={`${baseId}-new-service`} className={LABEL_CLASS}>
            Service slug
          </label>
          <input
            id={`${baseId}-new-service`}
            name="serviceSlug"
            type="text"
            value={draft.serviceSlug}
            onChange={(event) => setDraft({ ...draft, serviceSlug: event.target.value })}
            placeholder="plex"
            className={INPUT_CLASS}
          />
        </div>
      </div>

      <fieldset className="space-y-1.5">
        <legend className={LABEL_CLASS}>Placements (1–{ONBOARDING_PLACEMENTS_MAX})</legend>
        <div className="flex flex-wrap gap-2">
          {ONBOARDING_PLACEMENTS.map((placement) => {
            const checkboxId = `${baseId}-placement-${placement}`;
            const checked = draft.placements.includes(placement);
            return (
              <label
                key={placement}
                htmlFor={checkboxId}
                className="flex cursor-pointer items-center gap-1.5 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-micro text-[var(--text-primary)]"
              >
                <input
                  id={checkboxId}
                  name={`placement-${placement}`}
                  type="checkbox"
                  checked={checked}
                  onChange={() => togglePlacement(placement)}
                  className="accent-[var(--accent-amber)]"
                />
                <span>{placement}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${baseId}-new-body`} className={LABEL_CLASS}>
            Body
          </label>
          <Counter state={bodyCounter(draft.body)} />
        </div>
        <textarea
          id={`${baseId}-new-body`}
          name="body"
          rows={3}
          value={draft.body}
          onChange={(event) => setDraft({ ...draft, body: event.target.value })}
          className="w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-2 text-xs text-[var(--text-primary)]"
        />
        <p className="text-micro text-[var(--text-secondary)]">
          Supports **bold**, *italic*, - lists and [links](https://example.com) or [app routes](#/guides).
        </p>
      </div>

      <ActionFieldsEditor
        baseId={`${baseId}-new`}
        actionLabel={draft.actionLabel}
        action={draft.action}
        extraLinks={draft.extraLinks}
        onActionLabelChange={(actionLabel) => setDraft({ ...draft, actionLabel })}
        onActionChange={(action) => setDraft({ ...draft, action })}
        onExtraLinksChange={(extraLinks) => setDraft({ ...draft, extraLinks })}
      />

      {error && (
        <p role="alert" className="text-xs text-status-error">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="tape-deck-btn h-9 px-4 text-xs text-neutral-300 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting || !csrfToken}
          className="tape-deck-btn h-9 px-4 text-xs text-amber disabled:opacity-50"
        >
          {submitting ? 'Creating...' : 'Create card'}
        </button>
      </div>
    </form>
  );
}

export function AdminOnboardingSection({ csrfToken }: AdminOnboardingSectionProps): JSX.Element {
  const [data, setData] = useState<OnboardingAdminResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState<boolean>(false);

  const loadTemplates = useCallback((): Promise<void> => {
    return fetchAdminOnboarding()
      .then((response) => {
        setData(response);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Unable to load onboarding templates.');
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAdminOnboarding()
      .then((response) => {
        if (!cancelled) setData(response);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load onboarding templates.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section
      aria-label="Onboarding"
      className="space-y-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            Onboarding
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Cards shown to users until they act on or dismiss them. Toggle or reword each template.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewForm((prev) => !prev)}
          disabled={!csrfToken}
          className="tape-deck-btn h-8 px-3 text-micro text-amber disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New card</span>
        </button>
      </div>
      {showNewForm && (
        <NewCardForm
          csrfToken={csrfToken}
          onCreated={(response) => {
            setData(response);
            setShowNewForm(false);
          }}
          onCancel={() => setShowNewForm(false)}
        />
      )}
      {loadError && (
        <p role="alert" className="text-xs text-status-error">
          {loadError}
        </p>
      )}
      {data === null && !loadError && (
        <p className="text-xs text-[var(--text-secondary)]">Loading...</p>
      )}
      {data?.services.map((group) => (
        <div key={group.serviceSlug} className="space-y-2">
          <h3 className="font-mono text-micro uppercase tracking-wider text-amber">
            {group.serviceSlug}
          </h3>
          <ul className="space-y-3">
            {group.templates.map((template) => (
              <TemplateEditor
                key={template.id}
                template={template}
                csrfToken={csrfToken}
                onSaved={setData}
                onDeleted={() => {
                  void loadTemplates();
                }}
              />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
