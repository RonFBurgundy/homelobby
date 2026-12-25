import { ArrowDown, ArrowUp, Eye, EyeOff, RotateCcw } from 'lucide-react';
import type { DiscoverLayoutRowPref } from '@homelobby/shared';
import { Modal } from '../ui';

export interface DiscoverRowOption {
  readonly key: string;
  readonly title: string;
}

export interface DiscoverCustomizeModalProps {
  readonly open: boolean;
  readonly rows: readonly DiscoverRowOption[];
  readonly draftPrefs: readonly DiscoverLayoutRowPref[];
  readonly saving: boolean;
  readonly error: string | null;
  readonly onMove: (index: number, direction: -1 | 1) => void;
  readonly onToggleHidden: (key: string) => void;
  readonly onReset: () => void;
  readonly onSave: () => void;
  readonly onClose: () => void;
}

export function DiscoverCustomizeModal({
  open,
  rows,
  draftPrefs,
  saving,
  error,
  onMove,
  onToggleHidden,
  onReset,
  onSave,
  onClose,
}: DiscoverCustomizeModalProps): JSX.Element | null {
  if (!open) {
    return null;
  }

  const titleByKey = new Map(rows.map((r) => [r.key, r.title]));

  return (
    <Modal
      open
      onClose={onClose}
      title="Customize Discover rows"
      closeLabel="Close customize rows modal"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onReset}
            disabled={saving}
            className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-2.5 text-micro text-ink/85"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Reset defaults
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="tape-deck-btn h-8 px-3 text-micro text-ink/85"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              className="tape-deck-btn h-8 px-3 text-micro text-amber disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save layout'}
            </button>
          </div>
        </div>
      }
    >
      <p className="mb-3 text-micro text-ink-secondary">
        Reorder rows or hide sections you do not want on your Discover feed.
      </p>
        <div className="space-y-1.5">
          {draftPrefs.length === 0 ? (
            <p className="py-6 text-center text-xs text-ink-secondary">
              No Discover rows available yet.
            </p>
          ) : (
            draftPrefs.map((pref, index) => {
              const title = titleByKey.get(pref.key) ?? pref.key;
              return (
                <div
                  key={pref.key}
                  className={`flex items-center justify-between gap-2 rounded-card border px-3 py-2 ${
                    pref.hidden
                      ? 'border-line-subtle bg-obsidian opacity-60'
                      : 'border-line bg-elevated'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                    {title}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onMove(index, -1)}
                      disabled={index === 0 || saving}
                      aria-label={`Move ${title} up`}
                      className="tape-deck-btn inline-flex h-7 w-7 items-center justify-center p-0 text-ink/85 disabled:opacity-40"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(index, 1)}
                      disabled={index === draftPrefs.length - 1 || saving}
                      aria-label={`Move ${title} down`}
                      className="tape-deck-btn inline-flex h-7 w-7 items-center justify-center p-0 text-ink/85 disabled:opacity-40"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleHidden(pref.key)}
                      disabled={saving}
                      aria-label={pref.hidden ? `Show ${title}` : `Hide ${title}`}
                      className={`tape-deck-btn inline-flex h-7 items-center gap-1 px-2 text-micro ${
                        pref.hidden ? 'text-ink-secondary' : 'text-amber'
                      }`}
                    >
                      {pref.hidden ? (
                        <>
                          <EyeOff className="h-3 w-3" aria-hidden="true" />
                          Hidden
                        </>
                      ) : (
                        <>
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          Shown
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}

          {error && (
            <p className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error">
              {error}
            </p>
          )}
        </div>
    </Modal>
  );
}
