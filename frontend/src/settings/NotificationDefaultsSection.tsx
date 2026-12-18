import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { AdminNotificationDefault } from '@homelobby/shared';
import { fetchNotificationDefaults, updateNotificationDefault } from '../services/notificationDefaultsApi';
import { ListRow } from '../components/ui';
import { FeatureSwitch } from './FeaturesSection';
import {
  INITIAL_NOTIFICATION_DEFAULTS_STATE,
  displayedEmail,
  isSaving,
  notificationDefaultsReducer,
  type NotificationDefaultsState,
} from './notificationDefaultsState';

export interface NotificationDefaultsListProps {
  readonly state: NotificationDefaultsState;
  /** False while there is no session token to save with. */
  readonly canSave: boolean;
  readonly onToggle: (source: string, email: boolean) => void;
  readonly onReset: (source: string) => void;
}

function SourceRow({
  item,
  state,
  canSave,
  onToggle,
  onReset,
}: {
  readonly item: AdminNotificationDefault;
  readonly state: NotificationDefaultsState;
  readonly canSave: boolean;
  readonly onToggle: (source: string, email: boolean) => void;
  readonly onReset: (source: string) => void;
}): JSX.Element {
  const labelId = `notification-default-${item.source}`;
  const busy = isSaving(state, item.source);
  const error = state.errors[item.source];
  const showOverride = item.overridden && !busy;
  return (
    <ListRow
      title={<span id={labelId}>{item.label}</span>}
      meta="Email new notifications"
      status={
        <FeatureSwitch
          labelId={labelId}
          checked={displayedEmail(state, item)}
          disabled={busy || !canSave}
          busy={busy}
          onChange={(next) => onToggle(item.source, next)}
        />
      }
    >
      {showOverride ? (
        <div className="mt-1 flex flex-wrap items-center gap-3 border-t border-line-subtle pt-2">
          <span className="text-micro text-ink-secondary">Changed from the built-in default</span>
          <button
            type="button"
            disabled={!canSave}
            onClick={() => onReset(item.source)}
            className="tape-deck-btn inline-flex h-11 items-center px-3 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50"
          >
            Reset
          </button>
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="mt-1 break-words rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
        >
          {error}
        </div>
      ) : null}
    </ListRow>
  );
}

/** Pure presentation of the notification switches; no fetching. */
export function NotificationDefaultsList({
  state,
  canSave,
  onToggle,
  onReset,
}: NotificationDefaultsListProps): JSX.Element {
  const sources = state.data?.sources ?? [];
  return (
    <div className="space-y-4">
      <p className="text-xs text-ink-secondary">
        Whether new notifications are also emailed, for people who have not chosen for themselves. Everyone can change
        this for their own account.
      </p>
      {state.data && !state.data.emailConfigured ? (
        <p className="rounded-[4px] border border-line-subtle bg-card p-3 text-xs text-ink-secondary">
          Email is not set up on this server, so nothing is sent yet.
        </p>
      ) : null}
      {sources.length === 0 ? (
        <p className="rounded-[4px] border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          No connected service sends notifications.
        </p>
      ) : (
        <ul className="space-y-2" aria-label="Notification sources">
          {sources.map((item) => (
            <SourceRow
              key={item.source}
              item={item}
              state={state}
              canSave={canSave}
              onToggle={onToggle}
              onReset={onReset}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

export interface NotificationDefaultsSectionProps {
  readonly csrfToken: string | null;
}

/** Admin switches for which notifications are emailed by default. */
export function NotificationDefaultsSection({ csrfToken }: NotificationDefaultsSectionProps): JSX.Element {
  const [state, dispatch] = useReducer(notificationDefaultsReducer, INITIAL_NOTIFICATION_DEFAULTS_STATE);
  const [loadError, setLoadError] = useState<string | null>(null);
  const seqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    setLoadError(null);
    fetchNotificationDefaults()
      .then((data) => {
        if (mountedRef.current) dispatch({ type: 'loaded', data });
      })
      .catch((err: unknown) => {
        console.error('Unable to load notification defaults', err);
        if (mountedRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load notification defaults.');
        }
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const send = useCallback(
    (source: string, email: boolean | null): void => {
      if (!csrfToken || inFlightRef.current.has(source)) return;
      inFlightRef.current.add(source);
      seqRef.current += 1;
      dispatch({ type: 'started', source, email, seq: seqRef.current });
      updateNotificationDefault(source, email, csrfToken)
        .then((data) => {
          inFlightRef.current.delete(source);
          if (mountedRef.current) dispatch({ type: 'succeeded', source, data });
        })
        .catch((err: unknown) => {
          inFlightRef.current.delete(source);
          console.error('Unable to change notification default', { source, err });
          if (!mountedRef.current) return;
          const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
          dispatch({ type: 'failed', source, message: `Could not change that default.${reason}` });
        });
    },
    [csrfToken],
  );

  const toggle = useCallback((source: string, email: boolean): void => send(source, email), [send]);
  const reset = useCallback((source: string): void => send(source, null), [send]);

  if (state.data === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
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
      <div className="flex items-center gap-2 py-6 text-xs text-ink-secondary">
        <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
        Loading notification defaults...
      </div>
    );
  }

  return (
    <NotificationDefaultsList state={state} canSave={csrfToken !== null} onToggle={toggle} onReset={reset} />
  );
}
