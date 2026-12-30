import type { ActivitySummary as ActivitySummaryData } from '@homelobby/shared';
import { activityKindLabel, resolveServiceName } from './format';

export interface ActivitySummaryProps {
  readonly summary: ActivitySummaryData;
  readonly onViewingChange: (next: 'server' | number) => void;
  readonly onServiceSelect: (serviceSlug: string) => void;
  readonly selectedService?: string;
  readonly serviceNames?: ReadonlyMap<string, string>;
  readonly appName?: string;
}

const CARD_CLASS =
  'flex flex-col gap-2 rounded-card border border-line bg-card p-3.5 transition-colors hover:border-line-hover hover:bg-card-hover';
const HEADING_CLASS = 'text-micro font-semibold uppercase tracking-wider text-ink-secondary';

export function ActivitySummary({
  summary,
  onViewingChange,
  onServiceSelect,
  selectedService,
  serviceNames,
  appName = 'Home Lobby',
}: ActivitySummaryProps): JSX.Element {
  const topUsers = summary.byUser.slice(0, 5);
  const eventLabel = summary.total === 1 ? 'event' : 'events';

  return (
    <section aria-label="Activity summary">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article className={`${CARD_CLASS} justify-between`}>
          <span className={HEADING_CLASS}>Total</span>
          <div className="text-xl font-semibold tracking-tight text-amber">
            {summary.total}
          </div>
          <div className="text-xs text-ink-muted">{eventLabel}</div>
        </article>

        <article className={CARD_CLASS}>
          <h2 className={HEADING_CLASS}>By type</h2>
          {summary.byKind.length === 0 ? (
            <p className="text-xs text-ink-muted">No activity yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {summary.byKind.map((entry) => (
                <li
                  key={entry.kind}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="truncate text-ink-secondary">
                    {activityKindLabel(entry.kind)}
                  </span>
                  <strong className="shrink-0 font-medium text-ink">
                    {entry.count}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className={CARD_CLASS}>
          <h2 className={HEADING_CLASS}>Most active</h2>
          {topUsers.length === 0 ? (
            <p className="text-xs text-ink-muted">No users yet.</p>
          ) : (
            <ul className="space-y-1">
              {topUsers.map((entry) => (
                <li key={entry.user.id}>
                  <button
                    type="button"
                    onClick={() => onViewingChange(entry.user.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-ctl px-1.5 py-1 text-left text-xs text-ink-secondary transition-colors hover:bg-surface hover:text-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
                  >
                    <span className="truncate">{entry.user.username}</span>
                    <strong className="shrink-0 font-medium text-ink">
                      {entry.count}
                    </strong>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className={CARD_CLASS}>
          <h2 className={HEADING_CLASS}>By service</h2>
          {summary.byService.length === 0 ? (
            <p className="text-xs text-ink-muted">No services yet.</p>
          ) : (
            <ul className="space-y-1">
              {summary.byService.map((entry) => {
                const isSelected = selectedService === entry.serviceSlug;
                return (
                  <li key={entry.serviceSlug}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => onServiceSelect(entry.serviceSlug)}
                      className={`flex w-full items-center justify-between gap-2 rounded-ctl px-1.5 py-1 text-left text-xs transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber ${
                        isSelected
                          ? 'bg-amber/10 text-amber'
                          : 'text-ink-secondary hover:text-amber'
                      }`}
                    >
                      <span className="truncate">
                        {resolveServiceName(entry.serviceSlug, serviceNames, appName)}
                      </span>
                      <strong className="shrink-0 font-medium text-ink">
                        {entry.count}
                      </strong>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </article>
      </div>
    </section>
  );
}
