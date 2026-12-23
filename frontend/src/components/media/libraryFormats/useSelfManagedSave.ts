import { useCallback, useEffect, useState } from 'react';
import type { LibrarySaveControl } from './registry';

export interface SelfManagedSaveOptions {
  readonly csrfToken: string | null;
  /** Identity of the entry; state reloads when it changes. */
  readonly entryKey: string;
  readonly load: () => Promise<boolean>;
  readonly toggle: (currentlySaved: boolean, csrfToken: string) => Promise<void>;
  readonly errorLabel: string;
}

/**
 * Save control for an entry whose saved state the host does not own (a format fetched from a
 * library match). Loads the current state once, then flips it through `toggle`.
 */
export function useSelfManagedSave({
  csrfToken,
  entryKey,
  load,
  toggle,
  errorLabel,
}: SelfManagedSaveOptions): LibrarySaveControl | null {
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    setSaved(null);
    load()
      .then((value) => {
        if (!cancelled) {
          setSaved(value);
        }
      })
      .catch((err: unknown) => {
        console.warn(`[LibraryFormatsPanel] Failed to load ${errorLabel} state:`, err);
      });
    return () => {
      cancelled = true;
    };
  }, [entryKey]);

  const onToggle = useCallback((): void => {
    if (saved === null || busy || !csrfToken) {
      return;
    }
    setBusy(true);
    toggle(saved, csrfToken)
      .then(() => setSaved(!saved))
      .catch((err: unknown) => {
        console.warn(`[LibraryFormatsPanel] Failed to update ${errorLabel}:`, err);
      })
      .finally(() => setBusy(false));
  }, [saved, busy, csrfToken, toggle, errorLabel]);

  if (saved === null) {
    return null;
  }
  return { saved, disabled: busy || !csrfToken, onToggle };
}
