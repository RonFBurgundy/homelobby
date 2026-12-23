import { useCallback, useEffect, useRef, useState } from 'react';
import type { TotpAdminUser } from '@homelobby/shared';
import { fetchTotpAdminUsers, resetUserTotp } from '../services';
import { ListRow, StatusChip } from '../components/ui';

export interface AuthenticatorResetListProps {
  readonly users: readonly TotpAdminUser[];
  readonly busyUserId: number | null;
  readonly canSave: boolean;
  readonly error: string | null;
  readonly onReset: (user: TotpAdminUser) => void;
}

/** Pure presentation of the people with an authenticator app and their reset buttons. */
export function AuthenticatorResetList({ users, busyUserId, canSave, error, onReset }: AuthenticatorResetListProps): JSX.Element {
  return (
    <section
      aria-labelledby="authenticator-reset-title"
      className="space-y-3 rounded-[4px] border border-line-subtle bg-card p-3"
    >
      <h3 id="authenticator-reset-title" className="text-sm font-semibold text-ink">
        Authenticator resets
      </h3>
      <p className="text-xs text-ink-secondary">
        Turns off a person&apos;s authenticator app and recovery codes so they can sign in again and set it up fresh.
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
                    {busyUserId === user.userId ? 'Resetting...' : 'Reset'}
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

export function AuthenticatorResetSection({ csrfToken }: AuthenticatorResetSectionProps): JSX.Element | null {
  const [users, setUsers] = useState<readonly TotpAdminUser[] | null>(null);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef<boolean>(true);

  const load = useCallback((): void => {
    fetchTotpAdminUsers()
      .then((res) => {
        if (mountedRef.current) setUsers(res.users);
      })
      .catch((err: unknown) => {
        console.error('Unable to load authenticator users', err);
        if (mountedRef.current) setError(err instanceof Error ? err.message : 'Unable to load.');
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  const reset = useCallback(
    (user: TotpAdminUser): void => {
      if (!csrfToken) return;
      if (!window.confirm(`Reset the authenticator app for ${user.username}?`)) return;
      setBusyUserId(user.userId);
      setError(null);
      resetUserTotp(user.userId, csrfToken)
        .then(load)
        .catch((err: unknown) => {
          console.warn('Unable to reset authenticator', err instanceof Error ? { message: err.message } : { err });
          if (mountedRef.current) setError(err instanceof Error ? err.message : 'Could not reset.');
        })
        .finally(() => {
          if (mountedRef.current) setBusyUserId(null);
        });
    },
    [csrfToken, load],
  );

  if (!users) {
    return error ? (
      <div role="alert" className="rounded-[4px] border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error">
        {error}
      </div>
    ) : null;
  }
  return (
    <AuthenticatorResetList users={users} busyUserId={busyUserId} canSave={csrfToken !== null} error={error} onReset={reset} />
  );
}
