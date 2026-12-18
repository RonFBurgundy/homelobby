import { useEffect, useId, useState } from 'react';
import type { OnboardingAdminResponse, OnboardingAdminTemplate } from '@homelobby/shared';
import {
  bodyCounter,
  buildTemplateUpdate,
  draftFromTemplate,
  renderLimitedMarkdown,
  resetDraftField,
  titleCounter,
  validateDraft,
  type CounterState,
  type TemplateDraft,
} from '../../onboarding';
import { fetchAdminOnboarding, updateAdminOnboardingTemplate } from '../../services/onboardingApi';

export interface AdminOnboardingSectionProps {
  readonly csrfToken: string | null;
}

function Counter({ state }: { readonly state: CounterState }): JSX.Element {
  return (
    <span
      className={`font-mono text-micro ${state.over ? 'text-status-error' : 'text-[var(--text-secondary)]'}`}
    >
      {state.label}
    </span>
  );
}

interface TemplateEditorProps {
  readonly template: OnboardingAdminTemplate;
  readonly csrfToken: string | null;
  readonly onSaved: (response: OnboardingAdminResponse) => void;
}

function TemplateEditor({ template, csrfToken, onSaved }: TemplateEditorProps): JSX.Element {
  const baseId = useId();
  const [draft, setDraft] = useState<TemplateDraft>(() => draftFromTemplate(template));
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(draftFromTemplate(template));
  }, [template]);

  const update = buildTemplateUpdate(template, draft);
  const validation = validateDraft(draft);
  const muted = !template.applicable;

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
          <label htmlFor={`${baseId}-title`} className="text-xs font-semibold text-[var(--text-primary)]">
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
          type="text"
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
        />
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${baseId}-body`} className="text-xs font-semibold text-[var(--text-primary)]">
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
          rows={4}
          value={draft.body}
          onChange={(event) => setDraft({ ...draft, body: event.target.value })}
          className="w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-2 text-xs text-[var(--text-primary)]"
        />
        <p className="text-micro text-[var(--text-secondary)]">
          Supports **bold**, *italic*, - lists and [links](https://example.com) or [app routes](#/guides).
        </p>
      </div>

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

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || !update || validation !== null || !csrfToken}
          className="tape-deck-btn h-9 px-4 text-xs text-amber disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </li>
  );
}

export function AdminOnboardingSection({ csrfToken }: AdminOnboardingSectionProps): JSX.Element {
  const [data, setData] = useState<OnboardingAdminResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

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
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]">
          Onboarding
        </h2>
        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
          Cards shown to users until they act on or dismiss them. Toggle or reword each template.
        </p>
      </div>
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
              />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
