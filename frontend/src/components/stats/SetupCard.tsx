import type { SetupItem, SetupState, UserSetupResponse } from '@homelobby/shared';
import { ListRow, StatusChip, type StatusTone } from '../ui';
import { formatPlayedAt, resolveServiceName } from './format';

export interface SetupCardProps {
  readonly data: UserSetupResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly serviceNames?: ReadonlyMap<string, string>;
  readonly appName?: string;
}

const STATE_GROUPS: ReadonlyArray<{
  readonly state: SetupState;
  readonly heading: string;
  readonly chipLabel: string;
  readonly tone: StatusTone;
}> = [
  { state: 'todo', heading: 'To do', chipLabel: 'To do', tone: 'attention' },
  { state: 'done', heading: 'Done', chipLabel: 'Done', tone: 'success' },
  { state: 'dismissed', heading: 'Dismissed', chipLabel: 'Dismissed', tone: 'neutral' },
];

function buildSubtitle(
  item: SetupItem,
  serviceNames?: ReadonlyMap<string, string>,
  appName = 'Home Lobby',
): string {
  const serviceName = resolveServiceName(item.serviceSlug, serviceNames, appName);
  if (item.detail !== null && item.detail.trim().length > 0) {
    return `${serviceName} · ${item.detail}`;
  }
  return serviceName;
}

/** Displays a person's onboarding and service setup items grouped by state. */
export function SetupCard({
  data,
  loading,
  error,
  serviceNames,
  appName = 'Home Lobby',
}: SetupCardProps): JSX.Element {
  const items = data?.items ?? [];
  const hasPartialFailures = data?.sources.some((source) => !source.ok) ?? false;

  return (
    <section
      aria-label="Setup"
      className="rounded-card border border-line bg-card p-4 space-y-3"
    >
      <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        Setup
      </h2>

      {hasPartialFailures && (
        <p className="text-xs text-ink-muted">
          Some services did not respond; showing what loaded.
        </p>
      )}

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
      ) : !loading && !error && items.length === 0 ? (
        <p className="text-xs text-ink-muted">Nothing to set up yet.</p>
      ) : items.length === 0 ? null : (
        <div className="space-y-4">
          {STATE_GROUPS.map((group) => {
            const groupItems = items.filter((item) => item.state === group.state);
            if (groupItems.length === 0) {
              return null;
            }
            return (
              <div key={group.state} className="space-y-2">
                <h3 className="text-micro font-semibold uppercase tracking-wider text-ink-muted">
                  {group.heading}
                </h3>
                <ul className="space-y-2">
                  {groupItems.map((item) => (
                    <ListRow
                      key={item.id}
                      title={item.label}
                      subtitle={buildSubtitle(item, serviceNames, appName)}
                      meta={item.at !== null ? formatPlayedAt(item.at) : undefined}
                      status={<StatusChip tone={group.tone} label={group.chipLabel} />}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
