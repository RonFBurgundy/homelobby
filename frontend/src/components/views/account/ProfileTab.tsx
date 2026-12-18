import type { AccountSummaryResponse, QuotaGroup, SeerrQuotaBucket } from '@homelobby/shared';
import {
  BookOpen,
  Disc3,
  Film,
  Gauge,
  Headphones,
  Library,
  Music,
  Shield,
  Tv,
  User,
  type LucideIcon,
} from 'lucide-react';

export interface ProfileTabProps {
  readonly summary: AccountSummaryResponse | null;
}

export function QuotaCard({
  label,
  icon,
  bucket,
}: {
  readonly label: string;
  readonly icon: JSX.Element;
  readonly bucket: SeerrQuotaBucket;
}): JSX.Element {
  const { limit, days, used, restricted } = bucket;
  const windowLabel = days === null ? '' : ` ${days}d`;
  const pct = limit === null || limit === 0 ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const tone = restricted ? 'border-red-500/40 bg-red-500/10 text-red-400' : 'border-amber/40 bg-amber/10 text-amber';
  return (
    <div className="rounded-[4px] border border-line-subtle bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          {icon}
          <span>{label}</span>
        </div>
        <span className={`rounded-[3px] border px-2 py-0.5 text-xs font-semibold ${tone}`}>
          {limit === null ? 'Unlimited' : `${used} / ${limit}`}
          {windowLabel}
        </span>
      </div>
      {limit !== null && (
        <div
          className="mt-3 h-1 w-full overflow-hidden rounded-[2px] bg-line-subtle"
          role="progressbar"
          aria-label={`${label} usage`}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
        >
          <div
            className={`h-full ${restricted ? 'bg-red-500' : 'bg-amber'}`}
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

const INTEGRATION_ICONS: Readonly<Record<string, LucideIcon>> = {
  books: BookOpen,
  seerr: Film,
  trackseerr: Music,
};
const KIND_ICONS: Readonly<Record<string, LucideIcon>> = {
  audiobook: Headphones,
  movie: Film,
  tv: Tv,
  tracks: Music,
  albums: Disc3,
  discographies: Library,
};

function quotaIcon(integration: string, kind: string, className: string): JSX.Element {
  const Icon = KIND_ICONS[kind] ?? INTEGRATION_ICONS[integration] ?? Gauge;
  return <Icon className={className} aria-hidden="true" />;
}

/** Generic renderer for quota groups (native and local); knows nothing about specific integrations. */
function QuotaSections({ quotas }: { readonly quotas: readonly QuotaGroup[] }): JSX.Element | null {
  if (quotas.length === 0) return null;
  return (
    <>
      {quotas.map((group) => (
        <section
          key={`${group.source}:${group.integration}`}
          className="rounded-[4px] border border-line-subtle bg-surface p-4 xl:col-span-2"
        >
          <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            {quotaIcon(group.integration, '', 'h-3.5 w-3.5 text-amber')}
            {group.label} Quotas
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {group.buckets.map((b) => (
              <div key={b.kind}>
                <QuotaCard
                  label={b.label}
                  icon={quotaIcon(group.integration, b.kind, 'h-3.5 w-3.5 text-amber')}
                  bucket={b.bucket}
                />
                {b.note && <p className="mt-1 text-xs text-ink-muted">{b.note}</p>}
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

export function ProfileTab({ summary }: ProfileTabProps): JSX.Element {
  if (!summary) {
    return (
      <div className="rounded-[4px] border border-line-subtle bg-card p-6 text-sm text-ink-secondary">
        Account profile unavailable.
      </div>
    );
  }

  const { user, trackseerr, quotas } = summary;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
        <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          <User className="h-4 w-4 text-amber" aria-hidden="true" />
          Plex Identity
        </h2>
        <div className="flex items-center gap-4">
          {user.thumb ? (
            <img
              src={user.thumb}
              alt={user.username}
              className="h-14 w-14 rounded-[4px] border border-line object-cover"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-[4px] border border-line bg-elevated text-lg font-bold text-amber">
              {user.username.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-base font-semibold text-white">{user.username}</span>
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-amber/40 bg-amber/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber">
                <Shield className="h-3 w-3" aria-hidden="true" />
                {user.role}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-ink-secondary">
              {user.email ?? 'No Plex email on file'}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">Plex ID: {user.plexId}</p>
          </div>
        </div>
      </section>

      <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
        <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          <Disc3 className="h-4 w-4 text-amber" aria-hidden="true" />
          TrackSeerr Music Status
        </h2>
        {!trackseerr.configured ? (
          <p className="text-xs text-ink-muted">TrackSeerr is not configured on this server.</p>
        ) : (
          <div className="space-y-2 rounded-[4px] border border-line-subtle bg-card p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink-secondary">Account</span>
              <span className="font-medium text-white">{trackseerr.username ?? user.username}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink-secondary">Role</span>
              <span className="rounded-[3px] border border-line bg-elevated px-2 py-0.5 uppercase text-ink-secondary">
                {trackseerr.role ?? user.role}
              </span>
            </div>
            {trackseerr.requiresUserAuth && (
              <p className="mt-2 rounded-[3px] border border-amber/40 bg-amber/10 px-2.5 py-2 text-xs text-amber">
                Per-user TrackSeerr settings require a non-admin Plex gateway user.
              </p>
            )}
          </div>
        )}
      </section>

      <QuotaSections quotas={quotas} />
    </div>
  );
}
