import {
  ONBOARDING_BODY_MAX,
  ONBOARDING_PLACEMENTS,
  ONBOARDING_PLACEMENTS_MAX,
  ONBOARDING_TITLE_MAX,
  type OnboardingAction,
  type OnboardingAdminTemplate,
  type OnboardingCreate,
  type OnboardingExtraLink,
  type OnboardingPlacement,
  type OnboardingTemplateUpdate,
} from '@homelobby/shared';

export const ONBOARDING_ACTION_LABEL_MAX = 60;
export const ONBOARDING_EXTRA_LINKS_MAX = 6;
export { ONBOARDING_PLACEMENTS, ONBOARDING_PLACEMENTS_MAX };

export interface TemplateDraft {
  readonly enabled: boolean;
  readonly placements: OnboardingPlacement[];
  readonly title: string;
  readonly body: string;
  readonly actionLabel: string;
  readonly action: OnboardingAction;
  readonly extraLinks: OnboardingExtraLink[];
}

export function actionIsEditable(action: OnboardingAction): boolean {
  return action.type === 'link' || action.type === 'route';
}

function cloneExtraLinks(links: readonly OnboardingExtraLink[]): OnboardingExtraLink[] {
  return links.map((link) => ({ ...link }));
}

function arraysEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** True when two placement arrays represent the same set of placements regardless of order. */
export function samePlacementSet(
  a: readonly OnboardingPlacement[],
  b: readonly OnboardingPlacement[],
): boolean {
  if (a.length !== b.length) {
    const setA = new Set(a);
    const setB = new Set(b);
    if (setA.size !== setB.size) return false;
    for (const item of setA) {
      if (!setB.has(item)) return false;
    }
    return true;
  }
  const setB = new Set(b);
  for (const item of a) {
    if (!setB.has(item)) return false;
  }
  return new Set(a).size === setB.size;
}

function actionsEqual(a: OnboardingAction, b: OnboardingAction): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function draftFromTemplate(template: OnboardingAdminTemplate): TemplateDraft {
  return {
    enabled: template.enabled,
    placements: [...template.placements],
    title: template.title,
    body: template.body,
    actionLabel: template.actionLabel,
    action: template.action,
    extraLinks: cloneExtraLinks(template.extraLinks),
  };
}

export function enabledIsOverridden(template: OnboardingAdminTemplate): boolean {
  return template.enabled !== template.enabledByDefault;
}

/** Only changed fields; a field set back to its default is sent as null (reset). */
export function buildTemplateUpdate(
  template: OnboardingAdminTemplate,
  draft: TemplateDraft,
): OnboardingTemplateUpdate | null {
  const update: {
    enabled?: boolean | null;
    placements?: OnboardingPlacement[] | null;
    title?: string | null;
    body?: string | null;
    actionLabel?: string | null;
    action?: OnboardingAction | null;
    extraLinks?: OnboardingExtraLink[] | null;
  } = {};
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
  const actionLabel = draft.actionLabel.trim();
  if (actionLabel !== template.actionLabel) {
    update.actionLabel = actionLabel === template.defaultActionLabel ? null : actionLabel;
  }
  if (!actionsEqual(draft.action, template.action)) {
    update.action = actionsEqual(draft.action, template.defaultAction) ? null : draft.action;
  }
  if (!arraysEqual(draft.extraLinks, template.extraLinks)) {
    update.extraLinks = arraysEqual(draft.extraLinks, template.defaultExtraLinks)
      ? null
      : draft.extraLinks;
  }
  if (!samePlacementSet(draft.placements, template.placements)) {
    update.placements =
      !template.custom &&
      template.defaultPlacements !== undefined &&
      samePlacementSet(draft.placements, template.defaultPlacements)
        ? null
        : [...draft.placements];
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

export function actionLabelCounter(value: string): CounterState {
  return counterState(value, ONBOARDING_ACTION_LABEL_MAX);
}

function validateEditableAction(action: OnboardingAction): string | null {
  if (action.type === 'link') {
    const url = action.url.trim();
    if (!url.startsWith('https://')) return 'Action URL must start with https://.';
    try {
      new URL(url);
    } catch {
      return 'Action URL must be a valid URL.';
    }
  } else if (action.type === 'route') {
    const route = action.route.trim();
    if (!route.startsWith('#/') || route.length < 3 || route.length > 200) {
      return 'Action route must start with #/ and be at least 3 characters.';
    }
  }
  return null;
}

function validateExtraLinks(links: readonly OnboardingExtraLink[]): string | null {
  if (links.length > ONBOARDING_EXTRA_LINKS_MAX) {
    return `At most ${ONBOARDING_EXTRA_LINKS_MAX} extra links are allowed.`;
  }
  for (let i = 0; i < links.length; i += 1) {
    const link = links[i];
    if (!link) continue;
    const label = link.label.trim();
    const url = link.url.trim();
    if (label.length === 0 || label.length > ONBOARDING_ACTION_LABEL_MAX) {
      return `Extra link ${i + 1} label must be 1–${ONBOARDING_ACTION_LABEL_MAX} characters.`;
    }
    if (url.length === 0 || url.length > 500) {
      return `Extra link ${i + 1} URL cannot be empty.`;
    }
  }
  return null;
}

/** Null when the draft can be saved. */
export function validateDraft(draft: TemplateDraft): string | null {
  if (draft.placements.length === 0 || draft.placements.length > ONBOARDING_PLACEMENTS_MAX) {
    return `Select 1 to ${ONBOARDING_PLACEMENTS_MAX} placements.`;
  }
  if (draft.title.trim().length === 0) return 'Title cannot be empty.';
  if (titleCounter(draft.title).over) return `Title must be at most ${ONBOARDING_TITLE_MAX} characters.`;
  if (draft.body.trim().length === 0) return 'Body cannot be empty.';
  if (bodyCounter(draft.body).over) return `Body must be at most ${ONBOARDING_BODY_MAX} characters.`;
  if (actionIsEditable(draft.action)) {
    if (draft.actionLabel.trim().length === 0) return 'Primary button label cannot be empty.';
    if (actionLabelCounter(draft.actionLabel).over) {
      return `Primary button label must be at most ${ONBOARDING_ACTION_LABEL_MAX} characters.`;
    }
    const actionErr = validateEditableAction(draft.action);
    if (actionErr) return actionErr;
    const linksErr = validateExtraLinks(draft.extraLinks);
    if (linksErr) return linksErr;
  }
  return null;
}

export function placementsDifferFromDefault(
  template: OnboardingAdminTemplate,
  draft: TemplateDraft,
): boolean {
  if (template.custom) return false;
  if (template.defaultPlacements !== undefined) {
    return !samePlacementSet(draft.placements, template.defaultPlacements);
  }
  return Boolean(template.placementsOverridden);
}

export function resetDraftField(
  template: OnboardingAdminTemplate,
  draft: TemplateDraft,
  field: 'enabled' | 'placements' | 'title' | 'body' | 'actionLabel' | 'action' | 'extraLinks',
): TemplateDraft {
  if (field === 'enabled') return { ...draft, enabled: template.enabledByDefault };
  if (field === 'placements') {
    return {
      ...draft,
      placements: [...(template.defaultPlacements ?? template.placements)],
    };
  }
  if (field === 'title') return { ...draft, title: template.defaultTitle };
  if (field === 'body') return { ...draft, body: template.defaultBody };
  if (field === 'actionLabel') return { ...draft, actionLabel: template.defaultActionLabel };
  if (field === 'action') return { ...draft, action: template.defaultAction };
  return { ...draft, extraLinks: cloneExtraLinks(template.defaultExtraLinks) };
}

export function slugifyOnboardingId(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-')
    .slice(0, 80);
}

export interface NewCardDraft {
  readonly id: string;
  readonly serviceSlug: string;
  readonly placements: OnboardingPlacement[];
  readonly title: string;
  readonly body: string;
  readonly actionLabel: string;
  readonly action: OnboardingAction;
  readonly extraLinks: OnboardingExtraLink[];
  readonly enabled: boolean;
}

export function emptyNewCardDraft(): NewCardDraft {
  return {
    id: '',
    serviceSlug: '',
    placements: ['discover'],
    title: '',
    body: '',
    actionLabel: '',
    action: { type: 'link', url: '' },
    extraLinks: [],
    enabled: true,
  };
}

const TEMPLATE_ID_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const SERVICE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export function validateNewCardDraft(draft: NewCardDraft): string | null {
  const id = draft.id.trim();
  if (!id || id.length > 80 || !TEMPLATE_ID_RE.test(id)) {
    return 'Card ID must use lowercase letters, numbers, dots, or hyphens.';
  }
  const serviceSlug = draft.serviceSlug.trim();
  if (!serviceSlug || serviceSlug.length > 80 || !SERVICE_SLUG_RE.test(serviceSlug)) {
    return 'Service slug must start with a lowercase letter or number and contain only lowercase letters, numbers, or hyphens.';
  }
  if (draft.placements.length === 0 || draft.placements.length > ONBOARDING_PLACEMENTS_MAX) {
    return `Select 1 to ${ONBOARDING_PLACEMENTS_MAX} placements.`;
  }
  return validateDraft({
    enabled: draft.enabled,
    placements: draft.placements,
    title: draft.title,
    body: draft.body,
    actionLabel: draft.actionLabel,
    action: draft.action,
    extraLinks: draft.extraLinks,
  });
}

export function buildCreatePayload(draft: NewCardDraft): OnboardingCreate {
  const extraLinks = draft.extraLinks.map((link) => ({
    label: link.label.trim(),
    url: link.url.trim(),
  }));
  const action: OnboardingAction =
    draft.action.type === 'link'
      ? { type: 'link', url: draft.action.url.trim() }
      : draft.action.type === 'route'
        ? { type: 'route', route: draft.action.route.trim() }
        : draft.action;
  return {
    id: draft.id.trim(),
    serviceSlug: draft.serviceSlug.trim(),
    placements: [...draft.placements],
    title: draft.title.trim(),
    body: draft.body.trim(),
    actionLabel: draft.actionLabel.trim(),
    action,
    ...(extraLinks.length > 0 ? { extraLinks } : {}),
    enabled: draft.enabled,
  };
}

/** Strips limited markdown formatting to a single-line plain-text summary. */
export function plainTextPreview(markdown: string, max = 140): string {
  if (max <= 0) return '';
  const plain = markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|\*|_|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return plain;
  if (max === 1) return '…';
  return `${plain.slice(0, max - 1).trimEnd()}…`;
}
