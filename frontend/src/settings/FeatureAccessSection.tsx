import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckSquare, ChevronDown, RefreshCw } from 'lucide-react';
import type { AdminFeatureItem, FeatureAccessUser } from '@homelobby/shared';
import {
  bulkSetFeatureAccess,
  fetchAdminFeatures,
  fetchFeatureAccess,
  setFeatureAccess,
} from '../services/featuresApi';
import { ListRow, Select, StatusChip, ToolButton, useToast } from '../components/ui';
import { groupSelectionState, keepInView, toggleGroupSelection } from '../lib';
import { FeatureSwitch } from './FeaturesSection';

const EMPTY_SELECTION: ReadonlySet<string> = new Set();

export const FEATURE_ACCESS_COUNT_STORAGE_KEY = 'homelobby:feature-access-count';
export const DEFAULT_FEATURE_ACCESS_SKELETON_COUNT = 6;
const FEATURE_ACCESS_SKELETON_MIN = 1;
const FEATURE_ACCESS_SKELETON_MAX = 50;

/** Clamps a stored or measured user count to [1, 50], falling back to the default (6). */
export function clampFeatureAccessSkeletonCount(value: unknown): number {
  let numeric: number;
  if (typeof value === 'number') {
    numeric = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    numeric = Number(value);
  } else {
    return DEFAULT_FEATURE_ACCESS_SKELETON_COUNT;
  }
  if (!Number.isFinite(numeric)) return DEFAULT_FEATURE_ACCESS_SKELETON_COUNT;
  const rounded = Math.round(numeric);
  return Math.min(FEATURE_ACCESS_SKELETON_MAX, Math.max(FEATURE_ACCESS_SKELETON_MIN, rounded));
}

export function readFeatureAccessSkeletonCount(): number {
  if (typeof window === 'undefined') return DEFAULT_FEATURE_ACCESS_SKELETON_COUNT;
  try {
    return clampFeatureAccessSkeletonCount(
      window.localStorage.getItem(FEATURE_ACCESS_COUNT_STORAGE_KEY),
    );
  } catch (err: unknown) {
    console.warn('Unable to read feature access skeleton count', err);
    return DEFAULT_FEATURE_ACCESS_SKELETON_COUNT;
  }
}

export function writeFeatureAccessSkeletonCount(count: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      FEATURE_ACCESS_COUNT_STORAGE_KEY,
      String(clampFeatureAccessSkeletonCount(count)),
    );
  } catch (err: unknown) {
    console.warn('Unable to persist feature access skeleton count', err);
  }
}

/** Formats the confirmation toast after a bulk feature-access update. */
export function bulkToastMessage(
  featureLabel: string,
  denied: boolean,
  count: number,
  skipped: readonly string[] | number = [],
): string {
  const verb = denied ? 'Denied' : 'Allowed';
  const people = `${count} ${count === 1 ? 'person' : 'people'}`;
  const base = `${verb} ${featureLabel} for ${people}`;
  const skippedCount = typeof skipped === 'number' ? skipped : skipped.length;
  if (skippedCount <= 0) return base;
  const admins = `${skippedCount} ${skippedCount === 1 ? 'admin' : 'admins'}`;
  return `${base} (${admins} skipped)`;
}

export interface UserAvatarProps {
  readonly username: string;
  readonly thumb: string | null;
}

/** Square avatar with lazy remote loading and a neutral initial fallback on missing/errored images. */
export function UserAvatar({ username, thumb }: UserAvatarProps): JSX.Element {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const trimmedThumb = thumb?.trim() ?? '';
  const showImage = trimmedThumb.length > 0 && failedUrl !== trimmedThumb;

  if (showImage) {
    return (
      <img
        src={trimmedThumb}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(trimmedThumb)}
        className="h-9 w-9 shrink-0 rounded-card border border-line bg-elevated object-cover"
      />
    );
  }

  const initial = username.trim().charAt(0).toUpperCase() || '?';
  return (
    <div
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-card border border-line bg-elevated font-mono text-xs font-semibold text-ink-secondary"
    >
      {initial}
    </div>
  );
}

export interface UserFeatureAccessRowProps {
  readonly feature: AdminFeatureItem;
  readonly denied: boolean;
  readonly adminExempt: boolean;
  readonly canSave: boolean;
  readonly busy: boolean;
  readonly onToggle: (nextDenied: boolean) => void;
}

/** One configured feature row with a deny switch for the selected user. */
export function UserFeatureAccessRow({
  feature,
  denied,
  adminExempt,
  canSave,
  busy,
  onToggle,
}: UserFeatureAccessRowProps): JSX.Element {
  const labelId = `feature-deny-label-${feature.id}`;
  const disabled = adminExempt || busy || !canSave;
  return (
    <ListRow
      title={<span id={labelId}>{feature.label}</span>}
      meta={feature.description}
      status={
        <div className="flex items-center gap-2">
          {adminExempt ? <StatusChip tone="neutral" label="Admin — always has access" /> : null}
          <FeatureSwitch
            labelId={labelId}
            checked={adminExempt ? false : denied}
            disabled={disabled}
            busy={busy}
            onChange={onToggle}
          />
        </div>
      }
    />
  );
}

export interface FeatureAccessListProps {
  readonly users: readonly FeatureAccessUser[];
  readonly features: readonly AdminFeatureItem[];
  readonly selectedSubject: string | null;
  readonly onSelectUser: (subject: string) => void;
  readonly onToggle: (subject: string, featureId: string, denied: boolean) => void;
  readonly pending: ReadonlySet<string>;
  readonly canSave?: boolean;
  readonly selecting?: boolean;
  readonly selectedSubjects?: ReadonlySet<string>;
  readonly onToggleSelecting?: () => void;
  readonly onToggleSubject?: (subject: string) => void;
  readonly onToggleSelectAll?: () => void;
  readonly selectedFeatureId?: string;
  readonly onSelectFeatureId?: (featureId: string) => void;
  readonly onBulkSet?: (denied: boolean) => void;
  readonly bulkBusy?: boolean;
}

/** Pure presentation of per-user feature deny switches and bulk selection; no fetching. */
export function FeatureAccessList({
  users,
  features,
  selectedSubject,
  onSelectUser,
  onToggle,
  pending,
  canSave = true,
  selecting = false,
  selectedSubjects = EMPTY_SELECTION,
  onToggleSelecting,
  onToggleSubject,
  onToggleSelectAll,
  selectedFeatureId,
  onSelectFeatureId,
  onBulkSet,
  bulkBusy = false,
}: FeatureAccessListProps): JSX.Element {
  const baseId = useId();
  const selectAllId = `${baseId}-select-all`;
  const featureSelectId = `${baseId}-bulk-feature`;
  const selectedUser = users.find((user) => user.subject === selectedSubject) ?? null;
  const configuredFeatures = features.filter((item) => item.configured);
  const selectableSubjects = users
    .filter((user) => user.role !== 'admin')
    .map((user) => user.subject);
  const selectAllState = groupSelectionState(selectableSubjects, selectedSubjects);
  const activeFeatureId =
    selectedFeatureId && configuredFeatures.some((f) => f.id === selectedFeatureId)
      ? selectedFeatureId
      : (configuredFeatures[0]?.id ?? '');
  const selectedCount = selectedSubjects.size;
  const bulkActionsDisabled = selectedCount === 0 || !activeFeatureId || bulkBusy || !canSave;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs text-ink-secondary">
          Denying a feature hides it from this user and blocks it on the server. Admins always keep access.
        </p>
        {users.length > 0 ? (
          <ToolButton
            icon={<CheckSquare className="h-3.5 w-3.5" />}
            label="Select"
            ariaPressed={selecting}
            variant={selecting ? 'accent' : 'default'}
            disabled={bulkBusy}
            onClick={() => onToggleSelecting?.()}
          />
        ) : null}
      </div>
      {users.length === 0 ? (
        <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          No users found.
        </p>
      ) : (
        <section aria-labelledby="feature-access-users-heading" className="space-y-2">
          <h3
            id="feature-access-users-heading"
            className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted"
          >
            Users
          </h3>
          {!selecting && !selectedUser ? (
            <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
              Select a user to manage feature access.
            </p>
          ) : null}
          {selecting ? (
            <div className="flex items-center gap-2 rounded-card border border-line-subtle bg-card px-3 py-2">
              <input
                ref={(el) => {
                  if (el) el.indeterminate = selectAllState === 'some';
                }}
                id={selectAllId}
                name="select-all-users"
                type="checkbox"
                checked={selectAllState === 'all'}
                aria-checked={selectAllState === 'some' ? 'mixed' : selectAllState === 'all'}
                disabled={selectableSubjects.length === 0 || bulkBusy}
                onChange={() => onToggleSelectAll?.()}
                className="h-4 w-4 cursor-pointer accent-amber"
              />
              <label htmlFor={selectAllId} className="cursor-pointer text-xs font-semibold text-ink">
                Select all
              </label>
            </div>
          ) : null}
          <ul
            className={`space-y-2${selecting ? ' pb-24 sm:pb-16' : ''}`}
            aria-labelledby="feature-access-users-heading"
          >
            {users.map((user) => {
              const isSelected = !selecting && user.subject === selectedSubject;
              const isAdmin = user.role === 'admin';
              const email = user.email?.trim() ? user.email.trim() : undefined;
              const safeSubject = user.subject.replace(/[^A-Za-z0-9_-]/g, '_');
              const panelId = `feature-access-panel-${safeSubject}`;
              const checkboxId = `${baseId}-select-${safeSubject}`;
              return (
                <ListRow
                  key={user.subject}
                  className={isSelected ? 'border-amber/60 bg-elevated' : undefined}
                  media={<UserAvatar username={user.username} thumb={user.thumb} />}
                  tag={
                    selecting && !isAdmin ? (
                      <span className="inline-flex items-center">
                        <label htmlFor={checkboxId} className="sr-only">
                          Select {user.username}
                        </label>
                        <input
                          id={checkboxId}
                          name={`select-user-${user.subject}`}
                          type="checkbox"
                          checked={selectedSubjects.has(user.subject)}
                          disabled={bulkBusy}
                          onChange={() => onToggleSubject?.(user.subject)}
                          className="h-4 w-4 cursor-pointer accent-amber"
                        />
                      </span>
                    ) : undefined
                  }
                  title={
                    selecting ? (
                      isAdmin ? (
                        <span className="block truncate text-sm font-semibold text-ink">
                          {user.username}
                        </span>
                      ) : (
                        <label
                          htmlFor={checkboxId}
                          className="block cursor-pointer truncate text-sm font-semibold text-ink"
                        >
                          {user.username}
                        </label>
                      )
                    ) : (
                      <button
                        type="button"
                        aria-expanded={isSelected}
                        aria-controls={panelId}
                        onClick={(event) => {
                          const row = event.currentTarget.closest('li');
                          keepInView(row ?? event.currentTarget, () => onSelectUser(user.subject));
                        }}
                        className="flex w-full items-center gap-1.5 truncate text-left text-sm font-semibold text-ink focus:outline-none focus-visible:text-amber"
                      >
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-amber transition-transform ${
                            isSelected ? 'rotate-0' : '-rotate-90'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{user.username}</span>
                      </button>
                    )
                  }
                  subtitle={email}
                  status={
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {user.role !== null ? (
                        <StatusChip
                          tone={isAdmin ? 'attention' : 'neutral'}
                          label={isAdmin ? 'Admin' : 'User'}
                        />
                      ) : null}
                      {!user.signedIn ? (
                        <StatusChip tone="neutral" label="Not signed in yet" />
                      ) : null}
                      {isAdmin ? (
                        <StatusChip tone="neutral" label="always has access" />
                      ) : null}
                    </div>
                  }
                >
                  {isSelected ? (
                    <div
                      id={panelId}
                      className="mt-2 space-y-2 border-t border-line-subtle pt-3"
                    >
                      <h4 className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted">
                        {`Denied features for ${user.username}`}
                      </h4>
                      {configuredFeatures.length === 0 ? (
                        <p className="rounded-card border border-line-subtle bg-card p-3 text-xs text-ink-secondary">
                          No configured features to manage.
                        </p>
                      ) : (
                        <ul
                          className="space-y-2"
                          aria-label={`Denied features for ${user.username}`}
                        >
                          {configuredFeatures.map((feature) => (
                            <UserFeatureAccessRow
                              key={feature.id}
                              feature={feature}
                              denied={user.deniedFeatureIds.includes(feature.id)}
                              adminExempt={isAdmin}
                              canSave={canSave}
                              busy={pending.has(feature.id)}
                              onToggle={(nextDenied) =>
                                onToggle(user.subject, feature.id, nextDenied)
                              }
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : null}
                </ListRow>
              );
            })}
          </ul>
          {selecting ? (
            <div
              role="region"
              aria-label="Bulk feature access actions"
              className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-card border border-amber/40 border-t-2 border-t-amber/70 bg-elevated px-3 py-2 shadow-lg"
            >
              <span className="font-mono text-xs font-semibold tabular-nums text-ink">
                {selectedCount} selected
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <label htmlFor={featureSelectId} className="sr-only">
                  Feature
                </label>
                <Select
                  id={featureSelectId}
                  name="bulk-feature"
                  value={activeFeatureId}
                  disabled={configuredFeatures.length === 0 || bulkBusy}
                  onChange={(event) => onSelectFeatureId?.(event.target.value)}
                  className="h-8 w-auto min-w-[120px] max-w-[180px]"
                >
                  {configuredFeatures.map((feature) => (
                    <option key={feature.id} value={feature.id}>
                      {feature.label}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  disabled={bulkActionsDisabled}
                  onClick={() => onBulkSet?.(false)}
                  className="tape-deck-btn h-8 px-2.5 text-micro text-status-success disabled:opacity-50"
                >
                  Allow
                </button>
                <button
                  type="button"
                  disabled={bulkActionsDisabled}
                  onClick={() => onBulkSet?.(true)}
                  className="tape-deck-btn h-8 px-2.5 text-micro text-status-error disabled:opacity-50"
                >
                  Deny
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => onToggleSelecting?.()}
                  className="tape-deck-btn h-8 px-2.5 text-micro text-amber disabled:opacity-50"
                >
                  Done
                </button>
              </div>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}

export interface FeatureAccessSectionProps {
  readonly csrfToken: string | null;
}

export function FeatureAccessSkeleton({
  count = DEFAULT_FEATURE_ACCESS_SKELETON_COUNT,
}: {
  readonly count?: number;
}): JSX.Element {
  const rowCount = clampFeatureAccessSkeletonCount(count);
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading feature access…">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs text-ink-secondary">
          Denying a feature hides it from this user and blocks it on the server. Admins always keep access.
        </p>
        <div className="h-8 w-20 shrink-0 animate-pulse rounded-ctl bg-elevated" />
      </div>
      <section className="space-y-2">
        <h3 className="font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted">
          Users
        </h3>
        <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          Select a user to manage feature access.
        </p>
        <ul className="space-y-2">
          {Array.from({ length: rowCount }, (_, idx) => (
            <ListRow
              key={idx}
              media={
                <div className="h-9 w-9 shrink-0 animate-pulse rounded-card border border-line bg-elevated" />
              }
              title={<div className="my-0.5 h-4 w-28 animate-pulse rounded-ctl bg-elevated" />}
              subtitle={<div className="h-3.5 w-40 animate-pulse rounded-ctl bg-elevated" />}
              status={<div className="h-5 w-14 animate-pulse rounded-ctl bg-elevated" />}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Admin controls to deny configured features per non-admin user. */
export function FeatureAccessSection({ csrfToken }: FeatureAccessSectionProps): JSX.Element {
  const [users, setUsers] = useState<readonly FeatureAccessUser[] | null>(null);
  const [skeletonCount] = useState<number>(() => readFeatureAccessSkeletonCount());
  const [features, setFeatures] = useState<readonly AdminFeatureItem[]>([]);
  const [selectedSubject, setSelectedPlexUserId] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [selecting, setSelecting] = useState<boolean>(false);
  const [selectedSubjects, setSelectedSubjects] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkFeatureId, setBulkFeatureId] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const toast = useToast();
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    setLoadError(null);
    Promise.all([fetchFeatureAccess(), fetchAdminFeatures()])
      .then(([loadedUsers, loadedFeatures]) => {
        if (!mountedRef.current) return;
        writeFeatureAccessSkeletonCount(loadedUsers.length);
        setUsers(loadedUsers);
        setFeatures(loadedFeatures);
        setSelectedPlexUserId((current) => {
          if (current !== null && loadedUsers.some((user) => user.subject === current)) {
            return current;
          }
          return null;
        });
      })
      .catch((err: unknown) => {
        console.error('Unable to load feature access', err);
        if (!mountedRef.current) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load feature access.');
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSelectUser = useCallback((subject: string): void => {
    setSelectedPlexUserId((current) => (current === subject ? null : subject));
  }, []);

  const handleToggleSelecting = useCallback((): void => {
    if (bulkBusy) return;
    setSelecting((prev) => {
      if (prev) {
        setSelectedSubjects(new Set());
        return false;
      }
      setSelectedPlexUserId(null);
      return true;
    });
  }, [bulkBusy]);

  const handleToggleSubject = useCallback((subject: string): void => {
    setSelectedSubjects((prev) => {
      const next = new Set(prev);
      if (next.has(subject)) {
        next.delete(subject);
      } else {
        next.add(subject);
      }
      return next;
    });
  }, []);

  const handleToggleSelectAll = useCallback((): void => {
    if (!users) return;
    const nonAdminSubjects = users
      .filter((user) => user.role !== 'admin')
      .map((user) => user.subject);
    setSelectedSubjects((prev) => toggleGroupSelection(nonAdminSubjects, prev));
  }, [users]);

  const handleBulkSet = useCallback(
    (denied: boolean): void => {
      if (!csrfToken || !users || selectedSubjects.size === 0 || bulkBusy) return;
      const configuredFeatures = features.filter((item) => item.configured);
      const activeFeature =
        configuredFeatures.find((item) => item.id === bulkFeatureId) ?? configuredFeatures[0];
      if (!activeFeature) return;

      const subjects = [...selectedSubjects];
      setBulkBusy(true);
      bulkSetFeatureAccess({ subjects, featureId: activeFeature.id, denied }, csrfToken)
        .then((response) => {
          if (!mountedRef.current) return;
          setUsers(response.users);
          const appliedCount = Math.max(0, subjects.length - response.skipped.length);
          toast.success(
            bulkToastMessage(activeFeature.label, denied, appliedCount, response.skipped),
          );
          setBulkBusy(false);
        })
        .catch((err: unknown) => {
          console.error('Unable to bulk update feature access', {
            featureId: activeFeature.id,
            denied,
            err,
          });
          if (!mountedRef.current) return;
          setBulkBusy(false);
          const reason = err instanceof Error && err.message ? err.message : 'Could not update feature access.';
          toast.error(reason);
        });
    },
    [bulkBusy, bulkFeatureId, csrfToken, features, selectedSubjects, toast, users],
  );

  const handleToggle = useCallback(
    (subject: string, featureId: string, denied: boolean): void => {
      if (!csrfToken || !users) return;
      const targetUser = users.find((user) => user.subject === subject);
      if (!targetUser || targetUser.role === 'admin') return;

      const nextDeniedFeatureIds = denied
        ? targetUser.deniedFeatureIds.includes(featureId)
          ? targetUser.deniedFeatureIds
          : [...targetUser.deniedFeatureIds, featureId]
        : targetUser.deniedFeatureIds.filter((id) => id !== featureId);

      setPending((prev) => {
        const next = new Set(prev);
        next.add(featureId);
        return next;
      });

      setFeatureAccess(subject, nextDeniedFeatureIds, csrfToken)
        .then((updatedUsers) => {
          if (!mountedRef.current) return;
          setUsers(updatedUsers);
          setPending((prev) => {
            const next = new Set(prev);
            next.delete(featureId);
            return next;
          });
        })
        .catch((err: unknown) => {
          console.error('Unable to update feature access', { subject, featureId, err });
          if (!mountedRef.current) return;
          setPending((prev) => {
            const next = new Set(prev);
            next.delete(featureId);
            return next;
          });
          const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
          toast.error(`Could not update feature access.${reason}`);
        });
    },
    [csrfToken, toast, users],
  );

  if (users === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
      >
        <span className="min-w-0 break-words">{loadError}</span>
        <button
          type="button"
          onClick={load}
          className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-ink-secondary"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    ) : (
      <FeatureAccessSkeleton count={skeletonCount} />
    );
  }

  return (
    <FeatureAccessList
      users={users}
      features={features}
      selectedSubject={selectedSubject}
      onSelectUser={handleSelectUser}
      onToggle={handleToggle}
      pending={pending}
      canSave={csrfToken !== null}
      selecting={selecting}
      selectedSubjects={selectedSubjects}
      onToggleSelecting={handleToggleSelecting}
      onToggleSubject={handleToggleSubject}
      onToggleSelectAll={handleToggleSelectAll}
      selectedFeatureId={bulkFeatureId}
      onSelectFeatureId={setBulkFeatureId}
      onBulkSet={handleBulkSet}
      bulkBusy={bulkBusy}
    />
  );
}
