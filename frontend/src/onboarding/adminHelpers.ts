import {
  ONBOARDING_BODY_MAX,
  ONBOARDING_TITLE_MAX,
  type OnboardingAdminTemplate,
  type OnboardingTemplateUpdate,
} from '@homelobby/shared';

export interface TemplateDraft {
  readonly enabled: boolean;
  readonly title: string;
  readonly body: string;
}

export function draftFromTemplate(template: OnboardingAdminTemplate): TemplateDraft {
  return { enabled: template.enabled, title: template.title, body: template.body };
}

export function enabledIsOverridden(template: OnboardingAdminTemplate): boolean {
  return template.enabled !== template.enabledByDefault;
}

/** Only changed fields; a field set back to its default is sent as null (reset). */
export function buildTemplateUpdate(
  template: OnboardingAdminTemplate,
  draft: TemplateDraft,
): OnboardingTemplateUpdate | null {
  const update: { enabled?: boolean | null; title?: string | null; body?: string | null } = {};
  if (draft.enabled !== template.enabled) {
    update.enabled = draft.enabled === template.enabledByDefault ? null : draft.enabled;
  }
  const title = draft.title.trim();
  if (title !== template.title) {
    update.title = title === template.defaultTitle ? null : title;
  }
  const body = draft.body.trim();
  if (body !== template.body) {
    update.body = body === template.defaultBody ? null : body;
  }
  return Object.keys(update).length === 0 ? null : update;
}

export function isDraftDirty(template: OnboardingAdminTemplate, draft: TemplateDraft): boolean {
  return buildTemplateUpdate(template, draft) !== null;
}

export interface CounterState {
  readonly length: number;
  readonly max: number;
  readonly over: boolean;
  readonly label: string;
}

export function counterState(value: string, max: number): CounterState {
  const length = value.trim().length;
  return { length, max, over: length > max, label: `${length}/${max}` };
}

export function titleCounter(value: string): CounterState {
  return counterState(value, ONBOARDING_TITLE_MAX);
}

export function bodyCounter(value: string): CounterState {
  return counterState(value, ONBOARDING_BODY_MAX);
}

/** Null when the draft can be saved. */
export function validateDraft(draft: TemplateDraft): string | null {
  if (draft.title.trim().length === 0) return 'Title cannot be empty.';
  if (titleCounter(draft.title).over) return `Title must be at most ${ONBOARDING_TITLE_MAX} characters.`;
  if (draft.body.trim().length === 0) return 'Body cannot be empty.';
  if (bodyCounter(draft.body).over) return `Body must be at most ${ONBOARDING_BODY_MAX} characters.`;
  return null;
}

export function resetDraftField(
  template: OnboardingAdminTemplate,
  draft: TemplateDraft,
  field: 'enabled' | 'title' | 'body',
): TemplateDraft {
  if (field === 'enabled') return { ...draft, enabled: template.enabledByDefault };
  if (field === 'title') return { ...draft, title: template.defaultTitle };
  return { ...draft, body: template.defaultBody };
}
