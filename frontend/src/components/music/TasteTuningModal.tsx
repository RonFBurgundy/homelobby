import { useCallback, useEffect, useId, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import type { TasteSettings } from '@homelobby/shared';
import { fetchTasteSettings, undoTasteFeedback } from '../../services/musicTasteApi';
import { ListRow } from '../ui';
import { tasteMapCache } from './tasteMap/tasteMapCache';
import { tasteHiddenStore } from './tasteHiddenStore';
import { buildTuningLists, type TuningEntry } from './tasteTuning';

export interface TasteTuningButtonProps {
  readonly onOpen: () => void;
}

/** Toolbar button that opens the tuning dialog. */
export function TasteTuningButton({ onOpen }: TasteTuningButtonProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Tune your picks"
      title="Tune your picks"
      className="tape-deck-btn inline-flex h-8 shrink-0 items-center justify-center px-2.5 text-micro text-neutral-200"
    >
      <SlidersHorizontal className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
    </button>
  );
}

export interface TasteTuningModalProps {
  readonly open: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly onClose: () => void;
}

/** Lists what the user hid or asked for more of, with Undo for each. */
export function TasteTuningModal({ open, csrfToken, userId, onClose }: TasteTuningModalProps): JSX.Element | null {
  const titleId = useId();
  const [settings, setSettings] = useState<TasteSettings | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchTasteSettings()
      .then((res) => {
        if (!cancelled) setSettings(res);
      })
      .catch((err: unknown) => {
        console.warn('Could not load taste choices', err instanceof Error ? err.message : err);
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load your choices');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleUndo = useCallback(
    async (entry: TuningEntry): Promise<void> => {
      if (!csrfToken) {
        setError('Sign in again to save that');
        return;
      }
      setBusyId(entry.id);
      setError(null);
      try {
        const next = await undoTasteFeedback(entry.kind, entry.key, csrfToken);
        setSettings(next);
        if (entry.kind === 'hide_artist') tasteHiddenStore.unhide(userId, 'artist', entry.title);
        if (entry.kind === 'hide_genre') tasteHiddenStore.unhide(userId, 'genre', entry.title);
        tasteMapCache.invalidate(userId);
      } catch (err: unknown) {
        console.warn('Could not undo taste feedback', { kind: entry.kind, err: err instanceof Error ? err.message : 'Unknown error' });
        setError(err instanceof Error ? err.message : 'Could not undo that');
      } finally {
        setBusyId(null);
      }
    },
    [csrfToken, userId],
  );

  if (!open) return null;
  const { hidden, leaning } = buildTuningLists(settings);

  const renderList = (entries: readonly TuningEntry[], empty: string, undoLabel: string): JSX.Element =>
    entries.length === 0 ? (
      <p className="rounded-[4px] border border-line-subtle bg-card p-3 text-xs text-[var(--text-secondary)]">{empty}</p>
    ) : (
      <ul className="space-y-2">
        {entries.map((entry) => (
          <ListRow
            key={entry.id}
            title={entry.title}
            subtitle={entry.subtitle}
            tools={
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void handleUndo(entry)}
                aria-label={`${undoLabel} ${entry.title}`}
                className="tape-deck-btn h-8 px-3 text-micro text-amber disabled:opacity-50"
              >
                {undoLabel}
              </button>
            }
          />
        ))}
      </ul>
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:h-[min(85dvh,40rem)] sm:max-w-xl sm:rounded-[4px]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line-subtle px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
              <h2 id={titleId} className="font-mono text-xs font-bold uppercase tracking-wider text-white">
                Tune your picks
              </h2>
            </div>
            <p className="mt-1 text-micro text-[var(--text-secondary)]">
              Artists and genres you hid, and artists you asked for more of.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tune your picks"
            className="tape-deck-btn inline-flex h-11 w-11 shrink-0 items-center justify-center p-0 text-neutral-300 sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          {error ? (
            <div role="alert" className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error">
              {error}
            </div>
          ) : null}
          {loading && !settings ? (
            <p className="text-xs text-[var(--text-secondary)]">Loading...</p>
          ) : (
            <>
              <section className="space-y-2">
                <h3 className="font-mono text-micro font-bold uppercase tracking-wider text-neutral-300">Hidden</h3>
                {renderList(hidden, 'Nothing hidden. Hide an artist or genre from a card or the map and it shows up here.', 'Undo')}
              </section>
              <section className="space-y-2">
                <h3 className="font-mono text-micro font-bold uppercase tracking-wider text-neutral-300">Leaning toward</h3>
                {renderList(leaning, 'No artists yet. Choose More like this on an artist card to lean Discover toward them.', 'Undo')}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
