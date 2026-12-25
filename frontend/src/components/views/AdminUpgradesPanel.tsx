import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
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
import {
  ConfirmDialog,
  Field,
  Modal,
  Select,
  TextArea,
  TextInput,
  ToolButton,
  ToolTray,
  useToast,
} from '../ui';
import { compareByOrderAndId, formatDollars, keepInView, orderWithFrozenIds } from '../../lib';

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

function compareGoals(a: UpgradeGoal, b: UpgradeGoal): number {
  return compareByOrderAndId(a.priority, b.priority, a.id, b.id);
}

function compareDonations(a: DonationLink, b: DonationLink): number {
  return compareByOrderAndId(a.sortOrder, b.sortOrder, a.id, b.id);
}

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

function ListSkeleton({ label }: { readonly label: string }): JSX.Element {
  return (
    <ul aria-label={label} aria-busy="true" className="divide-y divide-line-subtle">
      {[0, 1].map((idx) => (
        <li key={idx} className="px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="h-4 w-36 animate-pulse rounded-ctl bg-elevated" />
              <div className="h-4 w-16 animate-pulse rounded-ctl bg-elevated" />
              <div className="h-4 w-24 animate-pulse rounded-ctl bg-elevated" />
            </div>
            <div className="flex gap-1.5">
              <div className="h-7 w-9 animate-pulse rounded-ctl bg-elevated sm:w-16" />
              <div className="h-7 w-9 animate-pulse rounded-ctl bg-elevated sm:w-16" />
            </div>
          </div>
          <div className="mt-2 h-3.5 w-60 animate-pulse rounded-ctl bg-elevated" />
        </li>
      ))}
    </ul>
  );
}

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
  const toast = useToast();
  const [creatingGoal, setCreatingGoal] = useState<boolean>(false);
  const [editingGoalId, setEditingGoalId] = useState<number | null>(null);
  const [frozenGoalIds, setFrozenGoalIds] = useState<readonly number[] | null>(null);
  const [goalForm, setGoalForm] = useState<GoalFormState>(DEFAULT_GOAL_FORM);
  const [goalFormError, setGoalFormError] = useState<string | null>(null);

  const [creatingDonation, setCreatingDonation] = useState<boolean>(false);
  const [editingDonationId, setEditingDonationId] = useState<number | null>(null);
  const [frozenDonationIds, setFrozenDonationIds] = useState<readonly number[] | null>(null);
  const [donationForm, setDonationForm] = useState<DonationFormState>(DEFAULT_DONATION_FORM);
  const [donationFormError, setDonationFormError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const goalRowRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  const donationRowRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  const orderedGoals = useMemo(
    () => orderWithFrozenIds(goals, frozenGoalIds, compareGoals),
    [goals, frozenGoalIds],
  );
  const orderedDonationLinks = useMemo(
    () => orderWithFrozenIds(donationLinks, frozenDonationIds, compareDonations),
    [donationLinks, frozenDonationIds],
  );

  const baseId = useId();
  const createGoalFormId = `${baseId}-goal-create`;
  const createDonationFormId = `${baseId}-donation-create`;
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

  const resetGoalForm = (): void => {
    setGoalForm(DEFAULT_GOAL_FORM);
    setGoalFormError(null);
  };

  const openCreateGoal = (): void => {
    setEditingGoalId(null);
    setFrozenGoalIds(null);
    resetGoalForm();
    setCreatingGoal(true);
  };

  const closeCreateGoalModal = (): void => {
    if (mutating) return;
    setCreatingGoal(false);
    resetGoalForm();
  };

  const closeEditGoal = (): void => {
    const rowEl = editingGoalId !== null ? (goalRowRefs.current.get(editingGoalId) ?? null) : null;
    keepInView(rowEl, () => {
      setEditingGoalId(null);
      setFrozenGoalIds(null);
      resetGoalForm();
    });
  };

  const toggleEditGoal = (goal: UpgradeGoal): void => {
    if (editingGoalId === goal.id) {
      closeEditGoal();
      return;
    }
    const rowEl = goalRowRefs.current.get(goal.id) ?? null;
    keepInView(rowEl, () => {
      setCreatingGoal(false);
      setFrozenGoalIds((prev) => prev ?? orderedGoals.map((item) => item.id));
      setEditingGoalId(goal.id);
      setGoalForm(goalFormFromItem(goal));
      setGoalFormError(null);
    });
  };

  const resetDonationForm = (): void => {
    setDonationForm(DEFAULT_DONATION_FORM);
    setDonationFormError(null);
  };

  const openCreateDonation = (): void => {
    setEditingDonationId(null);
    setFrozenDonationIds(null);
    resetDonationForm();
    setCreatingDonation(true);
  };

  const closeCreateDonationModal = (): void => {
    if (mutating) return;
    setCreatingDonation(false);
    resetDonationForm();
  };

  const closeEditDonation = (): void => {
    const rowEl =
      editingDonationId !== null ? (donationRowRefs.current.get(editingDonationId) ?? null) : null;
    keepInView(rowEl, () => {
      setEditingDonationId(null);
      setFrozenDonationIds(null);
      resetDonationForm();
    });
  };

  const toggleEditDonation = (link: DonationLink): void => {
    if (editingDonationId === link.id) {
      closeEditDonation();
      return;
    }
    const rowEl = donationRowRefs.current.get(link.id) ?? null;
    keepInView(rowEl, () => {
      setCreatingDonation(false);
      setFrozenDonationIds((prev) => prev ?? orderedDonationLinks.map((item) => item.id));
      setEditingDonationId(link.id);
      setDonationForm(donationFormFromItem(link));
      setDonationFormError(null);
    });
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
        toast.success('Upgrade goal created');
        setCreatingGoal(false);
        resetGoalForm();
      } else {
        await onUpdateGoal(editingGoalId, payload);
        toast.success('Upgrade goal saved');
        closeEditGoal();
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save upgrade goal.');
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
        toast.success('Donation link created');
        setCreatingDonation(false);
        resetDonationForm();
      } else {
        await onUpdateDonation(editingDonationId, payload);
        toast.success('Donation link saved');
        closeEditDonation();
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save donation link.');
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) {
      return;
    }
    const target = deleteTarget;

    try {
      if (target.kind === 'goal') {
        await onDeleteGoal(target.item.id);
        toast.success(`Removed ${target.item.title}`);
        if (editingGoalId === target.item.id) {
          setEditingGoalId(null);
          setFrozenGoalIds(null);
          resetGoalForm();
        }
      } else {
        await onDeleteDonation(target.item.id);
        toast.success(`Removed ${target.item.label}`);
        if (editingDonationId === target.item.id) {
          setEditingDonationId(null);
          setFrozenDonationIds(null);
          resetDonationForm();
        }
      }
      setDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : target.kind === 'goal'
            ? 'Failed to delete upgrade goal.'
            : 'Failed to delete donation link.',
      );
      setDeleteTarget(null);
    }
  };

  const renderGoalForm = (inModal: boolean): JSX.Element => (
    <form
      id={inModal ? createGoalFormId : `${baseId}-goal-edit-${editingGoalId}`}
      onSubmit={(event) => {
        void handleGoalSubmit(event);
      }}
      className={inModal ? undefined : 'mt-3 rounded-card border border-line bg-surface p-4'}
    >
      {!inModal && (
        <div className="mb-3 flex items-center justify-between border-b border-line-subtle pb-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-amber">
            Edit upgrade goal
          </h3>
          <button
            type="button"
            onClick={closeEditGoal}
            aria-label="Close goal form"
            className="tape-deck-btn h-7 px-2 text-micro"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <Field label="Title" htmlFor={goalTitleId}>
          <TextInput
            name="title"
            type="text"
            required
            value={goalForm.title}
            onChange={(event) => {
              setGoalForm((prev) => ({ ...prev, title: event.target.value }));
            }}
            placeholder="18TB Parity Drive"
          />
        </Field>

        <Field label="Status" htmlFor={goalStatusId}>
          <Select
            name="status"
            value={goalForm.status}
            onChange={(event) => {
              const parsed = UpgradeGoalStatusSchema.safeParse(event.target.value);
              if (parsed.success) {
                setGoalForm((prev) => ({ ...prev, status: parsed.data }));
              }
            }}
          >
            {UpgradeGoalStatusSchema.options.map((status) => (
              <option key={status} value={status}>
                {GOAL_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Priority" htmlFor={goalPriorityId}>
          <TextInput
            name="priority"
            type="number"
            min={0}
            max={9999}
            value={goalForm.priority}
            onChange={(event) => {
              setGoalForm((prev) => ({ ...prev, priority: event.target.value }));
            }}
          />
        </Field>

        <Field label="Target Amount (USD)" htmlFor={goalTargetId}>
          <TextInput
            name="targetDollars"
            type="number"
            step="0.01"
            min="0.01"
            required
            value={goalForm.targetDollars}
            onChange={(event) => {
              setGoalForm((prev) => ({ ...prev, targetDollars: event.target.value }));
            }}
          />
        </Field>

        <Field label="Current Funded (USD)" htmlFor={goalCurrentId}>
          <TextInput
            name="currentDollars"
            type="number"
            step="0.01"
            min="0"
            required
            value={goalForm.currentDollars}
            onChange={(event) => {
              setGoalForm((prev) => ({ ...prev, currentDollars: event.target.value }));
            }}
          />
        </Field>

        <div className="col-span-full">
          <Field label="Description" htmlFor={goalDescriptionId}>
            <TextArea
              name="description"
              rows={2}
              value={goalForm.description}
              onChange={(event) => {
                setGoalForm((prev) => ({ ...prev, description: event.target.value }));
              }}
              placeholder="Replace aging 8TB parity drive to unlock 18TB array expansion."
            />
          </Field>
        </div>

        {!inModal && (
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
            <p
              role={goalFormError ? 'alert' : undefined}
              className="min-h-[1.25rem] text-xs text-status-error"
            >
              {goalFormError ?? ''}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeEditGoal}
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
                <span>{mutating ? 'Saving…' : 'Save goal'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </form>
  );

  const renderDonationForm = (inModal: boolean): JSX.Element => (
    <form
      id={inModal ? createDonationFormId : `${baseId}-donation-edit-${editingDonationId}`}
      onSubmit={(event) => {
        void handleDonationSubmit(event);
      }}
      className={inModal ? undefined : 'mt-3 rounded-card border border-line bg-surface p-4'}
    >
      {!inModal && (
        <div className="mb-3 flex items-center justify-between border-b border-line-subtle pb-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-amber">
            Edit donation link
          </h3>
          <button
            type="button"
            onClick={closeEditDonation}
            aria-label="Close donation form"
            className="tape-deck-btn h-7 px-2 text-micro"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <Field label="Label" htmlFor={donationLabelId}>
          <TextInput
            name="label"
            type="text"
            required
            value={donationForm.label}
            onChange={(event) => {
              setDonationForm((prev) => ({ ...prev, label: event.target.value }));
            }}
            placeholder="Support on Ko-fi"
          />
        </Field>

        <Field label="Provider" htmlFor={donationProviderId}>
          <Select
            name="provider"
            value={donationForm.provider}
            onChange={(event) => {
              const parsed = DonationProviderSchema.safeParse(event.target.value);
              if (parsed.success) {
                setDonationForm((prev) => ({ ...prev, provider: parsed.data }));
              }
            }}
          >
            {DonationProviderSchema.options.map((provider) => (
              <option key={provider} value={provider}>
                {PROVIDER_LABELS[provider]}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Sort order" htmlFor={donationSortId}>
          <TextInput
            name="sortOrder"
            type="number"
            min={0}
            max={9999}
            value={donationForm.sortOrder}
            onChange={(event) => {
              setDonationForm((prev) => ({ ...prev, sortOrder: event.target.value }));
            }}
          />
        </Field>

        <div className="flex items-center gap-2 pt-4">
          <input
            id={donationEnabledId}
            name="enabled"
            type="checkbox"
            checked={donationForm.enabled}
            onChange={(event) => {
              setDonationForm((prev) => ({ ...prev, enabled: event.target.checked }));
            }}
            className="h-4 w-4 shrink-0 rounded-ctl border border-line bg-surface accent-amber"
          />
          <label
            htmlFor={donationEnabledId}
            className="text-xs font-medium text-ink"
          >
            Enabled for users
          </label>
        </div>

        <div className="col-span-full">
          <Field label="Donation URL" htmlFor={donationUrlId}>
            <TextInput
              name="url"
              type="url"
              required
              value={donationForm.url}
              onChange={(event) => {
                setDonationForm((prev) => ({ ...prev, url: event.target.value }));
              }}
              placeholder="https://ko-fi.com/homelobby"
            />
          </Field>
        </div>

        <div className="col-span-full">
          <Field label="Description" htmlFor={donationDescriptionId}>
            <TextArea
              name="description"
              rows={2}
              value={donationForm.description}
              onChange={(event) => {
                setDonationForm((prev) => ({ ...prev, description: event.target.value }));
              }}
              placeholder="One-time contributions toward storage and transcoding upgrades."
            />
          </Field>
        </div>

        {!inModal && (
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
            <p
              role={donationFormError ? 'alert' : undefined}
              className="min-h-[1.25rem] text-xs text-status-error"
            >
              {donationFormError ?? ''}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeEditDonation}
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
                <span>{mutating ? 'Saving…' : 'Save link'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </form>
  );

  const showInitialLoadError =
    !loading && error !== null && goals.length === 0 && donationLinks.length === 0;

  return (
    <div className="space-y-6">
      {showInitialLoadError && (
        <div
          role="alert"
          className="rounded-card border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {/* Upgrade Goals Section */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-ink">
              Upgrade goals
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Configure server hardware goals, funding targets, and completion status.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateGoal}
            disabled={mutating}
            className="tape-deck-btn h-9 px-3 text-xs text-amber disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add goal</span>
          </button>
        </div>

        <div className="rounded-card border border-line bg-card">
          {loading && goals.length === 0 ? (
            <ListSkeleton label="Loading upgrade goals" />
          ) : goals.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-secondary">
              No upgrade goals configured yet. Use Add Goal to create the first milestone.
            </div>
          ) : (
            <ul className="divide-y divide-line-subtle">
              {orderedGoals.map((goal) => {
                const isEditing = editingGoalId === goal.id;
                return (
                  <li
                    key={goal.id}
                    ref={(node) => {
                      if (node) {
                        goalRowRefs.current.set(goal.id, node);
                      } else {
                        goalRowRefs.current.delete(goal.id);
                      }
                    }}
                    className="px-4 py-3"
                  >
                    <div className="flex items-start justify-between gap-2 sm:items-center sm:gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-ink">
                            {goal.title}
                          </span>
                          <span className="rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro uppercase tracking-wider text-amber">
                            {GOAL_STATUS_LABELS[goal.status]}
                          </span>
                          <span className="rounded-ctl border border-line bg-elevated px-1.5 py-0.5 font-mono text-micro text-ink-secondary">
                            {formatDollars(goal.currentCents)} / {formatDollars(goal.targetCents)}
                          </span>
                          <span className="rounded-ctl border border-line bg-surface px-1.5 py-0.5 text-micro text-ink-muted">
                            P{goal.priority}
                          </span>
                        </div>
                        {goal.description && (
                          <p className="mt-1 truncate text-xs text-ink-secondary">
                            {goal.description}
                          </p>
                        )}
                      </div>

                      <ToolTray className="shrink-0">
                        <ToolButton
                          icon={<Pencil className="h-3.5 w-3.5" />}
                          label="Edit"
                          ariaLabel={`Edit ${goal.title}`}
                          ariaExpanded={isEditing}
                          ariaControls={isEditing ? `${baseId}-goal-edit-${goal.id}` : undefined}
                          variant={isEditing ? 'accent' : 'default'}
                          disabled={mutating}
                          onClick={() => toggleEditGoal(goal)}
                        />
                        <ToolButton
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          label="Delete"
                          ariaLabel={`Delete ${goal.title}`}
                          variant="danger"
                          disabled={mutating}
                          onClick={() => setDeleteTarget({ kind: 'goal', item: goal })}
                        />
                      </ToolTray>
                    </div>
                    {isEditing ? renderGoalForm(false) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Donation Links Section */}
      <section className="space-y-3 border-t border-line-subtle pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-ink">
              Donation links
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Manage external support channels displayed on the Server Upgrades page.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateDonation}
            disabled={mutating}
            className="tape-deck-btn h-9 px-3 text-xs text-amber disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add donation link</span>
          </button>
        </div>

        <div className="rounded-card border border-line bg-card">
          {loading && donationLinks.length === 0 ? (
            <ListSkeleton label="Loading donation links" />
          ) : donationLinks.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-secondary">
              No donation links configured yet. Use Add Donation Link to create the first entry.
            </div>
          ) : (
            <ul className="divide-y divide-line-subtle">
              {orderedDonationLinks.map((link) => {
                const isEditing = editingDonationId === link.id;
                return (
                  <li
                    key={link.id}
                    ref={(node) => {
                      if (node) {
                        donationRowRefs.current.set(link.id, node);
                      } else {
                        donationRowRefs.current.delete(link.id);
                      }
                    }}
                    className="px-4 py-3"
                  >
                    <div className="flex items-start justify-between gap-2 sm:items-center sm:gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-ink">
                            {link.label}
                          </span>
                          <span className="rounded-ctl border border-line bg-elevated px-1.5 py-0.5 text-micro uppercase tracking-wider text-ink-secondary">
                            {PROVIDER_LABELS[link.provider]}
                          </span>
                          <span
                            className={`rounded-ctl border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${
                              link.enabled
                                ? 'border-status-success/40 bg-status-success/10 text-status-success'
                                : 'border-line bg-surface text-ink-muted'
                            }`}
                          >
                            {link.enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-ink-secondary" title={link.url}>
                          {link.url}
                        </p>
                      </div>

                      <ToolTray className="shrink-0">
                        <ToolButton
                          icon={<Pencil className="h-3.5 w-3.5" />}
                          label="Edit"
                          ariaLabel={`Edit ${link.label}`}
                          ariaExpanded={isEditing}
                          ariaControls={isEditing ? `${baseId}-donation-edit-${link.id}` : undefined}
                          variant={isEditing ? 'accent' : 'default'}
                          disabled={mutating}
                          onClick={() => toggleEditDonation(link)}
                        />
                        <ToolButton
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          label="Delete"
                          ariaLabel={`Delete ${link.label}`}
                          variant="danger"
                          disabled={mutating}
                          onClick={() => setDeleteTarget({ kind: 'donation', item: link })}
                        />
                      </ToolTray>
                    </div>
                    {isEditing ? renderDonationForm(false) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <Modal
        open={creatingGoal}
        onClose={closeCreateGoalModal}
        title="New upgrade goal"
        size="lg"
        dismissible={!mutating}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p
              role={goalFormError ? 'alert' : undefined}
              className="min-h-[1.25rem] text-xs text-status-error"
            >
              {goalFormError ?? ''}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeCreateGoalModal}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
              <button
                type="submit"
                form={createGoalFormId}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs text-amber"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{mutating ? 'Saving…' : 'Save goal'}</span>
              </button>
            </div>
          </div>
        }
      >
        {renderGoalForm(true)}
      </Modal>

      <Modal
        open={creatingDonation}
        onClose={closeCreateDonationModal}
        title="New donation link"
        size="lg"
        dismissible={!mutating}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p
              role={donationFormError ? 'alert' : undefined}
              className="min-h-[1.25rem] text-xs text-status-error"
            >
              {donationFormError ?? ''}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeCreateDonationModal}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
              <button
                type="submit"
                form={createDonationFormId}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs text-amber"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{mutating ? 'Saving…' : 'Save link'}</span>
              </button>
            </div>
          </div>
        }
      >
        {renderDonationForm(true)}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget?.kind === 'donation' ? 'Delete donation link' : 'Delete upgrade goal'}
        message={
          deleteTarget
            ? `Are you sure you want to remove ${
                deleteTarget.kind === 'goal' ? deleteTarget.item.title : deleteTarget.item.label
              }? This action cannot be undone.`
            : ''
        }
        confirmLabel={mutating ? 'Deleting…' : 'Delete'}
        busy={mutating}
        onConfirm={() => {
          void confirmDelete();
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
