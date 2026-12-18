import {
  DEFAULT_THEME_COLORS,
  THEME_COLOR_KEYS,
  THEME_PRESETS,
  findThemeContrastFailures,
  resolveThemeColors,
  type ThemeColorKey,
  type ThemeColors,
} from "@homelobby/shared";
import { resetAdminTheme, saveAdminTheme } from "../services/themeApi";
import {
  applyThemeColors,
  isHexColor,
  writeCachedTheme,
  type ThemeMetaTarget,
  type ThemeStorage,
  type ThemeStyleTarget,
} from "./applyTheme";

export interface ThemeColorGroup {
  readonly label: string;
  readonly keys: readonly ThemeColorKey[];
}

export const THEME_COLOR_GROUPS: readonly ThemeColorGroup[] = [
  {
    label: "Backgrounds",
    keys: [
      "canvas",
      "surface",
      "elevated",
      "card",
      "card-hover",
      "border-subtle",
      "border-default",
    ],
  },
  { label: "Text", keys: ["text-primary", "text-secondary", "text-muted"] },
  { label: "Accent", keys: ["accent"] },
  { label: "Status", keys: ["success", "error", "info"] },
];

export const THEME_COLOR_LABELS: Readonly<Record<ThemeColorKey, string>> = {
  canvas: "Canvas",
  surface: "Surface",
  elevated: "Elevated",
  card: "Card",
  "card-hover": "Card hover",
  "border-subtle": "Border subtle",
  "border-default": "Border default",
  "text-primary": "Text primary",
  "text-secondary": "Text secondary",
  "text-muted": "Text muted",
  accent: "Accent",
  success: "Success",
  error: "Error",
  info: "Info",
};

const RULE_LABELS: Readonly<Record<string, string>> = {
  "text-primary": "Text primary",
  "text-secondary": "Text secondary",
  accent: "Accent",
};

export interface ThemeEditorState {
  /** Overrides currently stored on the server. */
  readonly saved: ThemeColors;
  /** Resolved palette being edited (what the live preview shows). */
  readonly draft: Readonly<Record<ThemeColorKey, string>>;
  /** Raw text in each hex field, which may be mid-typing and not yet a valid colour. */
  readonly text: Readonly<Record<ThemeColorKey, string>>;
  readonly saving: boolean;
  readonly error: string | null;
  readonly warnings: readonly string[];
  readonly dirty: boolean;
}

export interface ThemeEditorEnvironment {
  readonly root: ThemeStyleTarget;
  readonly meta: ThemeMetaTarget | null;
  readonly storage: ThemeStorage | null;
  readonly csrfToken: string | null;
  readonly initialSaved: ThemeColors;
  readonly fetchImpl?: typeof fetch;
}

/** Only the keys that differ from the defaults, which is what the server stores. */
export function overridesFromDraft(
  draft: Readonly<Record<ThemeColorKey, string>>,
): ThemeColors {
  const overrides: Record<string, string> = {};
  for (const key of THEME_COLOR_KEYS) {
    const value = draft[key].toLowerCase();
    if (value !== DEFAULT_THEME_COLORS[key]) overrides[key] = value;
  }
  return overrides as ThemeColors;
}

export function contrastWarnings(
  draft: Readonly<Record<ThemeColorKey, string>>,
): string[] {
  return findThemeContrastFailures(overridesFromDraft(draft)).map(
    (failure) =>
      `${RULE_LABELS[failure.foreground] ?? failure.foreground} on canvas has contrast ${failure.ratio.toFixed(1)}:1 (needs ${failure.minRatio}:1)`,
  );
}

function sameOverrides(a: ThemeColors, b: ThemeColors): boolean {
  return THEME_COLOR_KEYS.every((key) => a[key] === b[key]);
}

export interface ThemeEditor {
  getState(): ThemeEditorState;
  subscribe(listener: () => void): () => void;
  setColor(key: ThemeColorKey, value: string): void;
  applyPreset(presetId: string): void;
  cancel(): void;
  save(): Promise<void>;
  reset(): Promise<void>;
}

/** Framework-free editor state: live preview on every change, explicit Save, Cancel and Reset. */
export function createThemeEditor(env: ThemeEditorEnvironment): ThemeEditor {
  const listeners = new Set<() => void>();
  let saved = env.initialSaved;
  let draft: Record<ThemeColorKey, string> = { ...resolveThemeColors(saved) };
  let text: Record<ThemeColorKey, string> = { ...draft };
  let saving = false;
  let error: string | null = null;
  let snapshot: ThemeEditorState | null = null;

  const preview = (): void => applyThemeColors(draft, env.root, env.meta);

  const emit = (): void => {
    snapshot = null;
    listeners.forEach((listener) => listener());
  };

  const loadSaved = (): void => {
    draft = { ...resolveThemeColors(saved) };
    text = { ...draft };
    preview();
  };

  const getState = (): ThemeEditorState => {
    snapshot ??= {
      saved,
      draft,
      text,
      saving,
      error,
      warnings: contrastWarnings(draft),
      dirty: !sameOverrides(overridesFromDraft(draft), saved),
    };
    return snapshot;
  };

  const persist = async (
    action: () => ReturnType<typeof resetAdminTheme>,
  ): Promise<void> => {
    saving = true;
    error = null;
    emit();
    try {
      const theme = await action();
      saved = theme.colors;
      writeCachedTheme(env.storage, saved);
      loadSaved();
    } catch (err) {
      error = err instanceof Error ? err.message : "Unable to save the theme.";
    } finally {
      saving = false;
      emit();
    }
  };

  return {
    getState,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setColor(key, value) {
      const trimmed = value.trim();
      text = { ...text, [key]: trimmed };
      if (isHexColor(trimmed)) {
        draft = { ...draft, [key]: trimmed.toLowerCase() };
        preview();
      }
      error = null;
      emit();
    },
    applyPreset(presetId) {
      const preset = THEME_PRESETS.find(
        (candidate) => candidate.id === presetId,
      );
      if (!preset) return;
      draft = { ...preset.colors };
      text = { ...draft };
      error = null;
      preview();
      emit();
    },
    cancel() {
      error = null;
      loadSaved();
      emit();
    },
    async save() {
      if (!env.csrfToken) {
        error = "Sign in again to save the theme.";
        emit();
        return;
      }
      const invalid = THEME_COLOR_KEYS.find((key) => !isHexColor(text[key]));
      if (invalid !== undefined) {
        error = `${THEME_COLOR_LABELS[invalid]} must be a #rrggbb colour.`;
        emit();
        return;
      }
      const csrfToken = env.csrfToken;
      await persist(() =>
        saveAdminTheme(overridesFromDraft(draft), csrfToken, env.fetchImpl),
      );
    },
    async reset() {
      if (!env.csrfToken) {
        error = "Sign in again to reset the theme.";
        emit();
        return;
      }
      const csrfToken = env.csrfToken;
      await persist(() => resetAdminTheme(csrfToken, env.fetchImpl));
    },
  };
}
