import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, HeartHandshake, Settings, Wrench } from 'lucide-react';
import type {
  CreateDonationLinkRequest,
  CreateUpgradeGoalRequest,
  DonationLink,
  DonationProvider,
  UpdateDonationLinkRequest,
  UpdateUpgradeGoalRequest,
  UpgradeGoal,
  UpgradeGoalStatus,
} from '@homelobby/shared';
import { safeHref, formatDollars } from '../../lib';
import { useToast } from '../ui';
import { AdminUpgradesPanel } from './AdminUpgradesPanel';

export interface UpgradesViewProps {
  readonly isAdmin: boolean;
  readonly goals: UpgradeGoal[];
  readonly donationLinks: DonationLink[];
  readonly adminGoals: UpgradeGoal[];
  readonly adminDonationLinks: DonationLink[];
  readonly loading: boolean;
  readonly mutating: boolean;
  readonly error: string | null;
  readonly onLoadAdminUpgrades: () => Promise<void>;
  readonly onCreateGoal: (input: CreateUpgradeGoalRequest) => Promise<UpgradeGoal>;
  readonly onUpdateGoal: (id: number, input: UpdateUpgradeGoalRequest) => Promise<UpgradeGoal>;
  readonly onDeleteGoal: (id: number) => Promise<void>;
  readonly onCreateDonation: (input: CreateDonationLinkRequest) => Promise<DonationLink>;
  readonly onUpdateDonation: (
    id: number,
    input: UpdateDonationLinkRequest,
  ) => Promise<DonationLink>;
  readonly onDeleteDonation: (id: number) => Promise<void>;
}

const PROVIDER_LABELS: Record<DonationProvider, string> = {
  kofi: 'Ko-fi',
  buymeacoffee: 'Buy Me a Coffee',
  stripe: 'Stripe',
  venmo: 'Venmo',
  cashapp: 'Cash App',
  paypal: 'PayPal',
  github: 'GitHub Sponsors',
  other: 'Support',
};

const GOAL_STATUS_META: Record<
  UpgradeGoalStatus,
  { readonly label: string; readonly chipClass: string }
> = {
  funding: {
    label: 'Funding',
    chipClass: 'border-amber/40 bg-amber/10 text-amber',
  },
  ordered: {
    label: 'Ordered',
    chipClass: 'border-status-info/40 bg-status-info/10 text-status-info',
  },
  planned: {
    label: 'Planned',
    chipClass:
      'border-line bg-elevated text-ink-secondary',
  },
  installed: {
    label: 'Installed',
    chipClass: 'border-status-success/40 bg-status-success/10 text-status-success',
  },
};

function formatCompletedDate(value: string | null): string {
  if (!value) {
    return 'Installed';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function calculateProgressPercent(currentCents: number, targetCents: number): number {
  if (targetCents <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round((currentCents / targetCents) * 100)));
}

export function UpgradesView({
  isAdmin,
  goals,
  donationLinks,
  adminGoals,
  adminDonationLinks,
  loading,
  mutating,
  error,
  onLoadAdminUpgrades,
  onCreateGoal,
  onUpdateGoal,
  onDeleteGoal,
  onCreateDonation,
  onUpdateDonation,
  onDeleteDonation,
}: UpgradesViewProps): JSX.Element {
  const toast = useToast();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [managing, setManaging] = useState<boolean>(false);

  const hasContent = goals.length > 0 || donationLinks.length > 0;

  useEffect(() => {
    if (error && !managing && hasContent) {
      toast.error(error);
    }
  }, [error, managing, hasContent, toast]);

  useEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [managing]);

  const activeGoals = goals.filter((goal) => goal.status !== 'installed');
  const completedGoals = goals.filter((goal) => goal.status === 'installed');

  const totalCurrentCents = activeGoals.reduce((sum, goal) => sum + goal.currentCents, 0);
  const totalTargetCents = activeGoals.reduce((sum, goal) => sum + goal.targetCents, 0);

  const handleToggleManage = (): void => {
    const nextManaging = !managing;
    setManaging(nextManaging);
    if (nextManaging && isAdmin) {
      void onLoadAdminUpgrades();
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-amber" aria-hidden="true" />
            <h1 className="text-sm font-semibold uppercase tracking-wider text-ink">
              Server Upgrades &amp; Support
            </h1>
          </div>
          {!managing && activeGoals.length > 0 && (
            <span className="rounded-ctl border border-amber/40 bg-amber/10 px-2 py-0.5 font-mono text-micro text-amber">
              {activeGoals.length} active · {formatDollars(totalCurrentCents)} /{' '}
              {formatDollars(totalTargetCents)} funded
            </span>
          )}
        </div>

        {isAdmin && (
          <button
            type="button"
            data-active={managing}
            onClick={handleToggleManage}
            className="tape-deck-btn h-9 px-3 text-xs"
          >
            {managing && <span className="tape-deck-indicator" aria-hidden="true" />}
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{managing ? 'Back to Upgrades' : 'Manage'}</span>
          </button>
        )}
      </div>

      <div ref={scrollerRef} className="flex-1 min-h-0 overflow-y-auto pt-4 space-y-6">
        {managing && isAdmin ? (
          <AdminUpgradesPanel
            goals={adminGoals}
            donationLinks={adminDonationLinks}
            loading={loading}
            mutating={mutating}
            error={error}
            onCreateGoal={onCreateGoal}
            onUpdateGoal={onUpdateGoal}
            onDeleteGoal={onDeleteGoal}
            onCreateDonation={onCreateDonation}
            onUpdateDonation={onUpdateDonation}
            onDeleteDonation={onDeleteDonation}
          />
        ) : loading && goals.length === 0 && donationLinks.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-8 text-center text-xs text-ink-secondary">
            Loading server upgrades and support links…
          </div>
        ) : error && goals.length === 0 && donationLinks.length === 0 ? (
          <div
            role="alert"
            className="rounded-card border border-status-error/40 bg-status-error/10 p-4 text-xs text-status-error"
          >
            {error}
          </div>
        ) : goals.length === 0 && donationLinks.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-8 text-center">
            <HeartHandshake className="mx-auto h-6 w-6 text-amber" aria-hidden="true" />
            <p className="mt-2 text-sm font-semibold text-ink">
              No server upgrades or support links listed yet
            </p>
            <p className="mt-1 text-xs text-ink-secondary">
              {isAdmin
                ? 'Use the Manage button above to add hardware goals or donation links.'
                : 'Check back later for upcoming hardware milestones and ways to support the server.'}
            </p>
          </div>
        ) : (
          <>
            {donationLinks.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                  Support &amp; Donations
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {donationLinks.map((link) => (
                    <article
                      key={link.id}
                      className="flex flex-col justify-between gap-3 rounded-card border border-line bg-card p-4 transition-colors hover:border-line-hover hover:bg-card-hover"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-ink">
                            {link.label}
                          </h3>
                          <span className="rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider text-amber">
                            {PROVIDER_LABELS[link.provider]}
                          </span>
                        </div>
                        {link.description && (
                          <p className="text-xs leading-relaxed text-ink-secondary">
                            {link.description}
                          </p>
                        )}
                      </div>

                      <div className="pt-1">
                        {(() => {
                          const href = safeHref(link.url);
                          return href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="tape-deck-btn inline-flex h-8 w-full items-center justify-center gap-1.5 px-3 text-micro text-amber"
                            >
                              <span>Support</span>
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            </a>
                          ) : (
                            <span
                              aria-disabled="true"
                              className="tape-deck-btn inline-flex h-8 w-full cursor-not-allowed items-center justify-center gap-1.5 px-3 text-micro text-ink-muted opacity-50"
                            >
                              <span>Support</span>
                            </span>
                          );
                        })()}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {activeGoals.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                  Active upgrade goals
                </h2>
                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                  {activeGoals.map((goal) => {
                    const statusMeta = GOAL_STATUS_META[goal.status];
                    const percent = calculateProgressPercent(goal.currentCents, goal.targetCents);

                    return (
                      <article
                        key={goal.id}
                        className="flex flex-col justify-between gap-3 rounded-card border border-line bg-card p-4 transition-colors hover:border-line-hover hover:bg-card-hover"
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-ink">
                              {goal.title}
                            </h3>
                            <span
                              className={`rounded-ctl border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${statusMeta.chipClass}`}
                            >
                              {statusMeta.label}
                            </span>
                          </div>
                          {goal.description && (
                            <p className="text-xs leading-relaxed text-ink-secondary">
                              {goal.description}
                            </p>
                          )}
                        </div>

                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center justify-between font-mono text-xs">
                            <span className="text-ink">
                              {formatDollars(goal.currentCents)} / {formatDollars(goal.targetCents)}
                            </span>
                            <span className="font-semibold text-amber">{percent}%</span>
                          </div>
                          <div
                            className="h-1.5 w-full overflow-hidden rounded-ctl border border-line-subtle bg-surface"
                            role="progressbar"
                            aria-valuenow={percent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`${goal.title} funding progress`}
                          >
                            <div
                              className="h-full bg-amber transition-all duration-300"
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {completedGoals.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                  Completed upgrades
                </h2>
                <div className="rounded-card border border-line bg-card">
                  <ul className="divide-y divide-line-subtle">
                    {completedGoals.map((goal) => (
                      <li
                        key={goal.id}
                        className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <CheckCircle2
                              className="h-4 w-4 shrink-0 text-status-success"
                              aria-hidden="true"
                            />
                            <span className="text-sm font-semibold text-ink">
                              {goal.title}
                            </span>
                            <span className="rounded-ctl border border-status-success/40 bg-status-success/10 px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider text-status-success">
                              Installed
                            </span>
                          </div>
                          {goal.description && (
                            <p className="text-xs text-ink-secondary">
                              {goal.description}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 font-mono text-micro text-ink-muted">
                          {formatCompletedDate(goal.completedAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
