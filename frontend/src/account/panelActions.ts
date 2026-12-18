import { useEffect, useRef } from 'react';
import type { PanelNotice } from './panels';

/** True while the component is mounted; read it before setting state after an await. */
export function useMounted(): () => boolean {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return () => mounted.current;
}

export const SESSION_TOKEN_MISSING = 'Session token missing. Please reload the page.';

export interface PanelActionOptions<T> {
  readonly csrfToken: string | null;
  readonly notify: (notice: PanelNotice) => void;
  /** Called with true before the request and false after it; skipped once unmounted. */
  readonly setSaving: (saving: boolean) => void;
  readonly isMounted: () => boolean;
  readonly run: (csrfToken: string) => Promise<T>;
  /** The banner after `run` resolved; may itself be an error notice (a failed test send). */
  readonly done: (value: T) => PanelNotice;
  /** Banner text when `run` throws without a message. */
  readonly failure: string;
}

/**
 * One panel save: needs the session token, shows the saving state, and turns the outcome into a
 * banner through `notify`. Resolves to the value on success and null on any failure.
 */
export async function runPanelAction<T>(options: PanelActionOptions<T>): Promise<T | null> {
  const { csrfToken, notify, setSaving, isMounted, run, done, failure } = options;
  if (!csrfToken) {
    notify({ kind: 'error', message: SESSION_TOKEN_MISSING });
    return null;
  }
  setSaving(true);
  try {
    const value = await run(csrfToken);
    notify(done(value));
    return value;
  } catch (err: unknown) {
    notify({ kind: 'error', message: err instanceof Error ? err.message : failure });
    return null;
  } finally {
    if (isMounted()) setSaving(false);
  }
}

/**
 * `runPanelAction` for a save whose confirmed value must be stored: `store` runs only after the
 * server accepted the change, so a failed save leaves the stored data as it was.
 */
export async function runPanelSave<T>(
  options: PanelActionOptions<T>,
  store: (confirmed: T) => void,
): Promise<boolean> {
  const confirmed = await runPanelAction(options);
  if (confirmed === null) return false;
  store(confirmed);
  return true;
}
