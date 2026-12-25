import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, RefreshCw } from 'lucide-react';
import { BOOK_ROUTING_AUTO, type AdminBookRoutingResponse } from '@homelobby/shared';
import { fetchAdminBookRouting, updateAdminBookRouting } from '../services/bookRoutingApi';
import { Field, ListRow, useToast } from '../components/ui';
import { FeatureSwitch } from './FeaturesSection';
import {
  buildBookRoutingPatch,
  draftFromBookRouting,
  hasBookRoutingChoice,
  isBookRoutingChanged,
  withKindChoice,
  type BookRoutingDraft,
} from './bookRoutingFormState';

export interface BookRoutingStatus {
  readonly saving: boolean;
  readonly saved: boolean;
  readonly error: string | null;
}

export const IDLE_BOOK_ROUTING_STATUS: BookRoutingStatus = {
  saving: false,
  saved: false,
  error: null,
};

const CONTROL_CLASS =
  'h-11 w-full rounded-ctl border border-line bg-elevated px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

export interface BookRoutingFormProps {
  readonly data: AdminBookRoutingResponse;
  readonly draft: BookRoutingDraft;
  readonly status: BookRoutingStatus;
  readonly canSave: boolean;
  readonly onChange: (next: BookRoutingDraft) => void;
  readonly onSave: () => void;
}

/** Pure presentation of the per-format request routing editor; hidden when fewer than two backends exist for every kind. */
export function BookRoutingForm({
  data,
  draft,
  status,
  canSave,
  onChange,
  onSave,
}: BookRoutingFormProps): JSX.Element | null {
  if (!hasBookRoutingChoice(data)) {
    return null;
  }

  const base = draftFromBookRouting(data);
  const changed = isBookRoutingChanged(draft, base);
  const configuredNames = data.configuredBackends.map((backend) => backend.label).join(', ');

  return (
    <section
      aria-labelledby="book-routing-title"
      className="space-y-4 rounded-card border border-line-subtle bg-card p-3"
    >
      <div className="space-y-1">
        <h3
          id="book-routing-title"
          className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-ink"
        >
          <ArrowLeftRight className="h-4 w-4 text-amber" aria-hidden="true" />
          Request routing
        </h3>
        <p className="text-xs text-ink-secondary">
          Choose which service handles each book format. Configured services:{' '}
          <span className="text-ink">{configuredNames}</span>.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {data.kinds.map((row) => {
          const selectId = `book-routing-${row.kind}`;
          const autoLabel = row.autoBackendLabel
            ? `Automatic (${row.autoBackendLabel})`
            : 'Automatic';
          const value = row.kind === 'ebook' ? draft.ebook : draft.audiobook;
          return (
            <div key={row.kind} className="space-y-1.5">
              <Field
                label={row.label}
                htmlFor={selectId}
                hint={
                  row.backends.length === 0
                    ? `No configured service supports ${row.label.toLowerCase()}.`
                    : undefined
                }
              >
                <select
                  id={selectId}
                  name={selectId}
                  value={value}
                  onChange={(event) =>
                    onChange(withKindChoice(draft, row.kind, event.target.value))
                  }
                  disabled={status.saving || row.backends.length === 0}
                  className={CONTROL_CLASS}
                >
                  <option value={BOOK_ROUTING_AUTO}>{autoLabel}</option>
                  {row.backends.map((backend) => (
                    <option key={backend.id} value={backend.id}>
                      {backend.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          );
        })}
      </div>

      <ul className="space-y-2" aria-label="Fallback behaviour">
        <ListRow
          title={
            <span id="book-routing-fallback-label">
              Fall back to another service if the chosen one is down
            </span>
          }
          meta="If the chosen service cannot be reached or returns a server error, try the next configured service for that format. Validation errors are never retried."
          status={
            <FeatureSwitch
              labelId="book-routing-fallback-label"
              checked={draft.fallback}
              disabled={status.saving || !canSave}
              busy={status.saving}
              onChange={(next) => onChange({ ...draft, fallback: next })}
            />
          }
        />
      </ul>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={!changed || status.saving || !canSave}
          className="tape-deck-btn inline-flex h-11 w-full items-center justify-center px-4 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {status.saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </section>
  );
}

export interface BookRoutingSectionProps {
  readonly csrfToken: string | null;
}

/** Admin editor for choosing which configured integration fulfils ebook vs audiobook requests. */
export function BookRoutingSection({ csrfToken }: BookRoutingSectionProps): JSX.Element | null {
  const toast = useToast();
  const [data, setData] = useState<AdminBookRoutingResponse | null>(null);
  const [draft, setDraft] = useState<BookRoutingDraft | null>(null);
  const [status, setStatus] = useState<BookRoutingStatus>(IDLE_BOOK_ROUTING_STATUS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    setLoadError(null);
    fetchAdminBookRouting()
      .then((loaded) => {
        if (!mountedRef.current) return;
        setData(loaded);
        setDraft(draftFromBookRouting(loaded));
      })
      .catch((err: unknown) => {
        console.error('Unable to load request routing settings', err);
        if (mountedRef.current) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load request routing settings.',
          );
        }
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const change = useCallback((next: BookRoutingDraft): void => {
    setDraft(next);
    setStatus(IDLE_BOOK_ROUTING_STATUS);
  }, []);

  const save = useCallback((): void => {
    if (!csrfToken || !data || !draft || inFlightRef.current) return;
    const patch = buildBookRoutingPatch(draft, draftFromBookRouting(data));
    if (!patch) return;
    inFlightRef.current = true;
    setStatus({ saving: true, saved: false, error: null });
    updateAdminBookRouting(patch, csrfToken)
      .then((fresh) => {
        inFlightRef.current = false;
        if (!mountedRef.current) return;
        setData(fresh);
        setDraft(draftFromBookRouting(fresh));
        setStatus(IDLE_BOOK_ROUTING_STATUS);
        toast.success('Request routing saved');
      })
      .catch((err: unknown) => {
        inFlightRef.current = false;
        console.error('Unable to save request routing settings', err);
        if (!mountedRef.current) return;
        const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
        setStatus(IDLE_BOOK_ROUTING_STATUS);
        toast.error(`Could not save request routing.${reason}`);
      });
  }, [csrfToken, data, draft, toast]);

  if (data === null || draft === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
      >
        <span className="min-w-0 break-words">{loadError}</span>
        <button
          type="button"
          onClick={load}
          className="tape-deck-btn inline-flex h-11 items-center gap-1.5 px-3 text-micro text-ink-secondary"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    ) : (
      <section
        aria-label="Loading request routing"
        className="animate-pulse space-y-4 rounded-card border border-line-subtle bg-card p-3"
      >
        <div className="space-y-1.5">
          <div className="h-4 w-36 rounded-ctl bg-elevated" />
          <div className="h-3 w-72 rounded-ctl bg-elevated" />
        </div>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="h-11 w-full rounded-ctl bg-elevated" />
          <div className="h-11 w-full rounded-ctl bg-elevated" />
        </div>
        <div className="h-14 w-full rounded-card bg-elevated" />
        <div className="h-11 w-20 rounded-ctl bg-elevated" />
      </section>
    );
  }

  return (
    <BookRoutingForm
      data={data}
      draft={draft}
      status={status}
      canSave={csrfToken !== null}
      onChange={change}
      onSave={save}
    />
  );
}
