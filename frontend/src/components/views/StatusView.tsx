import { AlertTriangle, RefreshCw } from 'lucide-react';
import type {
  ServiceCategory,
  ServiceHealthState,
  ServiceStatusEntry,
  StatusOverviewResponse,
} from '@homelobby/shared';

export interface StatusViewProps {
  readonly overview: StatusOverviewResponse | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly onRefresh: () => Promise<void>;
}

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  media: 'Media',
  music: 'Music',
  requests: 'Requests',
  books: 'Books',
  audiobooks: 'Audiobooks',
  utilities: 'Utilities',
  other: 'Other',
};

const OVERALL_STATE_META: Record<
  ServiceHealthState,
  { readonly label: string; readonly ledClass: string }
> = {
  online: {
    label: 'All Systems Operational',
    ledClass: 'bg-status-success shadow-led-success',
  },
  degraded: {
    label: 'Degraded Performance',
    ledClass: 'bg-amber shadow-led-amber',
  },
  offline: {
    label: 'Service Outage',
    ledClass: 'bg-status-error shadow-led-error',
  },
  unknown: {
    label: 'Pending Checks',
    ledClass: 'bg-[var(--text-muted)]',
  },
};

const SERVICE_STATE_META: Record<
  ServiceHealthState,
  { readonly label: string; readonly ledClass: string; readonly chipClass: string }
> = {
  online: {
    label: 'Online',
    ledClass: 'bg-status-success shadow-led-success',
    chipClass: 'border-status-success/40 bg-status-success/10 text-status-success',
  },
  degraded: {
    label: 'Degraded',
    ledClass: 'bg-amber shadow-led-amber',
    chipClass: 'border-amber/40 bg-amber/10 text-amber',
  },
  offline: {
    label: 'Offline',
    ledClass: 'bg-status-error shadow-led-error',
    chipClass: 'border-status-error/40 bg-status-error/10 text-status-error',
  },
  unknown: {
    label: 'Unmonitored',
    ledClass: 'bg-[var(--text-muted)]',
    chipClass: 'border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)]',
  },
};

function formatTime(value: string | null): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDateTime(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toLocaleString();
}

function StatusServiceCard({ entry }: { readonly entry: ServiceStatusEntry }): JSX.Element {
  const stateMeta = SERVICE_STATE_META[entry.state];
  const latencyText = entry.latencyMs !== null ? `${entry.latencyMs} ms` : '—';
  const checkedText = formatTime(entry.checkedAt);

  return (
    <article className="flex flex-col justify-between gap-2.5 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-3.5 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-card-hover)]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${stateMeta.ledClass}`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {entry.name}
            </h2>
            <span className="mt-0.5 inline-block rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]">
              {CATEGORY_LABELS[entry.category]}
            </span>
          </div>
        </div>

        <span
          className={`shrink-0 rounded-[3px] border px-2 py-0.5 text-micro font-semibold uppercase tracking-wider ${stateMeta.chipClass}`}
        >
          {stateMeta.label}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--border-subtle)] pt-2 text-xs text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            Latency: <strong className="font-medium text-[var(--text-primary)]">{latencyText}</strong>
          </span>
          {entry.statusCode !== null && (
            <span>
              HTTP <strong className="font-medium text-[var(--text-primary)]">{entry.statusCode}</strong>
            </span>
          )}
          {entry.uptime24h !== null && (
            <span>
              24h:{' '}
              <strong className="font-medium text-[var(--text-primary)]">
                {entry.uptime24h.toFixed(2)}%
              </strong>
            </span>
          )}
        </div>

        <span className="text-micro uppercase tracking-wider text-[var(--text-muted)]">
          Checked {checkedText}
        </span>
      </div>
    </article>
  );
}

export function StatusView({
  overview,
  loading,
  refreshing,
  error,
  onRefresh,
}: StatusViewProps): JSX.Element {
  const overallState: ServiceHealthState = overview ? overview.summary.overall : 'unknown';
  const overallMeta = OVERALL_STATE_META[overallState];
  const updatedText = overview ? formatTime(overview.updatedAt) : '—';
  const incidentDate = overview?.incident ? formatDateTime(overview.incident.createdDate) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${overallMeta.ledClass}`}
              aria-hidden="true"
            />
            <span className="text-sm font-semibold uppercase tracking-wide text-[var(--text-primary)]">
              {overallMeta.label}
            </span>
          </div>

          {overview && (
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-[var(--text-secondary)]">
              <span className="text-status-success">{overview.summary.onlineCount} Online</span>
              <span className="text-amber">{overview.summary.degradedCount} Degraded</span>
              <span className="text-status-error">{overview.summary.offlineCount} Offline</span>
              <span className="text-[var(--text-muted)]">
                {overview.summary.unknownCount} Unmonitored
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {overview?.source === 'probes+uptime_kuma' && (
            <span className="rounded-[3px] border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider text-amber">
              Uptime Kuma
            </span>
          )}

          <span className="text-micro uppercase tracking-wider text-[var(--text-muted)]">
            Updated {updatedText}
          </span>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => {
              void onRefresh();
            }}
            className="tape-deck-btn h-9 shrink-0 px-3 text-xs"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-amber ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pt-4 space-y-3">
        {error && (
          <div
            role="alert"
            className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </div>
        )}

        {overview?.incident && (
          <section
            aria-label="Active incident"
            className="rounded-[4px] border border-amber/40 bg-amber/10 p-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{overview.incident.title}</span>
              </div>
              {incidentDate && (
                <span className="shrink-0 text-micro text-[var(--text-secondary)]">
                  {incidentDate}
                </span>
              )}
            </div>
            {overview.incident.content && (
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
                {overview.incident.content}
              </p>
            )}
          </section>
        )}

        {loading && !overview ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            Loading service status...
          </div>
        ) : !overview ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Status data unavailable
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Try refreshing to run health checks.
            </p>
          </div>
        ) : overview.services.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              No services to monitor yet
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Add enabled services on the launchpad to track live health status.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {overview.services.map((entry) => (
              <StatusServiceCard key={entry.serviceId} entry={entry} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
