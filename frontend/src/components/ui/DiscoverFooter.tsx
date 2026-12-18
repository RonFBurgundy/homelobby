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
}

/** Low-key page footer: the status-light legend and a wrapping strip of personal stats. */
export function DiscoverFooter({ stats }: DiscoverFooterProps): JSX.Element {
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
                className="min-w-0 max-w-full rounded-[3px] border border-line bg-surface px-2.5 py-1.5"
              >
                <p className="truncate font-mono text-micro uppercase tracking-wider text-ink-muted">
                  {stat.label}
                </p>
                <p className="break-words text-xs font-semibold text-white">{stat.value}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </footer>
  );
}
