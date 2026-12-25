import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { TotpAdminUser } from '@homelobby/shared';
import { fetchTotpAdminUsers, resetUserTotp } from '../services';
import { ConfirmDialog, ListRow, StatusChip, useToast } from '../components/ui';

export interface AuthenticatorResetListProps {
  readonly users: readonly TotpAdminUser[];
  readonly busyUserId: number | null;
  readonly canSave: boolean;
  readonly onReset: (user: TotpAdminUser) => void;
}

/** Pure presentation of the people with an authenticator app and their reset buttons. */
export function AuthenticatorResetList({ users, busyUserId, canSave, onReset }: AuthenticatorResetListProps): JSX.Element {
  return (
    <section
      aria-labelledby="authenticator-reset-title"
      className="space-y-3 rounded-card border border-line-subtle bg-card p-3"
    >
      <h3 id="authenticator-reset-title" className="text-sm font-semibold text-ink">
        Authenticator resets
      </h3>
      <p className="text-xs text-ink-secondary">
        Turns off a person&apos;s authenticator app and recovery codes so they can sign in again and set it up fresh.
      </p>
      {users.length === 0 ? (
        <p className="text-xs text-ink-secondary">Nobody has an authenticator app yet.</p>
      ) : (
        <ul className="space-y-2" aria-labelledby="authenticator-reset-title">
          {users.map((user) => (
            <ListRow
              key={user.userId}
              title={user.username}
              status={
                <div className="flex items-center gap-2">
                  {user.role === 'admin' ? <StatusChip tone="attention" label="Admin" /> : null}
                  <button
                    type="button"
                    disabled={!canSave || busyUserId !== null}
                    onClick={() => onReset(user)}
                    aria-label={`Reset authenticator for ${user.username}`}
                    className="tape-deck-btn inline-flex h-11 items-center px-3 text-micro text-status-error disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busyUserId === user.userId ? 'Resetting…' : 'Reset'}
                  </button>
                </div>
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export interface AuthenticatorResetSectionProps {
  readonly csrfToken: string | null;
}

function AuthenticatorResetSkeleton(): JSX.Element {
  return (
    <section
      aria-busy="true"
      aria-label="Loading authenticator resets"
      className="space-y-3 rounded-card border border-line-subtle bg-card p-3"
    >
      <div className="h-4 w-36 animate-pulse rounded-ctl bg-elevated" />
      <div className="h-3.5 w-3/4 animate-pulse rounded-ctl bg-elevated" />
      <div className="h-[60px] rounded-card border border-line-subtle bg-elevated/40" />
    </section>
  );
}

export function AuthenticatorResetSection({ csrfToken }: AuthenticatorResetSectionProps): JSX.Element {
  const [users, setUsers] = useState<readonly TotpAdminUser[] | null>(null);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [confirmUser, setConfirmUser] = useState<TotpAdminUser | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const toast = useToast();
  const mountedRef = useRef<boolean>(true);

  const load = useCallback((): void => {
    setLoadError(null);
    fetchTotpAdminUsers()
      .then((res) => {
        if (mountedRef.current) setUsers(res.users);
      })
      .catch((err: unknown) => {
        console.error('Unable to load authenticator users', err);
        if (mountedRef.current) setLoadError(err instanceof Error ? err.message : 'Unable to load.');
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  const confirmReset = useCallback((): void => {
    if (!csrfToken || !confirmUser) return;
    const target = confirmUser;
    setBusyUserId(target.userId);
    resetUserTotp(target.userId, csrfToken)
      .then(() => {
        if (!mountedRef.current) return;
        setUsers((prev) => (prev ? prev.filter((u) => u.userId !== target.userId) : prev));
        setConfirmUser(null);
        toast.success(`Reset authenticator for ${target.username}`);
      })
      .catch((err: unknown) => {
        console.warn('Unable to reset authenticator', err instanceof Error ? { message: err.message } : { err });
        if (!mountedRef.current) return;
        setConfirmUser(null);
        toast.error(err instanceof Error ? err.message : 'Could not reset.');
      })
      .finally(() => {
        if (mountedRef.current) setBusyUserId(null);
      });
  }, [confirmUser, csrfToken, toast]);

  if (!users) {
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
      <AuthenticatorResetSkeleton />
    );
  }
  return (
    <>
      <AuthenticatorResetList
        users={users}
        busyUserId={busyUserId}
        canSave={csrfToken !== null}
        onReset={setConfirmUser}
      />
      <ConfirmDialog
        open={confirmUser !== null}
        title="Reset authenticator"
        message={
          confirmUser
            ? `Reset the authenticator app for ${confirmUser.username}?`
            : ''
        }
        confirmLabel="Reset"
        tone="danger"
        busy={busyUserId !== null}
        onConfirm={confirmReset}
        onCancel={() => setConfirmUser(null)}
      />
    </>
  );
}
