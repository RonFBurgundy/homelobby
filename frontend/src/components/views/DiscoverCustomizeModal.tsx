import { useEffect } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, RotateCcw, X } from 'lucide-react';
import type { DiscoverLayoutRowPref } from '@homelobby/shared';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';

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
  useHistoryLayer(open, onClose);
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const titleByKey = new Map(rows.map((r) => [r.key, r.title]));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="discover-customize-title"
        className="flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:h-auto sm:max-h-[90dvh] sm:max-w-lg sm:rounded-[4px]"
      >
        <div className="flex items-center justify-between border-b border-line-subtle px-4 py-3">
          <div>
            <h2
              id="discover-customize-title"
              className="font-mono text-xs font-bold uppercase tracking-wider text-white"
            >
              Customize Discover Rows
            </h2>
            <p className="mt-0.5 text-micro text-[var(--text-secondary)]">
              Reorder rows or hide sections you do not want on your Discover feed.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customize rows modal"
            className="tape-deck-btn inline-flex h-8 w-8 items-center justify-center p-0 text-neutral-300"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body-scroll flex-1 space-y-1.5 overflow-y-auto p-4">
          {draftPrefs.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
              No Discover rows available yet.
            </p>
          ) : (
            draftPrefs.map((pref, index) => {
              const title = titleByKey.get(pref.key) ?? pref.key;
              return (
                <div
                  key={pref.key}
                  className={`flex items-center justify-between gap-2 rounded-[4px] border px-3 py-2 ${
                    pref.hidden
                      ? 'border-line-subtle bg-obsidian opacity-60'
                      : 'border-line bg-elevated'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">
                    {title}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onMove(index, -1)}
                      disabled={index === 0 || saving}
                      aria-label={`Move ${title} up`}
                      className="tape-deck-btn inline-flex h-7 w-7 items-center justify-center p-0 text-neutral-300 disabled:opacity-40"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(index, 1)}
                      disabled={index === draftPrefs.length - 1 || saving}
                      aria-label={`Move ${title} down`}
                      className="tape-deck-btn inline-flex h-7 w-7 items-center justify-center p-0 text-neutral-300 disabled:opacity-40"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleHidden(pref.key)}
                      disabled={saving}
                      aria-label={pref.hidden ? `Show ${title}` : `Hide ${title}`}
                      className={`tape-deck-btn inline-flex h-7 items-center gap-1 px-2 text-micro ${
                        pref.hidden ? 'text-neutral-400' : 'text-amber'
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
            <p className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error">
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle px-4 py-3">
          <button
            type="button"
            onClick={onReset}
            disabled={saving}
            className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-2.5 text-micro text-neutral-300"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Reset Defaults
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="tape-deck-btn h-8 px-3 text-micro text-neutral-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              className="tape-deck-btn h-8 px-3 text-micro text-amber disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Layout'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
