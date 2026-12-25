import type { ReactNode } from 'react';
import type { AccountSummaryResponse, QuotaGroup, QuotaBucket, ServiceIcon } from '@homelobby/shared';
import {
  BookOpen,
  Disc3,
  Film,
  Gauge,
  Globe,
  Library,
  Music,
  Radio,
  Search,
  Server,
  Shield,
  Sparkles,
  Tv,
  User,
  type LucideIcon,
} from 'lucide-react';
import { AudiobookIcon } from '../../media';
import { SettingsCard } from '../../ui';

export interface ProfileTabProps {
  readonly summary: AccountSummaryResponse | null;
  /** Registered account panels for this tab; they sit between the identity block and the quotas. */
  readonly panels?: ReactNode;
}

export function QuotaCard({
  label,
  icon,
  bucket,
}: {
  readonly label: string;
  readonly icon: JSX.Element;
  readonly bucket: QuotaBucket;
}): JSX.Element {
  const { limit, days, used, restricted } = bucket;
  const windowLabel = days === null ? '' : ` ${days}d`;
  const pct = limit === null || limit === 0 ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const tone = restricted ? 'border-status-error/40 bg-status-error/10 text-status-error' : 'border-amber/40 bg-amber/10 text-amber';
  return (
    <div className="rounded-card border border-line-subtle bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          {icon}
          <span>{label}</span>
        </div>
        <span className={`rounded-ctl border px-2 py-0.5 text-xs font-semibold ${tone}`}>
          {limit === null ? 'Unlimited' : `${used} / ${limit}`}
          {windowLabel}
        </span>
      </div>
      {limit !== null && (
        <div
          className="mt-3 h-1 w-full overflow-hidden rounded-hair bg-line-subtle"
          role="progressbar"
          aria-label={`${label} usage`}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
        >
          <div
            className={`h-full ${restricted ? 'bg-status-error' : 'bg-amber'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      <p className="mt-2 text-xs text-ink-muted">
        {limit === null
          ? 'No request cap on your account.'
          : `${used} of ${limit} used${days === null ? '' : ` in the last ${days} days`}.`}
      </p>
    </div>
  );
}

/** The icon a quota group asks for; the server sends one of the service icons. */
const GROUP_ICONS: Readonly<Record<ServiceIcon, LucideIcon>> = {
  tv: Tv,
  music: Music,
  film: Film,
  book: BookOpen,
  headphones: AudiobookIcon,
  search: Search,
  server: Server,
  globe: Globe,
  radio: Radio,
  sparkles: Sparkles,
};
const KIND_ICONS: Readonly<Record<string, LucideIcon>> = {
  audiobook: AudiobookIcon,
  movie: Film,
  tv: Tv,
  tracks: Music,
  albums: Disc3,
  discographies: Library,
};

function quotaIcon(group: QuotaGroup, kind: string, className: string): JSX.Element {
  const Icon = KIND_ICONS[kind] ?? (group.icon ? GROUP_ICONS[group.icon] : undefined) ?? Gauge;
  return <Icon className={className} aria-hidden="true" />;
}

/** Generic renderer for quota groups (native and local); knows nothing about specific integrations. */
function QuotaSections({ quotas }: { readonly quotas: readonly QuotaGroup[] }): JSX.Element | null {
  if (quotas.length === 0) return null;
  return (
    <>
      {quotas.map((group) => (
        <SettingsCard
          key={`${group.source}:${group.integration}`}
          className="xl:col-span-2"
          icon={quotaIcon(group, '', 'h-3.5 w-3.5 text-amber')}
          title={<>{group.label} Quotas</>}
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {group.buckets.map((b) => (
              <div key={b.kind}>
                <QuotaCard
                  label={b.label}
                  icon={quotaIcon(group, b.kind, 'h-3.5 w-3.5 text-amber')}
                  bucket={b.bucket}
                />
                {b.note && <p className="mt-1 text-xs text-ink-muted">{b.note}</p>}
              </div>
            ))}
          </div>
        </SettingsCard>
      ))}
    </>
  );
}

export function ProfileTab({ summary, panels }: ProfileTabProps): JSX.Element {
  if (!summary) {
    return (
      <div className="rounded-card border border-line-subtle bg-card p-6 text-sm text-ink-secondary">
        Account profile unavailable.
      </div>
    );
  }

  const { user, quotas } = summary;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <SettingsCard icon={<User className="h-4 w-4 text-amber" aria-hidden="true" />} title="Plex identity">
        <div className="flex items-center gap-4">
          {user.thumb ? (
            <img
              src={user.thumb}
              alt={user.username}
              className="h-14 w-14 rounded-card border border-line object-cover"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-card border border-line bg-elevated text-lg font-bold text-amber">
              {user.username.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-base font-semibold text-ink">{user.username}</span>
              <span className="inline-flex items-center gap-1 rounded-ctl border border-amber/40 bg-amber/10 px-2 py-0.5 text-micro font-semibold uppercase tracking-wider text-amber">
                <Shield className="h-3 w-3" aria-hidden="true" />
                {user.role}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-ink-secondary">
              {user.email ?? 'No Plex email on file'}
            </p>
            {user.plexId !== null ? (
              <p className="mt-0.5 text-tiny text-ink-muted">Plex ID: {user.plexId}</p>
            ) : null}
          </div>
        </div>
      </SettingsCard>

      {panels}

      <QuotaSections quotas={quotas} />
    </div>
  );
}
