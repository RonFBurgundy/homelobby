import { useEffect, useState } from 'react';
import { Layers, Loader2, RefreshCw } from 'lucide-react';
import {
  bookPeopleItemKey,
  loadBookSeriesItems,
  openBookPeopleItem,
  renderBookPeopleItem,
  type BookPeopleItem,
} from '../components/browse/bookPeopleSources';
import { Modal, ToolButton } from '../components/ui';
import type { DetailContext, DetailProvider } from './types';

type SeriesLoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly items: readonly BookPeopleItem[] }
  | { readonly status: 'error' };

/** Stacked detail window listing the library and requestable titles of one book series. */
function BookSeriesWindow({
  name,
  ctx,
}: {
  readonly name: string;
  readonly ctx: DetailContext;
}): JSX.Element {
  const [state, setState] = useState<SeriesLoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });

    void loadBookSeriesItems(name)
      .then((items) => {
        if (!cancelled) {
          setState({ status: 'ready', items });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn(`Could not load series "${name}":`, err);
        setState({ status: 'error' });
      });

    return () => {
      cancelled = true;
    };
  }, [name, attempt]);

  return (
    <Modal
      open
      onClose={ctx.onClose}
      size="lg"
      title={name}
      titleIcon={<Layers className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />}
      closeLabel="Close series"
    >
      {state.status === 'loading' && (
        <div
          aria-busy="true"
          className="flex items-center justify-center gap-2 py-16 text-xs text-ink-secondary"
        >
          <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
          <span>Loading series…</span>
        </div>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2.5 text-xs text-status-error"
        >
          <span>Could not load this series.</span>
          <ToolButton
            icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            label="Retry"
            onClick={() => setAttempt((prev) => prev + 1)}
          />
        </div>
      )}

      {state.status === 'ready' && state.items.length === 0 && (
        <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
          No titles found for this series.
        </div>
      )}

      {state.status === 'ready' && state.items.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {state.items.map((entry) => (
            <div key={bookPeopleItemKey(entry)} className="min-w-0">
              {renderBookPeopleItem(entry, () => openBookPeopleItem(entry, ctx.openDetail))}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** Detail provider for `provider === 'book-series'` windows. */
export function createBookSeriesProvider(): DetailProvider {
  return {
    id: 'book-series',
    canOpen: (ref) => ref.provider === 'book-series' && ref.id.trim() !== '',
    render: (ref, ctx) => <BookSeriesWindow name={ref.id} ctx={ctx} />,
  };
}
