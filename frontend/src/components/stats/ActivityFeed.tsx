import { useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import {
  RequestStatusSchema,
  type ActivityFeedResponse,
  type ActivityItem,
  type ActivityKind,
} from '@homelobby/shared';
import type { ActivityFilters } from '../../hooks';
import { Field, ListRow, Select, StatusChip, TabStrip, toneForRequestStatus, type StatusTone, type TabStripItem } from '../ui';
import { activityKindLabel, formatPlayedAt, resolveServiceName } from './format';

export interface ActivityFeedProps {
  readonly data: ActivityFeedResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly filters: ActivityFilters;
  readonly onFiltersChange: (next: ActivityFilters) => void;
  /** Services offered in the select; independent of the current filters. */
  readonly serviceOptions: ReadonlyArray<{ readonly serviceSlug: string; readonly count: number }>;
  readonly showUser?: boolean;
  readonly serviceNames?: ReadonlyMap<string, string>;
  readonly appName?: string;
}

const KIND_TABS: ReadonlyArray<{ readonly id: 'all' | ActivityKind; readonly label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'watched', label: 'Watched' },
  { id: 'requested', label: 'Requested' },
  { id: 'downloaded', label: 'Downloaded' },
  { id: 'watchlisted', label: 'Watchlist' },
  { id: 'saved', label: 'Saved' },
];

const TAB_ITEMS: readonly TabStripItem[] = KIND_TABS.map((tab) => ({
  id: tab.id,
  label: tab.label,
}));

function tagToneForItem(item: ActivityItem): StatusTone {
  if (item.kind === 'requested' && item.detail !== null) {
    const normalized = item.detail.trim().toLowerCase().replace(/\s+/g, '_');
    const parsed = RequestStatusSchema.safeParse(normalized);
    if (parsed.success) {
      return toneForRequestStatus(parsed.data);
    }
  }
  return 'neutral';
}

function buildItemSubtitle(
  item: ActivityItem,
  showUser: boolean,
  serviceNames?: ReadonlyMap<string, string>,
  appName = 'Home Lobby',
): string {
  const parts: string[] = [];
  if (showUser) {
    parts.push(item.user.username);
  }
  if (item.subtitle) {
    parts.push(item.subtitle);
  }
  parts.push(resolveServiceName(item.serviceSlug, serviceNames, appName));
  return parts.join(' · ');
}

export function ActivityFeed({
  data,
  loading,
  error,
  filters,
  onFiltersChange,
  serviceOptions,
  showUser = false,
  serviceNames,
  appName = 'Home Lobby',
}: ActivityFeedProps): JSX.Element {
  const activeKindTab =
    filters.kinds !== undefined && filters.kinds.length === 1 ? (filters.kinds[0] ?? 'all') : 'all';
  const selectedService = filters.services?.[0] ?? '';

  const serviceSlugs = useMemo(() => {
    const seen = new Set<string>();
    for (const entry of serviceOptions) {
      seen.add(entry.serviceSlug);
    }
    if (selectedService.length > 0) {
      seen.add(selectedService);
    }
    return [...seen];
  }, [serviceOptions, selectedService]);

  const items = data?.items ?? [];
  const updating = loading && data !== null;
  const hasPartialFailures = data?.sources.some((source) => !source.ok) ?? false;

  const handleKindSelect = (id: string): void => {
    if (id === 'all') {
      onFiltersChange({ ...filters, kinds: undefined });
      return;
    }
    const matched = KIND_TABS.find((tab) => tab.id === id);
    if (!matched || matched.id === 'all') {
      onFiltersChange({ ...filters, kinds: undefined });
      return;
    }
    onFiltersChange({ ...filters, kinds: [matched.id] });
  };

  const handleServiceChange = (value: string): void => {
    onFiltersChange({
      ...filters,
      services: value.length > 0 ? [value] : undefined,
    });
  };

  return (
    <section
      aria-label="Activity feed"
      className="rounded-card border border-line bg-card p-4 space-y-3"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            Activity
          </h2>
          <TabStrip
            items={TAB_ITEMS}
            activeId={activeKindTab}
            onSelect={handleKindSelect}
            ariaLabel="Activity type"
          />
        </div>

        <div className="flex w-full shrink-0 items-end gap-2 sm:w-auto">
          <div className="flex h-10 w-4 shrink-0 items-center justify-center">
            {updating && (
              <span role="status" aria-label="Updating">
                <Loader2 className="h-4 w-4 animate-spin text-amber" aria-hidden="true" />
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 sm:w-48 sm:flex-none">
            <Field label="Service">
              <Select
                name="service"
                value={selectedService}
                onChange={(event) => handleServiceChange(event.target.value)}
              >
                <option value="">All services</option>
                {serviceSlugs.map((slug) => (
                  <option key={slug} value={slug}>
                    {resolveServiceName(slug, serviceNames, appName)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      </div>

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

      <div
        aria-busy={updating}
        className={`min-h-[16rem] ${updating ? 'opacity-60' : ''}`}
      >
        {loading && data === null ? (
          <p className="text-xs text-ink-secondary">Loading activity…</p>
        ) : items.length > 0 ? (
          <ul className="space-y-2">
            {items.map((item) => (
              <ListRow
                key={item.id}
                tag={
                  <StatusChip
                    tone={tagToneForItem(item)}
                    label={activityKindLabel(item.kind)}
                  />
                }
                title={item.title}
                subtitle={buildItemSubtitle(item, showUser, serviceNames, appName)}
                meta={formatPlayedAt(item.occurredAt)}
                status={
                  item.detail !== null ? (
                    <span className="text-xs text-ink-secondary">{item.detail}</span>
                  ) : undefined
                }
              />
            ))}
          </ul>
        ) : !error ? (
          <p className="text-xs text-ink-muted">No activity yet.</p>
        ) : null}
      </div>
    </section>
  );
}
