import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckSquare, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import type {
  OnboardingAction,
  OnboardingAdminResponse,
  OnboardingAdminTemplate,
  OnboardingBulkUpdate,
  OnboardingExtraLink,
  OnboardingPlacement,
  OnboardingTemplateUpdate,
} from '@homelobby/shared';
import {
  groupSelectionState,
  keepInView,
  toggleGroupSelection,
  type SelectionState,
} from '../../lib';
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
  placementsDifferFromDefault,
  plainTextPreview,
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
  bulkUpdateOnboarding,
  createAdminOnboardingTemplate,
  deleteAdminOnboardingTemplate,
  fetchAdminOnboarding,
  updateAdminOnboardingTemplate,
} from '../../services/onboardingApi';
import {
  ConfirmDialog,
  Field,
  ListRow,
  Modal,
  OverflowMenu,
  Select,
  TextInput,
  ToolButton,
  ToolTray,
  fieldLabelClass,
  useToast,
} from '../ui';
import { FeatureSwitch } from '../../settings/FeaturesSection';

export { groupSelectionState, type SelectionState };

export interface AdminOnboardingSectionProps {
  readonly csrfToken: string | null;
  readonly initialData?: OnboardingAdminResponse;
  readonly initialOpenTemplateId?: string | null;
  readonly initialSelecting?: boolean;
  readonly initialSelectedIds?: readonly string[];
}

/**
 * Resolves the next open template id for an accordion toggle, or `'confirm'`
 * when switching away from or closing a template that has unsaved changes.
 */
export function nextOpenTemplateId(
  current: string | null,
  requested: string,
  dirty: boolean,
): string | null | 'confirm' {
  if (current !== null && dirty) {
    return 'confirm';
  }
  return current === requested ? null : requested;
}

function firstBodyLine(body: string): string {
  return body.split(/\r?\n/, 1)[0]?.trim() ?? '';
}

async function runTemplateUpdate(
  templateId: string,
  update: OnboardingTemplateUpdate,
  csrfToken: string,
  onSaved: (response: OnboardingAdminResponse) => void,
  onError: (message: string) => void,
  onDone: () => void,
): Promise<void> {
  try {
    const response = await updateAdminOnboardingTemplate(templateId, update, csrfToken);
    onSaved(response);
  } catch (err: unknown) {
    onError(err instanceof Error ? err.message : 'Unable to save this template.');
  } finally {
    onDone();
  }
}


function Counter({ state }: { readonly state: CounterState }): JSX.Element {
  return (
    <span
      className={`shrink-0 font-mono text-micro ${state.over ? 'text-status-error' : 'text-ink-secondary'}`}
    >
      {state.label}
    </span>
  );
}

function ResetDefaultButton({
  visible,
  label = 'Reset to default',
  onClick,
}: {
  readonly visible: boolean;
  readonly label?: string;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!visible}
      tabIndex={visible ? 0 : -1}
      aria-hidden={!visible || undefined}
      className={`shrink-0 whitespace-nowrap text-xs text-amber underline${
        visible ? '' : ' invisible pointer-events-none'
      }`}
    >
      {label}
    </button>
  );
}

function OnboardingSkeleton(): JSX.Element {
  return (
    <div aria-label="Loading onboarding cards" aria-busy="true" className="space-y-4">
      {[0, 1].map((groupIdx) => (
        <div key={groupIdx} className="space-y-2">
          <div className="h-3.5 w-20 animate-pulse rounded-ctl bg-elevated" />
          <div className="space-y-2">
            {[0, 1].map((rowIdx) => (
              <div
                key={rowIdx}
                className="h-[74px] animate-pulse rounded-card border border-line-subtle bg-card"
              />
            ))}
          </div>
        </div>
      ))}
    </div>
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
    <div className="space-y-3 rounded-ctl border border-line-subtle bg-surface/50 p-3">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={actionLabelId} className={`${fieldLabelClass} mb-0 min-w-0 truncate`}>
            Primary button label
          </label>
          <span className="flex shrink-0 items-center gap-2">
            <Counter state={actionLabelCounter(actionLabel)} />
            {onResetActionLabel && defaultActionLabel !== undefined && (
              <ResetDefaultButton
                visible={actionLabel.trim() !== defaultActionLabel}
                onClick={onResetActionLabel}
              />
            )}
          </span>
        </div>
        <TextInput
          id={actionLabelId}
          name="actionLabel"
          type="text"
          maxLength={ONBOARDING_ACTION_LABEL_MAX}
          value={actionLabel}
          onChange={(event) => onActionLabelChange(event.target.value)}
          placeholder="Open app"
        />
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className={`${fieldLabelClass} mb-0`}>Action</span>
          {onResetAction && (
            <ResetDefaultButton visible={actionChanged} onClick={onResetAction} />
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[160px_minmax(0,1fr)]">
          <div>
            <label htmlFor={actionTypeId} className="sr-only">
              Action type
            </label>
            <Select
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
            >
              <option value="link">Link</option>
              <option value="route">In-app route</option>
            </Select>
          </div>
          <div>
            <label htmlFor={actionTargetId} className="sr-only">
              Action target
            </label>
            <TextInput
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
            />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`${fieldLabelClass} mb-0`}>Extra links</span>
            {onResetExtraLinks && (
              <ResetDefaultButton visible={extraLinksChanged} onClick={onResetExtraLinks} />
            )}
          </div>
          <button
            type="button"
            onClick={addExtraLink}
            disabled={extraLinks.length >= ONBOARDING_EXTRA_LINKS_MAX}
            className="tape-deck-btn h-8 shrink-0 px-2.5 text-micro text-amber disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add link</span>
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
                    <TextInput
                      id={linkLabelId}
                      name={`extraLinks[${index}].label`}
                      type="text"
                      maxLength={ONBOARDING_ACTION_LABEL_MAX}
                      value={link.label}
                      onChange={(event) => updateExtraLink(index, 'label', event.target.value)}
                      placeholder="Get the App"
                    />
                  </div>
                  <div>
                    <label htmlFor={linkUrlId} className="sr-only">
                      Extra link {index + 1} URL
                    </label>
                    <TextInput
                      id={linkUrlId}
                      name={`extraLinks[${index}].url`}
                      type="text"
                      value={link.url}
                      onChange={(event) => updateExtraLink(index, 'url', event.target.value)}
                      placeholder="https://… or #/guides"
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
  readonly id?: string;
  readonly template: OnboardingAdminTemplate;
  readonly csrfToken: string | null;
  readonly onSaved: (response: OnboardingAdminResponse) => void;
  readonly onDeleted: () => void;
  readonly onDirtyChange?: (dirty: boolean) => void;
}

export function TemplateEditor({
  id,
  template,
  csrfToken,
  onSaved,
  onDeleted,
  onDirtyChange,
}: TemplateEditorProps): JSX.Element {
  const baseId = useId();
  const toast = useToast();
  const [draft, setDraft] = useState<TemplateDraft>(() => draftFromTemplate(template));
  const [saving, setSaving] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [confirmingDelete, setConfirmingDelete] = useState<boolean>(false);

  useEffect(() => {
    setDraft(draftFromTemplate(template));
  }, [template]);

  const update = buildTemplateUpdate(template, draft);
  const isDirty = update !== null;
  const validation = validateDraft(draft);
  const muted = !template.applicable;
  const editableAction = actionIsEditable(template.action);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSave = (): void => {
    if (!csrfToken || !update || validation) return;
    setSaving(true);
    void runTemplateUpdate(
      template.id,
      update,
      csrfToken,
      (response) => {
        toast.success('Onboarding card saved');
        onSaved(response);
      },
      (message) => {
        toast.error(message);
      },
      () => setSaving(false),
    );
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
    setDeleting(true);
    deleteAdminOnboardingTemplate(template.id, csrfToken)
      .then(() => {
        setConfirmingDelete(false);
        toast.success('Onboarding card deleted');
        onDeleted();
      })
      .catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : 'Unable to delete this card.');
        setConfirmingDelete(false);
      })
      .finally(() => setDeleting(false));
  };

  const shownValidation = update ? validation : null;

  return (
    <div
      id={id}
      className={`space-y-3 rounded-card border border-line bg-card p-4 ${muted ? 'opacity-60' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-micro uppercase tracking-wider text-ink-secondary">
            {template.id} · {template.placements.join(', ')}
          </p>
          {muted && (
            <p className="mt-0.5 text-xs text-ink-secondary">
              Not applicable — service not configured
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs">
          <button
            type="button"
            role="switch"
            aria-checked={draft.enabled}
            aria-label={`Enable ${template.id}`}
            onClick={() => setDraft({ ...draft, enabled: !draft.enabled })}
            className={`tape-deck-btn h-8 px-3 text-micro ${draft.enabled ? 'text-amber' : 'text-ink/85'}`}
          >
            {draft.enabled ? 'On' : 'Off'}
          </button>
          <span className="whitespace-nowrap text-ink-secondary">
            default: {template.enabledByDefault ? 'on' : 'off'}
          </span>
          <ResetDefaultButton
            visible={draft.enabled !== template.enabledByDefault}
            label="Reset"
            onClick={() => setDraft(resetDraftField(template, draft, 'enabled'))}
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${baseId}-title`} className={`${fieldLabelClass} mb-0 min-w-0 truncate`}>
            Title
          </label>
          <span className="flex shrink-0 items-center gap-2">
            <Counter state={titleCounter(draft.title)} />
            <ResetDefaultButton
              visible={draft.title.trim() !== template.defaultTitle}
              onClick={() => setDraft(resetDraftField(template, draft, 'title'))}
            />
          </span>
        </div>
        <TextInput
          id={`${baseId}-title`}
          name="title"
          type="text"
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
        />
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${baseId}-body`} className={`${fieldLabelClass} mb-0 min-w-0 truncate`}>
            Body
          </label>
          <span className="flex shrink-0 items-center gap-2">
            <Counter state={bodyCounter(draft.body)} />
            <ResetDefaultButton
              visible={draft.body.trim() !== template.defaultBody}
              onClick={() => setDraft(resetDraftField(template, draft, 'body'))}
            />
          </span>
        </div>
        <textarea
          id={`${baseId}-body`}
          name="body"
          rows={4}
          value={draft.body}
          onChange={(event) => setDraft({ ...draft, body: event.target.value })}
          className="w-full rounded-ctl border border-line bg-surface p-2 text-xs text-ink"
        />
        <p className="text-micro text-ink-secondary">
          Supports **bold**, *italic*, - lists and [links](https://example.com) or [app routes](#/guides).
        </p>
      </div>

      <fieldset className="space-y-1.5">
        <legend className="sr-only">Placements (1–{ONBOARDING_PLACEMENTS_MAX})</legend>
        <div className="flex items-center justify-between gap-2">
          <span aria-hidden="true" className={`${fieldLabelClass} mb-0 min-w-0 truncate`}>
            Placements (1–{ONBOARDING_PLACEMENTS_MAX})
          </span>
          {!template.custom && (
            <ResetDefaultButton
              visible={placementsDifferFromDefault(template, draft)}
              onClick={() => setDraft(resetDraftField(template, draft, 'placements'))}
            />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {ONBOARDING_PLACEMENTS.map((placement) => {
            const checkboxId = `${baseId}-placement-${placement}`;
            const checked = draft.placements.includes(placement);
            const atLimit = !checked && draft.placements.length >= ONBOARDING_PLACEMENTS_MAX;
            return (
              <label
                key={placement}
                htmlFor={checkboxId}
                className={`flex items-center gap-1.5 rounded-ctl border border-line bg-surface px-2.5 py-1.5 font-mono text-micro text-ink ${
                  atLimit ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                }`}
              >
                <input
                  id={checkboxId}
                  name={`placement-${placement}`}
                  type="checkbox"
                  checked={checked}
                  disabled={atLimit}
                  onChange={() => togglePlacement(placement)}
                  className="accent-amber"
                />
                <span>{placement}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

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
        <p className="text-xs text-ink-secondary">Action is fixed</p>
      )}

      <div aria-label="Preview" className="rounded-ctl border border-amber/30 bg-card p-3">
        <p className="font-mono text-xs font-bold uppercase tracking-wider text-ink">
          {draft.title}
        </p>
        <div className="mt-1 text-xs text-ink-secondary">
          {renderLimitedMarkdown(draft.body)}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
        <p
          role={shownValidation ? 'alert' : undefined}
          className="min-h-[1.25rem] text-xs text-status-error"
        >
          {shownValidation ?? ''}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {template.custom && (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              disabled={deleting || saving || !csrfToken}
              className="tape-deck-btn h-9 px-4 text-xs text-status-error disabled:opacity-50"
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || deleting || !update || validation !== null || !csrfToken}
            className="tape-deck-btn h-9 px-4 text-xs text-amber disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? 'Saving…' : 'Save'}</span>
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete custom card"
        message={`Delete custom card "${template.title}"?`}
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmingDelete(false)}
      />
    </div>
  );
}

interface NewCardFormProps {
  readonly csrfToken: string | null;
  readonly onCreated: (response: OnboardingAdminResponse) => void;
  readonly onCancel: () => void;
  readonly formId?: string;
  readonly hideActions?: boolean;
  readonly onSubmittingChange?: (submitting: boolean) => void;
}

export function NewCardForm({
  csrfToken,
  onCreated,
  onCancel,
  formId,
  hideActions = false,
  onSubmittingChange,
}: NewCardFormProps): JSX.Element {
  const baseId = useId();
  const toast = useToast();
  const [draft, setDraft] = useState<NewCardDraft>(() => emptyNewCardDraft());
  const [idEdited, setIdEdited] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    onSubmittingChange?.(submitting);
  }, [submitting, onSubmittingChange]);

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
      setValidationError(validation);
      return;
    }
    setSubmitting(true);
    setValidationError(null);
    createAdminOnboardingTemplate(buildCreatePayload(draft), csrfToken)
      .then((response) => {
        onCreated(response);
      })
      .catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : 'Unable to create onboarding card.');
      })
      .finally(() => setSubmitting(false));
  };

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      className={hideActions ? 'space-y-3' : 'space-y-3 rounded-card border border-amber/40 bg-card p-4'}
    >
      <div className="flex items-center justify-between gap-2">
        {hideActions ? (
          <span className={fieldLabelClass}>Status</span>
        ) : (
          <h3 className="text-xs font-semibold uppercase tracking-wider text-amber">
            New onboarding card
          </h3>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          aria-label="Enable new card"
          onClick={() => setDraft({ ...draft, enabled: !draft.enabled })}
          className={`tape-deck-btn h-8 px-3 text-micro ${draft.enabled ? 'text-amber' : 'text-ink/85'}`}
        >
          {draft.enabled ? 'On' : 'Off'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`${baseId}-new-title`} className={fieldLabelClass}>
              Title
            </label>
            <Counter state={titleCounter(draft.title)} />
          </div>
          <TextInput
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
          />
        </div>

        <div className="space-y-1">
          <Field label="Card ID" htmlFor={`${baseId}-new-id`}>
            <TextInput
              name="id"
              type="text"
              value={draft.id}
              onChange={(event) => {
                setIdEdited(true);
                setDraft({ ...draft, id: event.target.value });
              }}
              placeholder="get-the-plex-app"
            />
          </Field>
        </div>

        <div className="space-y-1">
          <Field label="Service slug" htmlFor={`${baseId}-new-service`}>
            <TextInput
              name="serviceSlug"
              type="text"
              value={draft.serviceSlug}
              onChange={(event) => setDraft({ ...draft, serviceSlug: event.target.value })}
              placeholder="plex"
            />
          </Field>
        </div>
      </div>

      <fieldset className="space-y-1.5">
        <legend className={fieldLabelClass}>Placements (1–{ONBOARDING_PLACEMENTS_MAX})</legend>
        <div className="flex flex-wrap gap-2">
          {ONBOARDING_PLACEMENTS.map((placement) => {
            const checkboxId = `${baseId}-placement-${placement}`;
            const checked = draft.placements.includes(placement);
            return (
              <label
                key={placement}
                htmlFor={checkboxId}
                className="flex cursor-pointer items-center gap-1.5 rounded-ctl border border-line bg-surface px-2.5 py-1.5 font-mono text-micro text-ink"
              >
                <input
                  id={checkboxId}
                  name={`placement-${placement}`}
                  type="checkbox"
                  checked={checked}
                  onChange={() => togglePlacement(placement)}
                  className="accent-amber"
                />
                <span>{placement}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${baseId}-new-body`} className={fieldLabelClass}>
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
          className="w-full rounded-ctl border border-line bg-surface p-2 text-xs text-ink"
        />
        <p className="text-micro text-ink-secondary">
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

      <p
        role={validationError ? 'alert' : undefined}
        className="min-h-[1.25rem] text-xs text-status-error"
      >
        {validationError ?? ''}
      </p>

      {!hideActions && (
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="tape-deck-btn h-9 px-4 text-xs text-ink/85 disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cancel</span>
          </button>
          <button
            type="submit"
            disabled={submitting || !csrfToken}
            className="tape-deck-btn h-9 px-4 text-xs text-amber disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{submitting ? 'Creating…' : 'Create card'}</span>
          </button>
        </div>
      )}
    </form>
  );
}

export function AdminOnboardingSection({
  csrfToken,
  initialData,
  initialOpenTemplateId = null,
  initialSelecting = false,
  initialSelectedIds = [],
}: AdminOnboardingSectionProps): JSX.Element {
  const sectionId = useId();
  const newCardFormId = `${sectionId}-new-card-form`;
  const toast = useToast();
  const [data, setData] = useState<OnboardingAdminResponse | null>(initialData ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState<boolean>(false);
  const [creatingCard, setCreatingCard] = useState<boolean>(false);
  const [openTemplateId, setOpenTemplateId] = useState<string | null>(
    initialSelecting ? null : initialOpenTemplateId,
  );
  const [openTemplateDirty, setOpenTemplateDirty] = useState<boolean>(false);
  const [selecting, setSelecting] = useState<boolean>(initialSelecting);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(initialSelectedIds),
  );
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);
  const [pendingTransition, setPendingTransition] = useState<{
    readonly targetId: string | null;
    readonly anchorId: string;
    readonly enterSelecting?: boolean;
  } | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  useEffect(() => {
    if (initialData !== undefined) return;
    let cancelled = false;
    fetchAdminOnboarding()
      .then((response) => {
        if (!cancelled) {
          setData(response);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load onboarding templates.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialData]);

  const applyOpenTransition = useCallback((anchorId: string, nextId: string | null): void => {
    const rowEl = rowRefs.current.get(anchorId) ?? null;
    keepInView(rowEl, () => {
      setOpenTemplateDirty(false);
      setOpenTemplateId(nextId);
    });
  }, []);

  const enterSelectingMode = useCallback((): void => {
    setOpenTemplateDirty(false);
    setOpenTemplateId(null);
    setSelecting(true);
  }, []);

  const exitSelectingMode = useCallback((): void => {
    setSelecting(false);
    setSelectedIds(new Set());
  }, []);

  const handleToggleSelecting = (): void => {
    if (bulkBusy) return;
    if (selecting) {
      exitSelectingMode();
      return;
    }
    if (openTemplateId !== null && openTemplateDirty) {
      setPendingTransition({
        targetId: null,
        anchorId: openTemplateId,
        enterSelecting: true,
      });
      return;
    }
    enterSelectingMode();
  };

  const handleToggleRowSelection = (templateId: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(templateId)) {
        next.delete(templateId);
      } else {
        next.add(templateId);
      }
      return next;
    });
  };

  const handleToggleGroupSelection = (groupIds: readonly string[]): void => {
    setSelectedIds((prev) => toggleGroupSelection(groupIds, prev));
  };

  const runBulkUpdate = (changes: Omit<OnboardingBulkUpdate, 'templateIds'>): void => {
    if (!csrfToken || selectedIds.size === 0 || bulkBusy) return;
    const templateIds = [...selectedIds];
    setBulkBusy(true);
    bulkUpdateOnboarding({ templateIds, ...changes }, csrfToken)
      .then((response) => {
        setData(response);
        const count = templateIds.length;
        toast.success(`Updated ${count} ${count === 1 ? 'card' : 'cards'}`);
      })
      .catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : 'Unable to update selected cards.');
      })
      .finally(() => {
        setBulkBusy(false);
      });
  };

  const handleRequestToggle = (requestedId: string): void => {
    if (selecting) return;
    const decision = nextOpenTemplateId(openTemplateId, requestedId, openTemplateDirty);
    if (decision === 'confirm') {
      setPendingTransition({
        targetId: openTemplateId === requestedId ? null : requestedId,
        anchorId: requestedId,
      });
      return;
    }
    applyOpenTransition(requestedId, decision);
  };

  const handleSaved = useCallback((templateId: string, response: OnboardingAdminResponse): void => {
    const rowEl = rowRefs.current.get(templateId) ?? null;
    keepInView(rowEl, () => {
      setData(response);
    });
  }, []);

  const handleToggleEnabled = (template: OnboardingAdminTemplate): void => {
    if (!csrfToken || togglingId === template.id || selecting) return;
    const nextEnabled = !template.enabled;
    const update = buildTemplateUpdate(template, {
      ...draftFromTemplate(template),
      enabled: nextEnabled,
    });
    if (!update) return;
    setTogglingId(template.id);
    void runTemplateUpdate(
      template.id,
      update,
      csrfToken,
      (response) => {
        handleSaved(template.id, response);
        toast.success(nextEnabled ? `Enabled ${template.title}` : `Disabled ${template.title}`);
      },
      (message) => {
        toast.error(message);
      },
      () => setTogglingId((prev) => (prev === template.id ? null : prev)),
    );
  };

  const handleDeleted = (templateId: string): void => {
    const rowEl = rowRefs.current.get(templateId) ?? null;
    keepInView(rowEl, () => {
      if (openTemplateId === templateId) {
        setOpenTemplateDirty(false);
        setOpenTemplateId(null);
      }
      setData((prev) =>
        prev
          ? {
              services: prev.services
                .map((group) => ({
                  ...group,
                  templates: group.templates.filter((item) => item.id !== templateId),
                }))
                .filter((group) => group.templates.length > 0),
            }
          : null,
      );
    });
  };

  const openTemplate =
    data?.services
      .flatMap((group) => group.templates)
      .find((item) => item.id === openTemplateId) ?? null;

  const selectedCount = selectedIds.size;
  const bulkActionsDisabled = selectedCount === 0 || bulkBusy || !csrfToken;

  return (
    <section
      aria-label="Welcome cards"
      className="space-y-3 rounded-card border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-ink">
            Welcome cards
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Cards shown to people until they act on or dismiss them.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ToolButton
            icon={<CheckSquare className="h-3.5 w-3.5" />}
            label="Select"
            ariaPressed={selecting}
            variant={selecting ? 'accent' : 'default'}
            disabled={!data || bulkBusy}
            onClick={handleToggleSelecting}
          />
          <button
            type="button"
            onClick={() => setShowNewForm(true)}
            disabled={!csrfToken || selecting}
            className="tape-deck-btn h-8 px-3 text-micro text-amber disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New card</span>
          </button>
        </div>
      </div>
      {data === null && loadError && (
        <p role="alert" className="text-xs text-status-error">
          {loadError}
        </p>
      )}
      {data === null && !loadError && <OnboardingSkeleton />}
      {data ? (
        <div className={selecting ? 'space-y-3 pb-24 sm:pb-16' : 'space-y-3'}>
          {data.services.map((group) => {
            const groupIds = group.templates.map((item) => item.id);
            const groupState = groupSelectionState(groupIds, selectedIds);
            const groupCheckboxId = `${sectionId}-group-${group.serviceSlug}`;
            return (
              <div key={group.serviceSlug} className="space-y-2">
                <div className="flex items-center gap-2">
                  {selecting && (
                    <span className="inline-flex items-center">
                      <label htmlFor={groupCheckboxId} className="sr-only">
                        Select all in {group.serviceSlug}
                      </label>
                      <input
                        ref={(el) => {
                          if (el) el.indeterminate = groupState === 'some';
                        }}
                        id={groupCheckboxId}
                        name={`select-group-${group.serviceSlug}`}
                        type="checkbox"
                        checked={groupState === 'all'}
                        aria-checked={groupState === 'some' ? 'mixed' : groupState === 'all'}
                        disabled={bulkBusy}
                        onChange={() => handleToggleGroupSelection(groupIds)}
                        className="h-4 w-4 cursor-pointer accent-amber"
                      />
                    </span>
                  )}
                  <h3 className="font-mono text-micro uppercase tracking-wider text-amber">
                    {group.serviceSlug}
                  </h3>
                </div>
                <ul className="space-y-2">
                  {group.templates.map((template) => {
                    const isOpen = !selecting && openTemplateId === template.id;
                    const editorId = `${sectionId}-editor-${template.id}`;
                    const rowCheckboxId = `${sectionId}-select-${template.id}`;
                    const isChecked = selectedIds.has(template.id);
                    return (
                      <li
                        key={template.id}
                        ref={(node) => {
                          if (node) {
                            rowRefs.current.set(template.id, node);
                          } else {
                            rowRefs.current.delete(template.id);
                          }
                        }}
                        className="space-y-2"
                      >
                        <ListRow
                          as="div"
                          className={!template.applicable ? 'opacity-60' : undefined}
                          tag={
                            selecting ? (
                              <span className="inline-flex items-center">
                                <label htmlFor={rowCheckboxId} className="sr-only">
                                  Select {template.title}
                                </label>
                                <input
                                  id={rowCheckboxId}
                                  name={`select-template-${template.id}`}
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={bulkBusy}
                                  onChange={() => handleToggleRowSelection(template.id)}
                                  className="h-4 w-4 cursor-pointer accent-amber"
                                />
                              </span>
                            ) : undefined
                          }
                          title={template.title}
                          subtitle={plainTextPreview(firstBodyLine(template.body))}
                          meta={
                            template.applicable
                              ? template.placements.join(', ')
                              : `${template.placements.join(', ')} · Not applicable — service not configured`
                          }
                          status={
                            selecting ? undefined : (
                              <FeatureSwitch
                                ariaLabel={`Show ${template.title}`}
                                checked={template.enabled}
                                disabled={
                                  !csrfToken ||
                                  togglingId === template.id ||
                                  (isOpen && openTemplateDirty)
                                }
                                busy={togglingId === template.id}
                                onChange={() => handleToggleEnabled(template)}
                              />
                            )
                          }
                          tools={
                            selecting ? undefined : (
                              <ToolTray>
                                <ToolButton
                                  icon={<Pencil className="h-3.5 w-3.5" />}
                                  label="Edit"
                                  ariaLabel={`Edit ${template.title}`}
                                  ariaExpanded={isOpen}
                                  ariaControls={isOpen ? editorId : undefined}
                                  variant={isOpen ? 'accent' : 'default'}
                                  onClick={() => handleRequestToggle(template.id)}
                                />
                              </ToolTray>
                            )
                          }
                        />
                        {isOpen && (
                          <TemplateEditor
                            id={editorId}
                            template={template}
                            csrfToken={csrfToken}
                            onDirtyChange={setOpenTemplateDirty}
                            onSaved={(response) => handleSaved(template.id, response)}
                            onDeleted={() => handleDeleted(template.id)}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      ) : null}
      {selecting && (
        <div
          role="region"
          aria-label="Bulk onboarding actions"
          className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-card border border-amber/40 border-t-2 border-t-amber/70 bg-elevated px-3 py-2 shadow-lg"
        >
          <span className="font-mono text-xs font-semibold tabular-nums text-ink">
            {selectedCount} selected
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={bulkActionsDisabled}
              onClick={() => runBulkUpdate({ enabled: true })}
              className="tape-deck-btn h-8 px-2.5 text-micro text-status-success disabled:opacity-50"
            >
              Enable
            </button>
            <button
              type="button"
              disabled={bulkActionsDisabled}
              onClick={() => runBulkUpdate({ enabled: false })}
              className="tape-deck-btn h-8 px-2.5 text-micro text-status-error disabled:opacity-50"
            >
              Disable
            </button>
            <OverflowMenu
              label="Show on placement"
              triggerLabel="Show on…"
              disabled={bulkActionsDisabled}
              items={ONBOARDING_PLACEMENTS.map((placement) => ({
                key: placement,
                label: placement,
                onSelect: () => runBulkUpdate({ addPlacements: [placement] }),
              }))}
            />
            <OverflowMenu
              label="Hide from placement"
              triggerLabel="Hide from…"
              disabled={bulkActionsDisabled}
              items={ONBOARDING_PLACEMENTS.map((placement) => ({
                key: placement,
                label: placement,
                onSelect: () => runBulkUpdate({ removePlacements: [placement] }),
              }))}
            />
            <button
              type="button"
              disabled={bulkBusy}
              onClick={exitSelectingMode}
              className="tape-deck-btn h-8 px-2.5 text-micro text-amber disabled:opacity-50"
            >
              Done
            </button>
          </div>
        </div>
      )}
      <Modal
        open={showNewForm}
        onClose={() => {
          if (!creatingCard) setShowNewForm(false);
        }}
        title="New onboarding card"
        size="lg"
        dismissible={!creatingCard}
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              disabled={creatingCard}
              className="tape-deck-btn h-9 px-4 text-xs text-ink/85 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel</span>
            </button>
            <button
              type="submit"
              form={newCardFormId}
              disabled={creatingCard || !csrfToken}
              className="tape-deck-btn h-9 px-4 text-xs text-amber disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{creatingCard ? 'Creating…' : 'Create card'}</span>
            </button>
          </div>
        }
      >
        <NewCardForm
          formId={newCardFormId}
          hideActions
          csrfToken={csrfToken}
          onSubmittingChange={setCreatingCard}
          onCreated={(response) => {
            setData(response);
            setShowNewForm(false);
            toast.success('Onboarding card created');
          }}
          onCancel={() => setShowNewForm(false)}
        />
      </Modal>
      <ConfirmDialog
        open={pendingTransition !== null}
        title="Discard unsaved changes"
        message={`Discard changes to ${openTemplate?.title ?? 'this card'}?`}
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          if (!pendingTransition) return;
          const next = pendingTransition;
          setPendingTransition(null);
          if (next.enterSelecting) {
            enterSelectingMode();
          } else {
            applyOpenTransition(next.anchorId, next.targetId);
          }
        }}
        onCancel={() => setPendingTransition(null)}
      />
    </section>
  );
}
