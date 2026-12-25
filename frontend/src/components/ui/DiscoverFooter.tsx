import type { UserStat } from '@homelobby/shared';
import { StatusLed, type LedState } from './StatusLed';

export const LED_LEGEND: ReadonlyArray<{ readonly state: LedState; readonly text: string }> = [
  { state: 'available', text: 'Available' },
  { state: 'partial', text: 'Partially available' },
  { state: 'processing', text: 'Processing / downloading' },
  { state: 'pending', text: 'Requested, waiting for approval' },
  { state: 'failed', text: 'Declined or failed' },
  { state: 'off', text: 'Paused / not monitored' },
];

export interface DiscoverFooterProps {
  /** Personal stats from `/api/stats/footer`; the strip is omitted when empty. */
  readonly stats: readonly UserStat[];
  /** True while personal stats are still loading; reserves a 1-row skeleton slot. */
  readonly loading?: boolean;
}

/** Low-key page footer: the status-light legend and a wrapping strip of personal stats. */
export function DiscoverFooter({ stats, loading = false }: DiscoverFooterProps): JSX.Element {
  return (
    <footer
      aria-label="Discover footer"
      className="mt-8 space-y-3 border-t border-line pb-4 pt-3"
    >
      <section aria-label="Status lights">
        <h2 className="mb-1.5 font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted">
          Status lights
        </h2>
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
          {LED_LEGEND.map((entry) => (
            <li key={entry.state} className="flex items-center gap-1.5 text-micro text-ink-secondary">
              <StatusLed state={entry.state} label={entry.text} />
              <span>{entry.text}</span>
            </li>
          ))}
        </ul>
      </section>
      {stats.length > 0 ? (
        <section aria-label="Your stats">
          <h2 className="mb-1.5 font-mono text-micro font-semibold uppercase tracking-wider text-ink-muted">
            Your stats
          </h2>
          <ul className="flex flex-wrap gap-2">
            {stats.map((stat) => (
              <li
                key={stat.id}
                title={stat.hint}
                className="min-w-0 max-w-full rounded-ctl border border-line bg-surface px-2.5 py-1.5"
              >
                <p className="truncate font-mono text-micro uppercase tracking-wider text-ink-muted">
                  {stat.label}
                </p>
                <p className="break-words text-xs font-semibold text-ink">{stat.value}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : loading ? (
        <section aria-label="Loading stats" aria-busy="true" className="min-h-[4.5rem]">
          <div className="mb-1.5 h-3.5 w-20 animate-pulse rounded-ctl bg-elevated" />
          <div className="flex flex-wrap gap-2">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-[46px] w-28 animate-pulse rounded-ctl border border-line bg-surface px-2.5 py-1.5"
              />
            ))}
          </div>
        </section>
      ) : null}
    </footer>
  );
}
