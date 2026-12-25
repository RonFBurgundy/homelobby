import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AdminQuotaIntegration, AdminQuotaKind } from '@homelobby/shared';
import { fetchAdminQuotas, updateQuota } from '../services/quotaSettingsApi';
import { useToast } from '../components/ui';
import {
  buildQuotaPatch,
  draftFromIntegration,
  isDraftChanged,
  isDraftValid,
  validateDraft,
  withLimitMode,
  withWindowMode,
  type LimitDraft,
  type LimitMode,
  type QuotaDraft,
  type WindowMode,
} from './quotaFormState';

export interface QuotaCardStatus {
  readonly saving: boolean;
  readonly saved: boolean;
  readonly error: string | null;
}

export const IDLE_QUOTA_STATUS: QuotaCardStatus = { saving: false, saved: false, error: null };

const CONTROL_CLASS =
  'h-11 w-full rounded-ctl border border-line bg-elevated px-3 text-xs text-ink focus:border-amber focus:outline-none';

const DISABLED_CLASS = 'disabled:cursor-not-allowed disabled:opacity-50';
const ROW_GRID_CLASS =
  'grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_14rem_minmax(0,1fr)] sm:items-start';

function describeDays(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

function describeLimit(limit: number | null): string {
  return limit === null ? 'unlimited' : String(limit);
}

interface LimitRowProps {
  readonly idBase: string;
  readonly kind: AdminQuotaKind;
  readonly draft: LimitDraft;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (next: LimitDraft) => void;
}

function LimitRow({ idBase, kind, draft, error, disabled, onChange }: LimitRowProps): JSX.Element {
  const modeId = `${idBase}-mode`;
  const valueId = `${idBase}-value`;
  const errorId = `${idBase}-error`;
  const zeroId = `${idBase}-zero`;
  const blank = draft.mode === 'custom' && draft.text.trim() === '';
  const isZero = draft.mode === 'custom' && !error && draft.text.trim() !== '' && Number(draft.text.trim()) === 0;
  const describedBy = error ? errorId : isZero ? zeroId : undefined;
  return (
    <div className={ROW_GRID_CLASS}>
      <label htmlFor={modeId} className="text-xs text-ink-secondary sm:pt-3">
        {kind.label}
      </label>
      <select
        id={modeId}
        name={modeId}
        value={draft.mode}
        onChange={(event) => onChange(withLimitMode(draft, event.target.value as LimitMode, kind.fallback))}
        disabled={disabled}
        className={`${CONTROL_CLASS} ${DISABLED_CLASS}`}
      >
        <option value="default">{`Server default (${describeLimit(kind.fallback)})`}</option>
        <option value="unlimited">Unlimited</option>
        <option value="custom">Custom</option>
      </select>
      {draft.mode === 'custom' ? (
        <div className="min-w-0">
          <label htmlFor={valueId} className="sr-only">
            {`${kind.label} limit`}
          </label>
          <input
            id={valueId}
            name={valueId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={draft.text}
            aria-invalid={error && !blank ? 'true' : undefined}
            aria-describedby={describedBy}
            onChange={(event) => onChange({ ...draft, text: event.target.value })}
            disabled={disabled}
            className={`${CONTROL_CLASS} ${DISABLED_CLASS}`}
          />
          <div className="min-h-[1.5rem]">
            {error ? (
              <p id={errorId} className={`mt-1 text-micro ${blank ? 'text-ink-secondary' : 'text-status-error'}`}>
                {error}
              </p>
            ) : null}
            {isZero ? (
              <p id={zeroId} className="mt-1 text-micro text-ink-secondary">
                Requests of this kind are turned off.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface QuotaCardProps {
  readonly item: AdminQuotaIntegration;
  readonly draft: QuotaDraft;
  readonly status: QuotaCardStatus;
  readonly canSave: boolean;
  readonly onChange: (next: QuotaDraft) => void;
  readonly onSave: () => void;
}

/** One integration: a row per request kind, the window, and its own Save button. */
export function QuotaCard({ item, draft, status, canSave, onChange, onSave }: QuotaCardProps): JSX.Element {
  const base = draftFromIntegration(item);
  const errors = validateDraft(draft);
  const changed = isDraftChanged(draft, base);
  const valid = isDraftValid(draft);
  const idBase = `quota-${item.integration}`;
  const windowModeId = `${idBase}-window-mode`;
  const windowValueId = `${idBase}-window-value`;
  const windowErrorId = `${idBase}-window-error`;
  const windowBlank = draft.window.mode === 'custom' && draft.window.text.trim() === '';
  return (
    <section aria-labelledby={`${idBase}-title`} className="space-y-3 rounded-card border border-line-subtle bg-card p-3">
      <h3 id={`${idBase}-title`} className="text-sm font-semibold text-ink">
        {item.label}
      </h3>
      {item.kinds.map((kind) => {
        const limit = draft.limits[kind.kind];
        if (!limit) return null;
        return (
          <LimitRow
            key={kind.kind}
            idBase={`${idBase}-${kind.kind}`}
            kind={kind}
            draft={limit}
            error={errors.limits[kind.kind]}
            disabled={status.saving}
            onChange={(next) => onChange({ ...draft, limits: { ...draft.limits, [kind.kind]: next } })}
          />
        );
      })}
      <div className={ROW_GRID_CLASS}>
        <label htmlFor={windowModeId} className="text-xs text-ink-secondary sm:pt-3">
          Window
        </label>
        <select
          id={windowModeId}
          name={windowModeId}
          value={draft.window.mode}
          onChange={(event) =>
            onChange({
              ...draft,
              window: withWindowMode(draft.window, event.target.value as WindowMode, item.fallbackDays),
            })
          }
          disabled={status.saving}
          className={`${CONTROL_CLASS} ${DISABLED_CLASS}`}
        >
          <option value="default">{`Server default (${describeDays(item.fallbackDays)})`}</option>
          <option value="custom">Custom</option>
        </select>
        {draft.window.mode === 'custom' ? (
          <div className="min-w-0">
            <label htmlFor={windowValueId} className="sr-only">
              {`${item.label} window in days`}
            </label>
            <input
              id={windowValueId}
              name={windowValueId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={draft.window.text}
              aria-invalid={errors.window && !windowBlank ? 'true' : undefined}
              aria-describedby={errors.window ? windowErrorId : undefined}
              onChange={(event) => onChange({ ...draft, window: { ...draft.window, text: event.target.value } })}
              disabled={status.saving}
              className={`${CONTROL_CLASS} ${DISABLED_CLASS}`}
            />
            <div className="min-h-[1.5rem]">
              {errors.window ? (
                <p
                  id={windowErrorId}
                  className={`mt-1 text-micro ${windowBlank ? 'text-ink-secondary' : 'text-status-error'}`}
                >
                  {errors.window}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={!changed || !valid || status.saving || !canSave}
          className="tape-deck-btn inline-flex h-11 w-full items-center justify-center px-4 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {status.saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </section>
  );
}

export interface QuotaCardsProps {
  readonly integrations: readonly AdminQuotaIntegration[];
  readonly drafts: Readonly<Record<string, QuotaDraft>>;
  readonly statuses: Readonly<Record<string, QuotaCardStatus>>;
  readonly canSave: boolean;
  readonly onChange: (integration: string, next: QuotaDraft) => void;
  readonly onSave: (integration: string) => void;
}

/** Pure presentation of the request-limit cards; no fetching. */
export function QuotaCards({ integrations, drafts, statuses, canSave, onChange, onSave }: QuotaCardsProps): JSX.Element {
  return (
    <div className="space-y-4">
      <p className="text-xs text-ink-secondary">
        Limits apply to each user. Admins are exempt. Services that enforce their own limits are managed in that
        service and are not listed here.
      </p>
      {integrations.length === 0 ? (
        <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          No connected service uses Home Lobby request limits.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {integrations.map((item) => (
            <QuotaCard
              key={item.integration}
              item={item}
              draft={drafts[item.integration] ?? draftFromIntegration(item)}
              status={statuses[item.integration] ?? IDLE_QUOTA_STATUS}
              canSave={canSave}
              onChange={(next) => onChange(item.integration, next)}
              onSave={() => onSave(item.integration)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export interface QuotasSectionProps {
  readonly csrfToken: string | null;
}

function QuotasSkeleton(): JSX.Element {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading request limits…">
      <div className="h-4 w-2/3 animate-pulse rounded-ctl bg-elevated" />
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {[0, 1].map((idx) => (
          <div
            key={idx}
            className="space-y-3 rounded-card border border-line-subtle bg-card p-3"
          >
            <div className="h-4 w-32 animate-pulse rounded-ctl bg-elevated" />
            <div className="h-11 w-full animate-pulse rounded-ctl bg-elevated" />
            <div className="h-11 w-full animate-pulse rounded-ctl bg-elevated" />
            <div className="h-11 w-24 animate-pulse rounded-ctl bg-elevated" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Admin editor for per-user request limits of each integration. */
export function QuotasSection({ csrfToken }: QuotasSectionProps): JSX.Element {
  const [integrations, setIntegrations] = useState<AdminQuotaIntegration[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, QuotaDraft>>({});
  const [statuses, setStatuses] = useState<Record<string, QuotaCardStatus>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const toast = useToast();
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
    fetchAdminQuotas()
      .then((list) => {
        if (!mountedRef.current) return;
        setIntegrations(list);
        setDrafts(Object.fromEntries(list.map((item) => [item.integration, draftFromIntegration(item)])));
      })
      .catch((err: unknown) => {
        console.error('Unable to load request limits', err);
        if (mountedRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load request limits.');
        }
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const change = useCallback((integration: string, next: QuotaDraft): void => {
    setDrafts((prev) => ({ ...prev, [integration]: next }));
    setStatuses((prev) => ({ ...prev, [integration]: IDLE_QUOTA_STATUS }));
  }, []);

  const save = useCallback(
    (integration: string): void => {
      if (!csrfToken || !integrations) return;
      if (inFlightRef.current.has(integration)) return;
      const current = integrations.find((item) => item.integration === integration);
      const draft = drafts[integration];
      if (!current || !draft) return;
      const patch = buildQuotaPatch(draft, draftFromIntegration(current));
      if (!patch) return;
      inFlightRef.current.add(integration);
      setStatuses((prev) => ({ ...prev, [integration]: { saving: true, saved: false, error: null } }));
      updateQuota(integration, patch, csrfToken)
        .then((list) => {
          inFlightRef.current.delete(integration);
          if (!mountedRef.current) return;
          const fresh = list.find((item) => item.integration === integration);
          if (fresh) {
            // Only this card takes the server's values; other cards keep their unsaved edits.
            setIntegrations((prev) =>
              prev ? prev.map((item) => (item.integration === integration ? fresh : item)) : prev,
            );
            setDrafts((prev) => ({ ...prev, [integration]: draftFromIntegration(fresh) }));
          }
          setStatuses((prev) => ({ ...prev, [integration]: { saving: false, saved: true, error: null } }));
          toast.success('Limits saved');
        })
        .catch((err: unknown) => {
          inFlightRef.current.delete(integration);
          console.error('Unable to save request limits', { integration, err });
          if (!mountedRef.current) return;
          const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
          const message = `Could not save those limits.${reason}`;
          setStatuses((prev) => ({
            ...prev,
            [integration]: { saving: false, saved: false, error: message },
          }));
          toast.error(message);
        });
    },
    [csrfToken, integrations, drafts, toast],
  );

  if (integrations === null) {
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
      <QuotasSkeleton />
    );
  }

  return (
    <QuotaCards
      integrations={integrations}
      drafts={drafts}
      statuses={statuses}
      canSave={csrfToken !== null}
      onChange={change}
      onSave={save}
    />
  );
}
