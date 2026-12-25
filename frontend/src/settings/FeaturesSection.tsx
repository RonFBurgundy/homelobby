import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AdminFeatureItem } from '@homelobby/shared';
import { fetchAdminFeatures, updateFeature } from '../services/featuresApi';
import { ListRow, useToast } from '../components/ui';
import {
  INITIAL_FEATURE_SWITCH_STATE,
  displayedEnabled,
  featureSwitchReducer,
  type FeatureSwitchState,
} from './featureSwitchState';

export interface FeatureSwitchProps {
  readonly labelId?: string;
  readonly ariaLabel?: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onChange: (next: boolean) => void;
}

/** Accessible on/off switch with a 44 px touch target. */
export function FeatureSwitch({ labelId, ariaLabel, checked, disabled, busy, onChange }: FeatureSwitchProps): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={ariaLabel ? undefined : labelId}
      aria-label={ariaLabel}
      aria-busy={busy ? 'true' : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex h-11 w-12 shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        aria-hidden="true"
        className={`relative inline-block h-6 w-11 rounded-card border bg-elevated shadow-[inset_0_2px_4px_rgb(var(--c-black)/0.85),0_1px_0_rgb(var(--c-white)/0.04)] transition-colors ${
          checked ? 'border-amber/60' : 'border-line'
        }`}
      >
        <span
          className={`absolute top-0.5 h-[18px] w-[18px] rounded-ctl border transition-all ${
            checked
              ? 'left-[22px] border-amber/80 border-t-ink/40 bg-amber shadow-led-amber-soft'
              : 'left-0.5 border-line border-t-ink/20 bg-ink-muted shadow-[0_2px_3px_rgb(var(--c-black)/0.85)]'
          }`}
        />
      </span>
    </button>
  );
}

export interface FeatureListProps {
  readonly state: FeatureSwitchState;
  /** False while there is no session token to save with. */
  readonly canSave: boolean;
  readonly onToggle: (id: string, enabled: boolean) => void;
  readonly onOpenConnections: () => void;
}

function FeatureRow({
  item,
  state,
  canSave,
  onToggle,
  onOpenConnections,
}: {
  readonly item: AdminFeatureItem;
  readonly state: FeatureSwitchState;
  readonly canSave: boolean;
  readonly onToggle: (id: string, enabled: boolean) => void;
  readonly onOpenConnections: () => void;
}): JSX.Element {
  const labelId = `feature-label-${item.id}`;
  const busy = state.pending[item.id] !== undefined;
  return (
    <ListRow
      title={<span id={labelId}>{item.label}</span>}
      meta={item.description}
      status={
        <FeatureSwitch
          labelId={labelId}
          checked={displayedEnabled(state, item)}
          disabled={!item.configured || busy || !canSave}
          busy={busy}
          onChange={(next) => onToggle(item.id, next)}
        />
      }
    >
      {!item.configured ? (
        <div className="mt-1 border-t border-line-subtle pt-2">
          <button
            type="button"
            onClick={onOpenConnections}
            className="tape-deck-btn inline-flex h-8 items-center px-3 text-micro text-ink-secondary"
          >
            See connections
          </button>
        </div>
      ) : null}
    </ListRow>
  );
}

/** Pure presentation of the feature switches; no fetching. */
export function FeatureList({ state, canSave, onToggle, onOpenConnections }: FeatureListProps): JSX.Element {
  const features = state.features ?? [];
  const configured = features.filter((item) => item.configured);
  const notSetUp = features.filter((item) => !item.configured);
  return (
    <div className="space-y-5">
      <p className="text-xs text-ink-secondary">
        Turning a feature off hides it for everyone and blocks it on the server. Requests and history are kept.
      </p>
      {features.length === 0 ? (
        <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          This server does not report any features.
        </p>
      ) : null}
      {configured.length > 0 ? (
        <ul className="space-y-2" aria-label="Features">
          {configured.map((item) => (
            <FeatureRow
              key={item.id}
              item={item}
              state={state}
              canSave={canSave}
              onToggle={onToggle}
              onOpenConnections={onOpenConnections}
            />
          ))}
        </ul>
      ) : null}
      {notSetUp.length > 0 ? (
        <section aria-labelledby="features-not-set-up" className="space-y-2">
          <h3
            id="features-not-set-up"
            className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted"
          >
            Not set up
          </h3>
          <ul className="space-y-2">
            {notSetUp.map((item) => (
              <FeatureRow
                key={item.id}
                item={item}
                state={state}
                canSave={canSave}
                onToggle={onToggle}
                onOpenConnections={onOpenConnections}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export interface FeaturesSectionProps {
  readonly csrfToken: string | null;
  /** Tell the app to reload which features are available, so menus update at once. */
  readonly onFeaturesChanged: () => void;
  readonly openSection: (id: string) => void;
}

function FeaturesSkeleton(): JSX.Element {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading features…">
      <div className="h-4 w-3/4 animate-pulse rounded-ctl bg-elevated" />
      <div className="space-y-2">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="flex h-[68px] items-center justify-between gap-3 rounded-card border border-line-subtle bg-card px-3"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3.5 w-32 animate-pulse rounded-ctl bg-elevated" />
              <div className="h-3 w-56 max-w-full animate-pulse rounded-ctl bg-elevated" />
            </div>
            <div className="h-6 w-11 shrink-0 animate-pulse rounded-card bg-elevated" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Admin switches that hide a configured feature for everyone. Cannot enable what is not set up. */
export function FeaturesSection({ csrfToken, onFeaturesChanged, openSection }: FeaturesSectionProps): JSX.Element {
  const [state, dispatch] = useReducer(featureSwitchReducer, INITIAL_FEATURE_SWITCH_STATE);
  const [loadError, setLoadError] = useState<string | null>(null);
  const toast = useToast();
  const seqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    setLoadError(null);
    fetchAdminFeatures()
      .then((features) => {
        if (mountedRef.current) dispatch({ type: 'loaded', features });
      })
      .catch((err: unknown) => {
        console.error('Unable to load features', err);
        if (mountedRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load features.');
        }
      });
  }, [setLoadError]);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = useCallback(
    (id: string, enabled: boolean): void => {
      if (!csrfToken) return;
      seqRef.current += 1;
      dispatch({ type: 'started', id, enabled, seq: seqRef.current });
      updateFeature(id, enabled, csrfToken)
        .then((features) => {
          if (!mountedRef.current) return;
          dispatch({ type: 'succeeded', id, features });
          onFeaturesChanged();
        })
        .catch((err: unknown) => {
          console.error('Unable to change feature', { id, err });
          if (!mountedRef.current) return;
          const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
          const message = `Could not change that feature.${reason}`;
          dispatch({ type: 'failed', id, message });
          toast.error(message);
        });
    },
    [csrfToken, onFeaturesChanged, toast],
  );

  const openConnections = useCallback(() => openSection('connections'), [openSection]);

  if (state.features === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
      >
        <span className="min-w-0 break-words">{loadError}</span>
        <button type="button" onClick={load} className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-ink-secondary">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    ) : (
      <FeaturesSkeleton />
    );
  }

  return (
    <FeatureList
      state={state}
      canSave={csrfToken !== null}
      onToggle={toggle}
      onOpenConnections={openConnections}
    />
  );
}
