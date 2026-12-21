import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import type { AdminFeatureItem, FeatureAccessUser } from '@homelobby/shared';
import { fetchAdminFeatures, fetchFeatureAccess, setFeatureAccess } from '../services/featuresApi';
import { ListRow, StatusChip } from '../components/ui';
import { FeatureSwitch } from './FeaturesSection';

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
        className="h-9 w-9 shrink-0 rounded-[4px] border border-line bg-elevated object-cover"
      />
    );
  }

  const initial = username.trim().charAt(0).toUpperCase() || '?';
  return (
    <div
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-line bg-elevated font-mono text-xs font-semibold text-ink-secondary"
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
  readonly selectedPlexUserId: string | null;
  readonly onSelectUser: (plexUserId: string) => void;
  readonly onToggle: (plexUserId: string, featureId: string, denied: boolean) => void;
  readonly pending: ReadonlySet<string>;
  readonly canSave?: boolean;
  readonly error?: string | null;
}

/** Pure presentation of per-user feature deny switches; no fetching. */
export function FeatureAccessList({
  users,
  features,
  selectedPlexUserId,
  onSelectUser,
  onToggle,
  pending,
  canSave = true,
  error = null,
}: FeatureAccessListProps): JSX.Element {
  const selectedUser = users.find((user) => user.plexUserId === selectedPlexUserId) ?? null;
  const configuredFeatures = features.filter((item) => item.configured);

  return (
    <div className="space-y-5">
      <p className="text-xs text-ink-secondary">
        Denying a feature hides it from this user and blocks it on the server. Admins always keep access.
      </p>
      {error ? (
        <div
          role="alert"
          className="break-words rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
        >
          {error}
        </div>
      ) : null}
      {users.length === 0 ? (
        <p className="rounded-[4px] border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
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
          {!selectedUser ? (
            <p className="rounded-[4px] border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
              Select a user to manage feature access.
            </p>
          ) : null}
          <ul className="space-y-2" aria-labelledby="feature-access-users-heading">
            {users.map((user) => {
              const isSelected = user.plexUserId === selectedPlexUserId;
              const isAdmin = user.role === 'admin';
              const email = user.email?.trim() ? user.email.trim() : undefined;
              const panelId = `feature-access-panel-${user.plexUserId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
              return (
                <ListRow
                  key={user.plexUserId}
                  className={isSelected ? 'border-amber/60 bg-elevated' : undefined}
                  media={<UserAvatar username={user.username} thumb={user.thumb} />}
                  title={
                    <button
                      type="button"
                      aria-expanded={isSelected}
                      aria-controls={panelId}
                      onClick={() => onSelectUser(user.plexUserId)}
                      className="flex w-full items-center gap-1.5 truncate text-left text-sm font-semibold text-white focus:outline-none focus-visible:text-amber"
                    >
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-amber transition-transform ${
                          isSelected ? 'rotate-0' : '-rotate-90'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{user.username}</span>
                    </button>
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
                        <p className="rounded-[4px] border border-line-subtle bg-card p-3 text-xs text-ink-secondary">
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
                                onToggle(user.plexUserId, feature.id, nextDenied)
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
        </section>
      )}
    </div>
  );
}

export interface FeatureAccessSectionProps {
  readonly csrfToken: string | null;
}

/** Admin controls to deny configured features per non-admin user. */
export function FeatureAccessSection({ csrfToken }: FeatureAccessSectionProps): JSX.Element {
  const [users, setUsers] = useState<readonly FeatureAccessUser[] | null>(null);
  const [features, setFeatures] = useState<readonly AdminFeatureItem[]>([]);
  const [selectedPlexUserId, setSelectedPlexUserId] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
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
        setUsers(loadedUsers);
        setFeatures(loadedFeatures);
        setSelectedPlexUserId((current) => {
          if (current !== null && loadedUsers.some((user) => user.plexUserId === current)) {
            return current;
          }
          const firstNonAdmin = loadedUsers.find((user) => user.role !== 'admin');
          return firstNonAdmin?.plexUserId ?? loadedUsers[0]?.plexUserId ?? null;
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

  const handleToggle = useCallback(
    (plexUserId: string, featureId: string, denied: boolean): void => {
      if (!csrfToken || !users) return;
      const targetUser = users.find((user) => user.plexUserId === plexUserId);
      if (!targetUser || targetUser.role === 'admin') return;

      const nextDeniedFeatureIds = denied
        ? targetUser.deniedFeatureIds.includes(featureId)
          ? targetUser.deniedFeatureIds
          : [...targetUser.deniedFeatureIds, featureId]
        : targetUser.deniedFeatureIds.filter((id) => id !== featureId);

      setSaveError(null);
      setPending((prev) => {
        const next = new Set(prev);
        next.add(featureId);
        return next;
      });

      setFeatureAccess(plexUserId, nextDeniedFeatureIds, csrfToken)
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
          console.error('Unable to update feature access', { plexUserId, featureId, err });
          if (!mountedRef.current) return;
          setPending((prev) => {
            const next = new Set(prev);
            next.delete(featureId);
            return next;
          });
          const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
          setSaveError(`Could not update feature access.${reason}`);
        });
    },
    [csrfToken, users],
  );

  if (users === null) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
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
      <div className="flex items-center gap-2 py-6 text-xs text-ink-secondary">
        <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
        Loading feature access...
      </div>
    );
  }

  return (
    <FeatureAccessList
      users={users}
      features={features}
      selectedPlexUserId={selectedPlexUserId}
      onSelectUser={setSelectedPlexUserId}
      onToggle={handleToggle}
      pending={pending}
      canSave={csrfToken !== null}
      error={saveError}
    />
  );
}
