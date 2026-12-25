import { useCallback, useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { TasteSettings } from '@homelobby/shared';
import { fetchTasteSettings, undoTasteFeedback } from '../../services/musicTasteApi';
import { ListRow, Modal, useToast } from '../ui';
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
      className="tape-deck-btn inline-flex h-8 shrink-0 items-center justify-center px-2.5 text-micro text-ink/90"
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
export function TasteTuningModal({
  open,
  csrfToken,
  userId,
  onClose,
}: TasteTuningModalProps): JSX.Element | null {
  const toast = useToast();
  const [settings, setSettings] = useState<TasteSettings | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchTasteSettings()
      .then((res) => {
        if (!cancelled) setSettings(res);
      })
      .catch((err: unknown) => {
        console.warn('Could not load taste choices', err instanceof Error ? err.message : err);
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : 'Could not load your choices');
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
        toast.error('Sign in again to save that');
        return;
      }
      setBusyId(entry.id);
      try {
        const next = await undoTasteFeedback(entry.kind, entry.key, csrfToken);
        setSettings(next);
        if (entry.kind === 'hide_artist') tasteHiddenStore.unhide(userId, 'artist', entry.title);
        if (entry.kind === 'hide_genre') tasteHiddenStore.unhide(userId, 'genre', entry.title);
        tasteMapCache.invalidate(userId);
      } catch (err: unknown) {
        console.warn('Could not undo taste feedback', {
          kind: entry.kind,
          err: err instanceof Error ? err.message : 'Unknown error',
        });
        toast.error(err instanceof Error ? err.message : 'Could not undo that');
      } finally {
        setBusyId(null);
      }
    },
    [csrfToken, toast, userId],
  );

  if (!open) return null;
  const { hidden, leaning } = buildTuningLists(settings);

  const renderList = (
    entries: readonly TuningEntry[],
    empty: string,
    undoLabel: string,
  ): JSX.Element =>
    entries.length === 0 ? (
      <p className="rounded-card border border-line-subtle bg-card p-3 text-xs text-ink-secondary">
        {empty}
      </p>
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
    <Modal
      open
      onClose={onClose}
      size="md"
      title="Tune your picks"
      titleIcon={<SlidersHorizontal className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />}
      closeLabel="Close tune your picks"
      bodyClassName="space-y-5"
    >
      <p className="text-micro text-ink-secondary">
        Artists and genres you hid, and artists you asked for more of.
      </p>
      {loadError ? (
        <div
          role="alert"
          className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {loadError}
        </div>
      ) : null}
      {loading && !settings ? (
        <p className="text-xs text-ink-secondary">Loading…</p>
      ) : (
        <>
          <section className="space-y-2">
            <h3 className="font-mono text-micro font-bold uppercase tracking-wider text-ink-secondary">
              Hidden
            </h3>
            {renderList(
              hidden,
              'Nothing hidden. Hide an artist or genre from a card or the map and it shows up here.',
              'Undo',
            )}
          </section>
          <section className="space-y-2">
            <h3 className="font-mono text-micro font-bold uppercase tracking-wider text-ink-secondary">
              Leaning toward
            </h3>
            {renderList(
              leaning,
              'No artists yet. Choose More like this on an artist card to lean Discover toward them.',
              'Undo',
            )}
          </section>
        </>
      )}
    </Modal>
  );
}
