import { AppNameSchema, type AdminGeneralSettings, type UpdateGeneralSettings } from '@homelobby/shared';
import type { PageDef } from '../pages/types';

export interface GeneralDraft {
  /** Raw text of the name field. */
  readonly nameText: string;
  /** True once "Use server default" was pressed and the name has not been typed over since. */
  readonly useDefault: boolean;
  /** Page id, or '' for automatic. */
  readonly landing: string;
}

export const AUTOMATIC_LANDING = '';

/** Draft that mirrors what the server currently has. */
export function draftFromSettings(settings: AdminGeneralSettings): GeneralDraft {
  return {
    nameText: settings.appName.value,
    useDefault: false,
    landing: settings.landingPage ?? AUTOMATIC_LANDING,
  };
}

export function withNameText(draft: GeneralDraft, nameText: string): GeneralDraft {
  return { ...draft, nameText, useDefault: false };
}

export function withServerDefault(draft: GeneralDraft, settings: AdminGeneralSettings): GeneralDraft {
  return { ...draft, nameText: settings.appName.fallback, useDefault: true };
}

/** Error for the name text as the server will read it (trimmed), or null when it is fine. */
export function validateName(draft: GeneralDraft): string | null {
  if (draft.useDefault) return null;
  if (draft.nameText.trim() === '') return 'Enter a name.';
  const parsed = AppNameSchema.safeParse(draft.nameText);
  if (parsed.success) return null;
  const tooLong = draft.nameText.trim().length > 64;
  return tooLong ? 'Use 64 characters or fewer.' : 'Do not use control characters or line breaks.';
}

export function isGeneralValid(draft: GeneralDraft): boolean {
  return validateName(draft) === null;
}

/** Only the fields that differ from what the server has; null when nothing changed. */
export function buildGeneralPatch(
  draft: GeneralDraft,
  base: AdminGeneralSettings,
): UpdateGeneralSettings | null {
  const patch: { -readonly [K in keyof UpdateGeneralSettings]: UpdateGeneralSettings[K] } = {};
  if (draft.useDefault) {
    if (base.appName.overridden) patch.appName = { source: 'env' };
  } else {
    const parsed = AppNameSchema.safeParse(draft.nameText);
    if (parsed.success && parsed.data !== base.appName.value) {
      patch.appName = { source: 'custom', value: parsed.data };
    }
  }
  const landing = draft.landing === AUTOMATIC_LANDING ? null : draft.landing;
  if (landing !== base.landingPage) patch.landingPage = landing;
  return patch.appName === undefined && patch.landingPage === undefined ? null : patch;
}

export function isGeneralChanged(draft: GeneralDraft, base: AdminGeneralSettings): boolean {
  return buildGeneralPatch(draft, base) !== null;
}

/** Whether the "Use server default" button shows: while overridden, or once the name was edited. */
export function showsServerDefault(draft: GeneralDraft, base: AdminGeneralSettings): boolean {
  if (draft.useDefault) return false;
  return base.appName.overridden || draft.nameText.trim() !== base.appName.value;
}

export interface LandingOption {
  readonly value: string;
  readonly label: string;
}

/**
 * Choices for the opening page. `visibleItems` is the menu a plain user sees
 * (`visibleNavItems` with role `user`). A saved page missing from it stays selectable.
 */
export function landingOptions(
  visibleItems: ReadonlyArray<Pick<PageDef, 'id' | 'label' | 'adminOnly' | 'hiddenFromMenu'>>,
  savedId: string | null,
  knownPages: ReadonlyArray<Pick<PageDef, 'id' | 'label'>> = visibleItems,
): LandingOption[] {
  const options: LandingOption[] = [
    { value: AUTOMATIC_LANDING, label: 'Automatic (Discover, or Services without media)' },
    ...visibleItems
      .filter((page) => !page.adminOnly && !page.hiddenFromMenu)
      .map((page) => ({ value: page.id, label: page.label })),
  ];
  if (savedId !== null && !options.some((option) => option.value === savedId)) {
    const known = knownPages.find((page) => page.id === savedId);
    options.push({ value: savedId, label: `${known?.label ?? savedId} (not available)` });
  }
  return options;
}
