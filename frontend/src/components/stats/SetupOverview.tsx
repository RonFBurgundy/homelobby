import type { SetupOverviewResponse, SetupOverviewRow } from '@homelobby/shared';
import { StatusChip } from '../ui';
import { resolveServiceName } from './format';

export interface SetupOverviewProps {
  readonly data: SetupOverviewResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onViewingChange: (next: 'server' | number) => void;
  readonly serviceNames?: ReadonlyMap<string, string>;
  readonly appName?: string;
}

function sortOverviewRows(users: readonly SetupOverviewRow[]): SetupOverviewRow[] {
  return [...users].sort((a, b) => {
    if (b.todo !== a.todo) {
      return b.todo - a.todo;
    }
    return a.user.username.localeCompare(b.user.username);
  });
}

/** Displays per-person setup progress and linked services in the admin server view. */
export function SetupOverview({
  data,
  loading,
  error,
  onViewingChange,
  serviceNames,
  appName = 'Home Lobby',
}: SetupOverviewProps): JSX.Element {
  const rows = data ? sortOverviewRows(data.users) : [];

  return (
    <section
      aria-label="Setup by person"
      className="rounded-card border border-line bg-card p-4 space-y-3"
    >
      <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        Setup by person
      </h2>

      {error && (
        <p
          role="alert"
          className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </p>
      )}

      {loading && data === null ? (
        <p className="text-xs text-ink-secondary">Loading setup…</p>
      ) : !loading && !error && rows.length === 0 ? (
        <p className="text-xs text-ink-muted">No people yet.</p>
      ) : rows.length === 0 ? null : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.user.id}
              className="flex flex-col gap-2 rounded-card border border-line-subtle bg-card p-3 hover:border-line sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <button
                  type="button"
                  onClick={() => onViewingChange(row.user.id)}
                  className="self-start rounded-ctl px-1.5 py-0.5 text-left text-sm font-semibold text-ink transition-colors hover:bg-surface hover:text-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                >
                  {row.user.username}
                </button>

                <div className="flex flex-wrap items-center gap-3 text-xs text-ink-secondary">
                  <span>
                    <strong className="font-medium text-status-success">{row.done}</strong> done
                  </span>
                  <span>
                    <strong className="font-medium text-amber">{row.todo}</strong> to do
                  </span>
                  <span>
                    <strong className="font-medium text-ink-muted">{row.dismissed}</strong> dismissed
                  </span>
                </div>
              </div>

              {row.linkedServices.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {row.linkedServices.map((slug) => (
                    <StatusChip
                      key={slug}
                      tone="neutral"
                      label={resolveServiceName(slug, serviceNames, appName)}
                    />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
