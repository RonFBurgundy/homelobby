import { useId, useState, type FormEvent } from 'react';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import {
  DonationProviderSchema,
  UpgradeGoalStatusSchema,
  type CreateDonationLinkRequest,
  type CreateUpgradeGoalRequest,
  type DonationLink,
  type DonationProvider,
  type UpdateDonationLinkRequest,
  type UpdateUpgradeGoalRequest,
  type UpgradeGoal,
  type UpgradeGoalStatus,
} from '@homelobby/shared';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';

export interface AdminUpgradesPanelProps {
  readonly goals: UpgradeGoal[];
  readonly donationLinks: DonationLink[];
  readonly loading: boolean;
  readonly mutating: boolean;
  readonly error: string | null;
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

interface GoalFormState {
  title: string;
  status: UpgradeGoalStatus;
  targetDollars: string;
  currentDollars: string;
  priority: string;
  description: string;
}

interface DonationFormState {
  label: string;
  provider: DonationProvider;
  sortOrder: string;
  enabled: boolean;
  url: string;
  description: string;
}

type DeleteTarget =
  | { readonly kind: 'goal'; readonly item: UpgradeGoal }
  | { readonly kind: 'donation'; readonly item: DonationLink };

const DEFAULT_GOAL_FORM: GoalFormState = {
  title: '',
  status: 'funding',
  targetDollars: '100.00',
  currentDollars: '0.00',
  priority: '100',
  description: '',
};

const DEFAULT_DONATION_FORM: DonationFormState = {
  label: '',
  provider: 'kofi',
  sortOrder: '100',
  enabled: true,
  url: '',
  description: '',
};

const GOAL_STATUS_LABELS: Record<UpgradeGoalStatus, string> = {
  planned: 'Planned',
  funding: 'Funding',
  ordered: 'Ordered',
  installed: 'Installed',
};

const PROVIDER_LABELS: Record<DonationProvider, string> = {
  kofi: 'Ko-fi',
  buymeacoffee: 'Buy Me a Coffee',
  stripe: 'Stripe',
  venmo: 'Venmo',
  cashapp: 'Cash App',
  paypal: 'PayPal',
  github: 'GitHub Sponsors',
  other: 'Other',
};

function centsToDollarsInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

function parseDollarsToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return Math.round(parsed * 100);
}

function formatDollars(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString()}`
    : `$${dollars.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function goalFormFromItem(goal: UpgradeGoal): GoalFormState {
  return {
    title: goal.title,
    status: goal.status,
    targetDollars: centsToDollarsInput(goal.targetCents),
    currentDollars: centsToDollarsInput(goal.currentCents),
    priority: String(goal.priority),
    description: goal.description,
  };
}

function donationFormFromItem(link: DonationLink): DonationFormState {
  return {
    label: link.label,
    provider: link.provider,
    sortOrder: String(link.sortOrder),
    enabled: link.enabled,
    url: link.url,
    description: link.description,
  };
}

const inputClass =
  'w-full rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none';
const labelClass =
  'mb-1 block text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]';

export function AdminUpgradesPanel({
  goals,
  donationLinks,
  loading,
  mutating,
  error,
  onCreateGoal,
  onUpdateGoal,
  onDeleteGoal,
  onCreateDonation,
  onUpdateDonation,
  onDeleteDonation,
}: AdminUpgradesPanelProps): JSX.Element {
  const [showGoalForm, setShowGoalForm] = useState<boolean>(false);
  const [editingGoalId, setEditingGoalId] = useState<number | null>(null);
  const [goalForm, setGoalForm] = useState<GoalFormState>(DEFAULT_GOAL_FORM);
  const [goalFormError, setGoalFormError] = useState<string | null>(null);

  const [showDonationForm, setShowDonationForm] = useState<boolean>(false);
  const [editingDonationId, setEditingDonationId] = useState<number | null>(null);
  const [donationForm, setDonationForm] = useState<DonationFormState>(DEFAULT_DONATION_FORM);
  const [donationFormError, setDonationFormError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  useHistoryLayer(deleteTarget !== null, () => setDeleteTarget(null));

  const baseId = useId();
  const goalTitleId = `${baseId}-goal-title`;
  const goalStatusId = `${baseId}-goal-status`;
  const goalTargetId = `${baseId}-goal-target`;
  const goalCurrentId = `${baseId}-goal-current`;
  const goalPriorityId = `${baseId}-goal-priority`;
  const goalDescriptionId = `${baseId}-goal-description`;

  const donationLabelId = `${baseId}-donation-label`;
  const donationProviderId = `${baseId}-donation-provider`;
  const donationSortId = `${baseId}-donation-sort`;
  const donationEnabledId = `${baseId}-donation-enabled`;
  const donationUrlId = `${baseId}-donation-url`;
  const donationDescriptionId = `${baseId}-donation-description`;

  const deleteTitleId = `${baseId}-delete-title`;

  const openCreateGoal = (): void => {
    setEditingGoalId(null);
    setGoalForm(DEFAULT_GOAL_FORM);
    setGoalFormError(null);
    setShowGoalForm(true);
  };

  const openEditGoal = (goal: UpgradeGoal): void => {
    setEditingGoalId(goal.id);
    setGoalForm(goalFormFromItem(goal));
    setGoalFormError(null);
    setShowGoalForm(true);
  };

  const closeGoalForm = (): void => {
    setShowGoalForm(false);
    setEditingGoalId(null);
    setGoalForm(DEFAULT_GOAL_FORM);
    setGoalFormError(null);
  };

  const openCreateDonation = (): void => {
    setEditingDonationId(null);
    setDonationForm(DEFAULT_DONATION_FORM);
    setDonationFormError(null);
    setShowDonationForm(true);
  };

  const openEditDonation = (link: DonationLink): void => {
    setEditingDonationId(link.id);
    setDonationForm(donationFormFromItem(link));
    setDonationFormError(null);
    setShowDonationForm(true);
  };

  const closeDonationForm = (): void => {
    setShowDonationForm(false);
    setEditingDonationId(null);
    setDonationForm(DEFAULT_DONATION_FORM);
    setDonationFormError(null);
  };

  const handleGoalSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setGoalFormError(null);

    const title = goalForm.title.trim();
    if (title.length === 0) {
      setGoalFormError('Goal title is required.');
      return;
    }

    const targetCents = parseDollarsToCents(goalForm.targetDollars);
    if (targetCents === null || targetCents <= 0) {
      setGoalFormError('Target amount must be greater than $0.');
      return;
    }

    const currentCents = parseDollarsToCents(goalForm.currentDollars);
    if (currentCents === null || currentCents < 0) {
      setGoalFormError('Current amount must be $0 or more.');
      return;
    }

    const priority = Number.parseInt(goalForm.priority, 10);
    if (!Number.isFinite(priority) || priority < 0 || priority > 9999) {
      setGoalFormError('Priority must be an integer between 0 and 9999.');
      return;
    }

    const payload: CreateUpgradeGoalRequest = {
      title,
      description: goalForm.description.trim(),
      targetCents,
      currentCents,
      status: goalForm.status,
      priority,
    };

    try {
      if (editingGoalId === null) {
        await onCreateGoal(payload);
      } else {
        await onUpdateGoal(editingGoalId, payload);
      }
      closeGoalForm();
    } catch (err: unknown) {
      setGoalFormError(err instanceof Error ? err.message : 'Failed to save upgrade goal.');
    }
  };

  const handleDonationSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setDonationFormError(null);

    const label = donationForm.label.trim();
    if (label.length === 0) {
      setDonationFormError('Label is required.');
      return;
    }

    const url = donationForm.url.trim();
    if (url.length === 0) {
      setDonationFormError('URL is required.');
      return;
    }

    const sortOrder = Number.parseInt(donationForm.sortOrder, 10);
    if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 9999) {
      setDonationFormError('Sort order must be an integer between 0 and 9999.');
      return;
    }

    const payload: CreateDonationLinkRequest = {
      label,
      provider: donationForm.provider,
      url,
      description: donationForm.description.trim(),
      sortOrder,
      enabled: donationForm.enabled,
    };

    try {
      if (editingDonationId === null) {
        await onCreateDonation(payload);
      } else {
        await onUpdateDonation(editingDonationId, payload);
      }
      closeDonationForm();
    } catch (err: unknown) {
      setDonationFormError(err instanceof Error ? err.message : 'Failed to save donation link.');
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) {
      return;
    }

    try {
      if (deleteTarget.kind === 'goal') {
        await onDeleteGoal(deleteTarget.item.id);
        if (editingGoalId === deleteTarget.item.id) {
          closeGoalForm();
        }
      } else {
        await onDeleteDonation(deleteTarget.item.id);
        if (editingDonationId === deleteTarget.item.id) {
          closeDonationForm();
        }
      }
      setDeleteTarget(null);
    } catch {
      // Hook state surfaces API error.
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {/* Upgrade Goals Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Upgrade Goals
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Configure server hardware goals, funding targets, and completion status.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateGoal}
            disabled={mutating}
            className="tape-deck-btn h-9 px-3 text-xs text-amber"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Goal</span>
          </button>
        </div>

        {showGoalForm && (
          <form
            onSubmit={(event) => {
              void handleGoalSubmit(event);
            }}
            className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-amber">
                {editingGoalId === null ? 'New Upgrade Goal' : 'Edit Upgrade Goal'}
              </h3>
              <button
                type="button"
                onClick={closeGoalForm}
                aria-label="Close goal form"
                className="tape-deck-btn h-7 px-2 text-micro"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {goalFormError && (
              <div
                role="alert"
                className="mb-3 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                {goalFormError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
              <div>
                <label htmlFor={goalTitleId} className={labelClass}>
                  Title
                </label>
                <input
                  id={goalTitleId}
                  name="title"
                  type="text"
                  required
                  value={goalForm.title}
                  onChange={(event) => {
                    setGoalForm((prev) => ({ ...prev, title: event.target.value }));
                  }}
                  placeholder="18TB Parity Drive"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor={goalStatusId} className={labelClass}>
                  Status
                </label>
                <select
                  id={goalStatusId}
                  name="status"
                  value={goalForm.status}
                  onChange={(event) => {
                    const parsed = UpgradeGoalStatusSchema.safeParse(event.target.value);
                    if (parsed.success) {
                      setGoalForm((prev) => ({ ...prev, status: parsed.data }));
                    }
                  }}
                  className={inputClass}
                >
                  {UpgradeGoalStatusSchema.options.map((status) => (
                    <option key={status} value={status}>
                      {GOAL_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor={goalPriorityId} className={labelClass}>
                  Priority
                </label>
                <input
                  id={goalPriorityId}
                  name="priority"
                  type="number"
                  min={0}
                  max={9999}
                  value={goalForm.priority}
                  onChange={(event) => {
                    setGoalForm((prev) => ({ ...prev, priority: event.target.value }));
                  }}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor={goalTargetId} className={labelClass}>
                  Target Amount (USD)
                </label>
                <input
                  id={goalTargetId}
                  name="targetDollars"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={goalForm.targetDollars}
                  onChange={(event) => {
                    setGoalForm((prev) => ({ ...prev, targetDollars: event.target.value }));
                  }}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor={goalCurrentId} className={labelClass}>
                  Current Funded (USD)
                </label>
                <input
                  id={goalCurrentId}
                  name="currentDollars"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={goalForm.currentDollars}
                  onChange={(event) => {
                    setGoalForm((prev) => ({ ...prev, currentDollars: event.target.value }));
                  }}
                  className={inputClass}
                />
              </div>

              <div className="col-span-full">
                <label htmlFor={goalDescriptionId} className={labelClass}>
                  Description
                </label>
                <textarea
                  id={goalDescriptionId}
                  name="description"
                  rows={2}
                  value={goalForm.description}
                  onChange={(event) => {
                    setGoalForm((prev) => ({ ...prev, description: event.target.value }));
                  }}
                  placeholder="Replace aging 8TB parity drive to unlock 18TB array expansion."
                  className={inputClass}
                />
              </div>

              <div className="col-span-full flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
                <button
                  type="button"
                  onClick={closeGoalForm}
                  disabled={mutating}
                  className="tape-deck-btn h-9 px-4 text-xs"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
                <button
                  type="submit"
                  disabled={mutating}
                  className="tape-deck-btn h-9 px-4 text-xs text-amber"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{mutating ? 'Saving...' : 'Save Goal'}</span>
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)]">
          {loading && goals.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
              Loading upgrade goals...
            </div>
          ) : goals.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
              No upgrade goals configured yet. Use Add Goal to create the first milestone.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {goals.map((goal) => (
                <li
                  key={goal.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {goal.title}
                      </span>
                      <span className="rounded-[3px] border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro uppercase tracking-wider text-amber">
                        {GOAL_STATUS_LABELS[goal.status]}
                      </span>
                      <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 font-mono text-micro text-[var(--text-secondary)]">
                        {formatDollars(goal.currentCents)} / {formatDollars(goal.targetCents)}
                      </span>
                      <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-micro text-[var(--text-muted)]">
                        P{goal.priority}
                      </span>
                    </div>
                    {goal.description && (
                      <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                        {goal.description}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditGoal(goal)}
                      disabled={mutating}
                      className="tape-deck-btn h-8 px-2.5 text-micro"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'goal', item: goal })}
                      disabled={mutating}
                      className="tape-deck-btn h-8 px-2.5 text-micro text-status-error"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Donation Links Section */}
      <section className="space-y-3 border-t border-[var(--border-subtle)] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Donation Links
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Manage external support channels displayed on the Server Upgrades page.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateDonation}
            disabled={mutating}
            className="tape-deck-btn h-9 px-3 text-xs text-amber"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Donation Link</span>
          </button>
        </div>

        {showDonationForm && (
          <form
            onSubmit={(event) => {
              void handleDonationSubmit(event);
            }}
            className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-amber">
                {editingDonationId === null ? 'New Donation Link' : 'Edit Donation Link'}
              </h3>
              <button
                type="button"
                onClick={closeDonationForm}
                aria-label="Close donation form"
                className="tape-deck-btn h-7 px-2 text-micro"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {donationFormError && (
              <div
                role="alert"
                className="mb-3 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                {donationFormError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
              <div>
                <label htmlFor={donationLabelId} className={labelClass}>
                  Label
                </label>
                <input
                  id={donationLabelId}
                  name="label"
                  type="text"
                  required
                  value={donationForm.label}
                  onChange={(event) => {
                    setDonationForm((prev) => ({ ...prev, label: event.target.value }));
                  }}
                  placeholder="Support on Ko-fi"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor={donationProviderId} className={labelClass}>
                  Provider
                </label>
                <select
                  id={donationProviderId}
                  name="provider"
                  value={donationForm.provider}
                  onChange={(event) => {
                    const parsed = DonationProviderSchema.safeParse(event.target.value);
                    if (parsed.success) {
                      setDonationForm((prev) => ({ ...prev, provider: parsed.data }));
                    }
                  }}
                  className={inputClass}
                >
                  {DonationProviderSchema.options.map((provider) => (
                    <option key={provider} value={provider}>
                      {PROVIDER_LABELS[provider]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor={donationSortId} className={labelClass}>
                  Sort Order
                </label>
                <input
                  id={donationSortId}
                  name="sortOrder"
                  type="number"
                  min={0}
                  max={9999}
                  value={donationForm.sortOrder}
                  onChange={(event) => {
                    setDonationForm((prev) => ({ ...prev, sortOrder: event.target.value }));
                  }}
                  className={inputClass}
                />
              </div>

              <div className="flex items-center gap-2 pt-4">
                <input
                  id={donationEnabledId}
                  name="enabled"
                  type="checkbox"
                  checked={donationForm.enabled}
                  onChange={(event) => {
                    setDonationForm((prev) => ({ ...prev, enabled: event.target.checked }));
                  }}
                  className="h-4 w-4 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] accent-amber"
                />
                <label
                  htmlFor={donationEnabledId}
                  className="text-xs font-medium text-[var(--text-primary)]"
                >
                  Enabled for users
                </label>
              </div>

              <div className="col-span-full">
                <label htmlFor={donationUrlId} className={labelClass}>
                  Donation URL
                </label>
                <input
                  id={donationUrlId}
                  name="url"
                  type="url"
                  required
                  value={donationForm.url}
                  onChange={(event) => {
                    setDonationForm((prev) => ({ ...prev, url: event.target.value }));
                  }}
                  placeholder="https://ko-fi.com/homelobby"
                  className={inputClass}
                />
              </div>

              <div className="col-span-full">
                <label htmlFor={donationDescriptionId} className={labelClass}>
                  Description
                </label>
                <textarea
                  id={donationDescriptionId}
                  name="description"
                  rows={2}
                  value={donationForm.description}
                  onChange={(event) => {
                    setDonationForm((prev) => ({ ...prev, description: event.target.value }));
                  }}
                  placeholder="One-time contributions toward storage and transcoding upgrades."
                  className={inputClass}
                />
              </div>

              <div className="col-span-full flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
                <button
                  type="button"
                  onClick={closeDonationForm}
                  disabled={mutating}
                  className="tape-deck-btn h-9 px-4 text-xs"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
                <button
                  type="submit"
                  disabled={mutating}
                  className="tape-deck-btn h-9 px-4 text-xs text-amber"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{mutating ? 'Saving...' : 'Save Link'}</span>
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)]">
          {loading && donationLinks.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
              Loading donation links...
            </div>
          ) : donationLinks.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
              No donation links configured yet. Use Add Donation Link to create the first entry.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {donationLinks.map((link) => (
                <li
                  key={link.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {link.label}
                      </span>
                      <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]">
                        {PROVIDER_LABELS[link.provider]}
                      </span>
                      <span
                        className={`rounded-[3px] border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${
                          link.enabled
                            ? 'border-status-success/40 bg-status-success/10 text-status-success'
                            : 'border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                        }`}
                      >
                        {link.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                      {link.url}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditDonation(link)}
                      disabled={mutating}
                      className="tape-deck-btn h-8 px-2.5 text-micro"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'donation', item: link })}
                      disabled={mutating}
                      className="tape-deck-btn h-8 px-2.5 text-micro text-status-error"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={deleteTitleId}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-0 sm:p-4"
        >
          <div className="m-0 flex h-full w-full max-w-none flex-col justify-between rounded-none border border-[var(--border-default)] bg-[var(--bg-surface)] p-5 sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-lg sm:rounded-[4px]">
            <div>
              <h3
                id={deleteTitleId}
                className="text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]"
              >
                {deleteTarget.kind === 'goal' ? 'Delete Upgrade Goal' : 'Delete Donation Link'}
              </h3>
              <p className="mt-2 text-xs text-[var(--text-secondary)]">
                Are you sure you want to remove{' '}
                <span className="font-semibold text-[var(--text-primary)]">
                  {deleteTarget.kind === 'goal'
                    ? deleteTarget.item.title
                    : deleteTarget.item.label}
                </span>
                ? This action cannot be undone.
              </p>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs"
              >
                <span>Cancel</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void confirmDelete();
                }}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs text-status-error"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{mutating ? 'Deleting...' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
