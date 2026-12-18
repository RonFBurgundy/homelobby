import {
  MAX_QUOTA_DAYS,
  MAX_QUOTA_LIMIT,
  type AdminQuotaIntegration,
  type UpdateQuotaRequest,
} from '@homelobby/shared';

export type LimitMode = 'default' | 'unlimited' | 'custom';
export type WindowMode = 'default' | 'custom';

export interface LimitDraft {
  readonly mode: LimitMode;
  /** Raw text of the number input; only meaningful when mode is `custom`. */
  readonly text: string;
}

export interface WindowDraft {
  readonly mode: WindowMode;
  readonly text: string;
}

export interface QuotaDraft {
  readonly limits: Readonly<Record<string, LimitDraft>>;
  readonly window: WindowDraft;
}

export interface QuotaDraftErrors {
  readonly limits: Readonly<Record<string, string>>;
  readonly window: string | null;
}

/** Draft that mirrors what the server currently has. */
export function draftFromIntegration(item: AdminQuotaIntegration): QuotaDraft {
  const limits: Record<string, LimitDraft> = {};
  for (const kind of item.kinds) {
    if (!kind.overridden) limits[kind.kind] = { mode: 'default', text: '' };
    else if (kind.limit === null) limits[kind.kind] = { mode: 'unlimited', text: '' };
    else limits[kind.kind] = { mode: 'custom', text: String(kind.limit) };
  }
  const window: WindowDraft = item.daysOverridden
    ? { mode: 'custom', text: String(item.days) }
    : { mode: 'default', text: '' };
  return { limits, window };
}

/** Whole number in range from raw text, or null. Empty or malformed text is never a number. */
function parseWhole(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

/** Switch a limit's mode; entering `custom` with blank text prefills a valid server default, else stays blank. */
export function withLimitMode(draft: LimitDraft, mode: LimitMode, fallback: number | null): LimitDraft {
  if (mode === 'custom' && draft.text.trim() === '') {
    const usable =
      fallback !== null && Number.isFinite(fallback) && parseWhole(String(fallback), 0, MAX_QUOTA_LIMIT) !== null;
    return { mode, text: usable ? String(fallback) : '' };
  }
  return { ...draft, mode };
}

export function withWindowMode(draft: WindowDraft, mode: WindowMode, fallbackDays: number): WindowDraft {
  if (mode === 'custom' && draft.text.trim() === '') {
    const usable = Number.isFinite(fallbackDays) && parseWhole(String(fallbackDays), 1, MAX_QUOTA_DAYS) !== null;
    return { mode, text: usable ? String(fallbackDays) : '' };
  }
  return { ...draft, mode };
}

export function validateLimitText(text: string): string | null {
  return parseWhole(text, 0, MAX_QUOTA_LIMIT) === null
    ? `Enter a whole number from 0 to ${MAX_QUOTA_LIMIT}.`
    : null;
}

export function validateWindowText(text: string): string | null {
  return parseWhole(text, 1, MAX_QUOTA_DAYS) === null
    ? `Enter a whole number of days from 1 to ${MAX_QUOTA_DAYS}.`
    : null;
}

export function validateDraft(draft: QuotaDraft): QuotaDraftErrors {
  const limits: Record<string, string> = {};
  for (const [kind, limit] of Object.entries(draft.limits)) {
    if (limit.mode !== 'custom') continue;
    const message = validateLimitText(limit.text);
    if (message) limits[kind] = message;
  }
  const window = draft.window.mode === 'custom' ? validateWindowText(draft.window.text) : null;
  return { limits, window };
}

export function isDraftValid(draft: QuotaDraft): boolean {
  const errors = validateDraft(draft);
  return errors.window === null && Object.keys(errors.limits).length === 0;
}

type LimitUpdate = NonNullable<UpdateQuotaRequest['limits']>[string];
type DaysUpdate = NonNullable<UpdateQuotaRequest['days']>;

function limitUpdate(draft: LimitDraft): LimitUpdate | null {
  if (draft.mode === 'default') return { source: 'env' };
  if (draft.mode === 'unlimited') return { source: 'custom', value: null };
  const value = parseWhole(draft.text, 0, MAX_QUOTA_LIMIT);
  return value === null ? null : { source: 'custom', value };
}

function windowUpdate(draft: WindowDraft): DaysUpdate | null {
  if (draft.mode === 'default') return { source: 'env' };
  const value = parseWhole(draft.text, 1, MAX_QUOTA_DAYS);
  return value === null ? null : { source: 'custom', value };
}

function sameLimit(a: LimitDraft, b: LimitDraft): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode !== 'custom') return true;
  const left = parseWhole(a.text, 0, MAX_QUOTA_LIMIT);
  const right = parseWhole(b.text, 0, MAX_QUOTA_LIMIT);
  return left === null || right === null ? a.text.trim() === b.text.trim() : left === right;
}

function sameWindow(a: WindowDraft, b: WindowDraft): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode !== 'custom') return true;
  const left = parseWhole(a.text, 1, MAX_QUOTA_DAYS);
  const right = parseWhole(b.text, 1, MAX_QUOTA_DAYS);
  return left === null || right === null ? a.text.trim() === b.text.trim() : left === right;
}

export function isDraftChanged(draft: QuotaDraft, base: QuotaDraft): boolean {
  if (!sameWindow(draft.window, base.window)) return true;
  return Object.entries(draft.limits).some(([kind, limit]) => {
    const original = base.limits[kind];
    return original === undefined || !sameLimit(limit, original);
  });
}

/**
 * The request body holding only fields that differ from `base`, or null when nothing changed.
 * Fields that fail validation are left out; callers must block Save while the draft is invalid.
 */
export function buildQuotaPatch(draft: QuotaDraft, base: QuotaDraft): UpdateQuotaRequest | null {
  const limits: Record<string, LimitUpdate> = {};
  for (const [kind, limit] of Object.entries(draft.limits)) {
    const original = base.limits[kind];
    if (original !== undefined && sameLimit(limit, original)) continue;
    const update = limitUpdate(limit);
    if (update) limits[kind] = update;
  }
  const days = sameWindow(draft.window, base.window) ? null : windowUpdate(draft.window);
  const hasLimits = Object.keys(limits).length > 0;
  if (!hasLimits && days === null) return null;
  return {
    ...(days !== null ? { days } : {}),
    ...(hasLimits ? { limits } : {}),
  };
}
