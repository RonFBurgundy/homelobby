import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  THEME_PRESETS,
  type ThemeColorKey,
  type ThemeColors,
} from "@homelobby/shared";
import { ConfirmButton, useToast } from "../ui";
import { fetchTheme } from "../../services/themeApi";
import { isHexColor } from "../../theme/applyTheme";
import {
  THEME_COLOR_GROUPS,
  THEME_COLOR_LABELS,
  createThemeEditor,
  type ThemeEditor,
} from "../../theme/themeEditor";

export interface AdminThemeSectionProps {
  readonly csrfToken: string | null;
}

const FOCUS =
  "focus:outline-none focus-visible:ring-1 focus-visible:ring-amber";

interface ThemeEditorPanelProps {
  readonly editor: ThemeEditor;
}

export function ThemeEditorPanel({
  editor,
}: ThemeEditorPanelProps): JSX.Element {
  const baseId = useId();
  const toast = useToast();
  const state = useSyncExternalStore(
    editor.subscribe,
    editor.getState,
    editor.getState,
  );
  const prevErrorRef = useRef<string | null>(state.error);
  useEffect(() => {
    if (state.error !== null && state.error !== prevErrorRef.current) {
      toast.error(state.error);
    }
    prevErrorRef.current = state.error;
  }, [state.error, toast]);
  const hasOverrides = Object.keys(state.saved).length > 0;

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Presets" className="flex flex-wrap gap-2">
        {THEME_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => editor.applyPreset(preset.id)}
            className={`tape-deck-btn h-9 px-3 text-xs text-ink ${FOCUS}`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {THEME_COLOR_GROUPS.map((group) => (
        <fieldset key={group.label} className="space-y-2">
          <legend className="font-mono text-micro uppercase tracking-wider text-amber">
            {group.label}
          </legend>
          {group.keys.map((key: ThemeColorKey) => {
            const label = THEME_COLOR_LABELS[key];
            const textValue = state.text[key];
            const invalid = !isHexColor(textValue);
            return (
              <div key={key} className="flex items-center gap-3">
                <input
                  type="color"
                  aria-label={`${label} colour picker`}
                  value={state.draft[key]}
                  onChange={(event) => editor.setColor(key, event.target.value)}
                  className={`h-9 w-12 shrink-0 cursor-pointer rounded-ctl border border-line bg-surface p-0.5 ${FOCUS}`}
                />
                <label
                  htmlFor={`${baseId}-${key}`}
                  className="min-w-0 flex-1 text-xs font-semibold text-ink"
                >
                  {label}
                </label>
                <input
                  id={`${baseId}-${key}`}
                  type="text"
                  inputMode="text"
                  spellCheck={false}
                  maxLength={7}
                  value={textValue}
                  aria-invalid={invalid}
                  onChange={(event) => editor.setColor(key, event.target.value)}
                  className={`h-9 w-28 rounded-ctl border bg-surface px-2 font-mono text-xs text-ink ${
                    invalid
                      ? "border-status-error"
                      : "border-line"
                  } ${FOCUS}`}
                />
              </div>
            );
          })}
        </fieldset>
      ))}

      <div className="flex flex-wrap justify-end gap-2">
        <ConfirmButton
          size="md"
          variant="danger"
          onConfirm={() => editor.reset()}
          disabled={state.saving || (!hasOverrides && !state.dirty)}
          className={`tape-deck-btn h-9 px-4 text-xs text-ink disabled:opacity-50 ${FOCUS}`}
        >
          Reset to Obsidian &amp; Amber
        </ConfirmButton>
        <button
          type="button"
          onClick={() => editor.cancel()}
          disabled={state.saving || !state.dirty}
          className={`tape-deck-btn h-9 px-4 text-xs text-ink disabled:opacity-50 ${FOCUS}`}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void editor.save()}
          disabled={state.saving || !state.dirty}
          className={`tape-deck-btn h-9 px-4 text-xs text-amber disabled:opacity-50 ${FOCUS}`}
        >
          {state.saving ? "Saving…" : "Save"}
        </button>
      </div>

      <div className="min-h-[2.5rem]">
        {state.warnings.length > 0 && (
          <ul
            aria-label="Contrast warnings"
            className="space-y-1 text-xs text-amber"
          >
            {state.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function AdminThemeSection({
  csrfToken,
}: AdminThemeSectionProps): JSX.Element {
  const [saved, setSaved] = useState<ThemeColors | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchTheme()
      .then((theme) => {
        if (!cancelled) setSaved(theme.colors);
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setLoadError(
            err instanceof Error ? err.message : "Unable to load the theme.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const editor = useMemo(
    () =>
      saved === null
        ? null
        : createThemeEditor({
            root: document.documentElement,
            meta: document.querySelector('meta[name="theme-color"]'),
            storage: window.localStorage,
            csrfToken,
            initialSaved: saved,
          }),
    [saved, csrfToken],
  );

  // Leaving the section discards unsaved previews so the page always shows the saved theme.
  useEffect(() => {
    return () => editor?.cancel();
  }, [editor]);

  return (
    <section
      aria-label="Theme"
      className="space-y-3 rounded-card border border-line bg-surface p-4"
    >
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wider text-ink">
          Theme
        </h2>
        <p className="mt-0.5 text-xs text-ink-secondary">
          Colours for everyone using Home Lobby. Changes preview here until you
          save.
        </p>
      </div>
      {loadError && (
        <p role="alert" className="text-xs text-status-error">
          {loadError}
        </p>
      )}
      {editor === null && !loadError && (
        <div aria-label="Loading theme editor" className="animate-pulse space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="h-9 w-28 rounded-ctl bg-elevated" />
            <div className="h-9 w-24 rounded-ctl bg-elevated" />
            <div className="h-9 w-24 rounded-ctl bg-elevated" />
          </div>
          <div className="h-[34rem] w-full rounded-card bg-elevated" />
          <div className="flex justify-end gap-2">
            <div className="h-9 w-44 rounded-ctl bg-elevated" />
            <div className="h-9 w-20 rounded-ctl bg-elevated" />
            <div className="h-9 w-16 rounded-ctl bg-elevated" />
          </div>
          <div className="min-h-[2.5rem]" />
        </div>
      )}
      {editor !== null && <ThemeEditorPanel editor={editor} />}
    </section>
  );
}
