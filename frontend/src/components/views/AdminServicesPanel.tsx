import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Pencil, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
import {
  APP_LINK_PLATFORMS,
  MAX_APP_LINKS,
  ServiceCategorySchema,
  appLinkOwnHost,
  launchLinkVisibleToUsers,
  validateAppLinkUrl,
  ServiceIconSchema,
  ServiceVisibilitySchema,
  type AdminServiceItem,
  type AppLinkPlatform,
  type CreateServiceRequest,
  type EnvServiceSyncResponse,
  type FeatureAccessUser,
  type LaunchLinkVisibility,
  type ServiceCategory,
  type ServiceAppLink,
  type ServiceExtraLink,
  type ServiceIcon,
  type ServiceVisibility,
  type UpdateServiceRequest,
} from '@homelobby/shared';
import {
  ConfirmDialog,
  Field,
  Modal,
  Select,
  StatusChip,
  TextArea,
  TextInput,
  ToggleRow,
  ToolButton,
  ToolTray,
  fieldLabelClass,
  useToast,
} from '../ui';
import { compareByOrderAndId, keepInView, orderWithFrozenIds } from '../../lib';
import { fetchFeatureAccess } from '../../services/featuresApi';
import { LAN_ONLY_HINT } from './ServiceCard';
import { LAUNCH_LINK_OPTIONS, launchLinkPreviewText } from './launchLinkPreview';

export interface AdminServicesPanelProps {
  readonly services: AdminServiceItem[];
  readonly loading: boolean;
  readonly mutating: boolean;
  readonly error: string | null;
  readonly onCreate: (input: CreateServiceRequest) => Promise<AdminServiceItem>;
  readonly onUpdate: (id: number, input: UpdateServiceRequest) => Promise<AdminServiceItem>;
  readonly onDelete: (id: number) => Promise<void>;
  readonly onSyncFromEnv?: () => Promise<EnvServiceSyncResponse>;
  /** Subject-keyed user list for the allowlist picker; defaults to the feature-access directory. */
  readonly loadUsers?: () => Promise<FeatureAccessUser[]>;
}

interface ExtraLinkDraft {
  label: string;
  url: string;
}

interface AppLinkDraft {
  platform: AppLinkPlatform;
  label: string;
  url: string;
}

const APP_LINK_PLATFORM_LABELS: Record<AppLinkPlatform, string> = {
  ios: 'iOS',
  android: 'Android',
  desktop: 'Desktop',
  any: 'Any device',
};

interface FormState {
  name: string;
  slug: string;
  categories: ServiceCategory[];
  icon: ServiceIcon;
  visibility: ServiceVisibility;
  sortOrder: string;
  enabled: boolean;
  description: string;
  launchUrl: string;
  launchLinkVisibility: LaunchLinkVisibility;
  actionLabel: string;
  extraLinks: ExtraLinkDraft[];
  appLinks: AppLinkDraft[];
  healthProbeUrl: string;
  allowedSubjects: string[];
}

const DEFAULT_FORM_STATE: FormState = {
  name: '',
  slug: '',
  categories: ['media'],
  icon: 'globe',
  visibility: 'all_users',
  sortOrder: '100',
  enabled: true,
  description: '',
  launchUrl: '',
  launchLinkVisibility: 'auto',
  actionLabel: 'Open',
  extraLinks: [],
  appLinks: [],
  healthProbeUrl: '',
  allowedSubjects: [],
};

const MAX_EXTRA_LINKS = 6;

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  media: 'Media',
  music: 'Music',
  requests: 'Requests',
  books: 'Books',
  audiobooks: 'Audiobooks',
  utilities: 'Utilities',
  other: 'Other',
};

const VISIBILITY_LABELS: Record<ServiceVisibility, string> = {
  all_users: 'All users',
  admin_only: 'Admin only',
  allowlist: 'Allowlist',
};

const ICON_LABELS: Record<ServiceIcon, string> = {
  tv: 'TV',
  music: 'Music',
  film: 'Film',
  book: 'Book',
  headphones: 'Audiobook',
  search: 'Search',
  server: 'Server',
  globe: 'Globe',
  radio: 'Radio',
  sparkles: 'Sparkles',
};

function compareAdminServices(a: AdminServiceItem, b: AdminServiceItem): number {
  return compareByOrderAndId(a.sortOrder, b.sortOrder, a.id, b.id);
}

function slugifyName(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function formStateFromService(service: AdminServiceItem): FormState {
  return {
    name: service.name,
    slug: service.slug,
    categories: service.categories.length > 0 ? [...service.categories] : [service.category],
    icon: service.icon,
    visibility: service.visibility,
    sortOrder: String(service.sortOrder),
    enabled: service.enabled,
    description: service.description,
    launchUrl: service.launchUrl,
    launchLinkVisibility: service.launchLinkVisibility,
    actionLabel: service.actionLabel || 'Open',
    extraLinks: service.extraLinks.map((link) => ({ label: link.label, url: link.url })),
    appLinks: service.appLinks.map((link) => ({ platform: link.platform, label: link.label, url: link.url })),
    healthProbeUrl: service.healthProbeUrl ?? '',
    allowedSubjects: [...service.allowedSubjects],
  };
}

function ServicesSkeleton(): JSX.Element {
  return (
    <ul aria-label="Loading services" aria-busy="true" className="divide-y divide-line-subtle">
      {[0, 1, 2].map((idx) => (
        <li key={idx} className="px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-1 flex-wrap items-center gap-1.5">
              <div className="h-4 w-32 animate-pulse rounded-ctl bg-elevated" />
              <div className="h-4 w-20 animate-pulse rounded-ctl bg-elevated" />
              <div className="h-4 w-16 animate-pulse rounded-ctl bg-elevated" />
            </div>
            <div className="flex gap-1.5">
              <div className="h-7 w-9 animate-pulse rounded-ctl bg-elevated sm:w-16" />
              <div className="h-7 w-9 animate-pulse rounded-ctl bg-elevated sm:w-16" />
            </div>
          </div>
          <div className="mt-2 h-3.5 w-56 animate-pulse rounded-ctl bg-elevated" />
        </li>
      ))}
    </ul>
  );
}

export function AdminServicesPanel({
  services,
  loading,
  mutating,
  error,
  onCreate,
  onUpdate,
  onDelete,
  onSyncFromEnv,
  loadUsers = fetchFeatureAccess,
}: AdminServicesPanelProps): JSX.Element {
  const toast = useToast();
  const [creating, setCreating] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [frozenIds, setFrozenIds] = useState<readonly number[] | null>(null);
  const [slugTouched, setSlugTouched] = useState<boolean>(false);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM_STATE);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminServiceItem | null>(null);
  const rowRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  const [directoryUsers, setDirectoryUsers] = useState<FeatureAccessUser[] | null>(null);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const formOpen = creating || editingId !== null;
  const needsDirectory = formOpen && form.visibility === 'allowlist';
  useEffect(() => {
    if (!needsDirectory || directoryUsers !== null) {
      return;
    }
    let cancelled = false;
    loadUsers()
      .then((users) => {
        if (!cancelled) {
          setDirectoryUsers(users);
          setDirectoryError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDirectoryError(err instanceof Error ? err.message : 'Unable to load users');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [needsDirectory, directoryUsers, loadUsers]);

  const orderedServices = useMemo(
    () => orderWithFrozenIds(services, frozenIds, compareAdminServices),
    [services, frozenIds],
  );

  const toggleSubject = (subject: string): void => {
    setForm((prev) => ({
      ...prev,
      allowedSubjects: prev.allowedSubjects.includes(subject)
        ? prev.allowedSubjects.filter((item) => item !== subject)
        : [...prev.allowedSubjects, subject],
    }));
  };

  const baseId = useId();
  const createFormId = `${baseId}-service-create`;
  const nameId = `${baseId}-name`;
  const slugId = `${baseId}-slug`;
  const iconId = `${baseId}-icon`;
  const visibilityId = `${baseId}-visibility`;
  const sortOrderId = `${baseId}-sort-order`;
  const enabledId = `${baseId}-enabled`;
  const descriptionId = `${baseId}-description`;
  const launchUrlId = `${baseId}-launch-url`;
  const launchVisibilityId = `${baseId}-launch-visibility`;
  const launchPreviewId = `${baseId}-launch-visibility-preview`;
  const actionLabelId = `${baseId}-action-label`;
  const healthProbeUrlId = `${baseId}-health-probe-url`;
  const allowedUsersId = `${baseId}-allowed-users`;

  const resetFormState = (): void => {
    setSlugTouched(false);
    setForm(DEFAULT_FORM_STATE);
    setFormError(null);
  };

  const openCreateForm = (): void => {
    setEditingId(null);
    setFrozenIds(null);
    resetFormState();
    setCreating(true);
  };

  const closeCreateModal = (): void => {
    if (mutating) return;
    setCreating(false);
    resetFormState();
  };

  const closeEditForm = (): void => {
    const rowEl = editingId !== null ? (rowRefs.current.get(editingId) ?? null) : null;
    keepInView(rowEl, () => {
      setEditingId(null);
      setFrozenIds(null);
      resetFormState();
    });
  };

  const toggleEditForm = (service: AdminServiceItem): void => {
    if (editingId === service.id) {
      closeEditForm();
      return;
    }
    const rowEl = rowRefs.current.get(service.id) ?? null;
    keepInView(rowEl, () => {
      setCreating(false);
      setFrozenIds((prev) => prev ?? orderedServices.map((item) => item.id));
      setEditingId(service.id);
      setSlugTouched(true);
      setForm(formStateFromService(service));
      setFormError(null);
    });
  };

  const toggleCategory = (cat: ServiceCategory): void => {
    setForm((prev) => {
      const exists = prev.categories.includes(cat);
      if (exists) {
        if (prev.categories.length <= 1) {
          return prev;
        }
        return { ...prev, categories: prev.categories.filter((item) => item !== cat) };
      }
      return { ...prev, categories: [...prev.categories, cat] };
    });
  };

  const addExtraLink = (): void => {
    setForm((prev) => {
      if (prev.extraLinks.length >= MAX_EXTRA_LINKS) {
        return prev;
      }
      return { ...prev, extraLinks: [...prev.extraLinks, { label: '', url: '' }] };
    });
  };

  const updateExtraLink = (index: number, field: keyof ExtraLinkDraft, value: string): void => {
    setForm((prev) => ({
      ...prev,
      extraLinks: prev.extraLinks.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item,
      ),
    }));
  };

  const removeExtraLink = (index: number): void => {
    setForm((prev) => ({
      ...prev,
      extraLinks: prev.extraLinks.filter((_, idx) => idx !== index),
    }));
  };

  const addAppLink = (): void => {
    setForm((prev) => {
      if (prev.appLinks.length >= MAX_APP_LINKS) {
        return prev;
      }
      return { ...prev, appLinks: [...prev.appLinks, { platform: 'any', label: '', url: '' }] };
    });
  };

  const updateAppLink = (index: number, patch: Partial<AppLinkDraft>): void => {
    setForm((prev) => ({
      ...prev,
      appLinks: prev.appLinks.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    }));
  };

  const removeAppLink = (index: number): void => {
    setForm((prev) => ({
      ...prev,
      appLinks: prev.appLinks.filter((_, idx) => idx !== index),
    }));
  };

  const appLinkOwner = appLinkOwnHost(form.launchUrl.trim());
  const appLinkError = (draft: AppLinkDraft): string | null => {
    const url = draft.url.trim();
    if (url.length === 0) {
      return null;
    }
    const result = validateAppLinkUrl(url, appLinkOwner);
    return result.ok ? null : (result.reason ?? 'Invalid app link URL');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setFormError(null);

    if (form.categories.length === 0) {
      setFormError('Select at least one category.');
      return;
    }

    const extraLinks: ServiceExtraLink[] = [];
    for (const draft of form.extraLinks) {
      const label = draft.label.trim();
      const url = draft.url.trim();
      if (label.length === 0 && url.length === 0) {
        continue;
      }
      if (label.length === 0 || url.length === 0) {
        setFormError('Each extra link must include both a label and a URL.');
        return;
      }
      extraLinks.push({ label, url });
    }

    const appLinks: ServiceAppLink[] = [];
    for (const draft of form.appLinks) {
      const label = draft.label.trim();
      const url = draft.url.trim();
      if (label.length === 0 && url.length === 0) {
        continue;
      }
      if (label.length === 0 || url.length === 0) {
        setFormError('Each app link must include both a label and a URL.');
        return;
      }
      const reason = appLinkError(draft);
      if (reason !== null) {
        setFormError(`App link "${label}": ${reason}`);
        return;
      }
      appLinks.push({ platform: draft.platform, label, url });
    }

    const parsedSortOrder = Number.parseInt(form.sortOrder, 10);
    const sortOrder = Number.isNaN(parsedSortOrder) ? 100 : parsedSortOrder;
    const trimmedProbe = form.healthProbeUrl.trim();
    const trimmedActionLabel = form.actionLabel.trim() || 'Open';
    const primaryCategory = form.categories[0] ?? 'other';
    const allowedSubjects = form.visibility === 'allowlist' ? [...form.allowedSubjects] : [];

    const payload: CreateServiceRequest = {
      name: form.name.trim(),
      slug: form.slug.trim(),
      description: form.description.trim(),
      category: primaryCategory,
      categories: form.categories,
      icon: form.icon,
      visibility: form.visibility,
      sortOrder,
      enabled: form.enabled,
      launchUrl: form.launchUrl.trim(),
      launchLinkVisibility: form.launchLinkVisibility,
      actionLabel: trimmedActionLabel,
      extraLinks,
      appLinks,
      healthProbeUrl: trimmedProbe.length > 0 ? trimmedProbe : null,
      allowedSubjects,
    };

    try {
      if (editingId === null) {
        await onCreate(payload);
        toast.success('Service created');
        setCreating(false);
        resetFormState();
      } else {
        await onUpdate(editingId, payload);
        toast.success('Service saved');
        closeEditForm();
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to save service.');
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) {
      return;
    }
    const target = deleteTarget;
    try {
      await onDelete(target.id);
      toast.success(`Removed ${target.name}`);
      if (editingId === target.id) {
        setEditingId(null);
        setFrozenIds(null);
        resetFormState();
      }
      setDeleteTarget(null);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete service.');
      setDeleteTarget(null);
    }
  };

  const handleSyncFromEnv = async (): Promise<void> => {
    if (!onSyncFromEnv) {
      return;
    }
    try {
      const result = await onSyncFromEnv();
      const count = result.created.length;
      if (count === 0) {
        toast.info('All configured environment services are already added');
      } else {
        toast.success(`Added ${count} ${count === 1 ? 'service' : 'services'} from environment`);
      }
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to sync services from environment.',
      );
    }
  };

  const renderFormFields = (inModal: boolean): JSX.Element => (
    <form
      id={inModal ? createFormId : `${baseId}-service-edit-${editingId}`}
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className={inModal ? undefined : 'mt-3 rounded-card border border-line bg-surface p-4'}
    >
      {!inModal && (
        <div className="mb-3 flex items-center justify-between border-b border-line-subtle pb-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-amber">
            Edit service
          </h3>
          <button
            type="button"
            onClick={closeEditForm}
            aria-label="Close form"
            className="tape-deck-btn h-8 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <Field label="Name" htmlFor={nameId}>
          <TextInput
            name="name"
            type="text"
            required
            maxLength={80}
            value={form.name}
            onChange={(event) => {
              const nextName = event.target.value;
              setForm((prev) => ({
                ...prev,
                name: nextName,
                slug: !slugTouched && editingId === null ? slugifyName(nextName) : prev.slug,
              }));
            }}
            placeholder="Plex Media Server"
          />
        </Field>

        <Field label="Slug" htmlFor={slugId}>
          <TextInput
            name="slug"
            type="text"
            required
            maxLength={64}
            pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
            value={form.slug}
            onChange={(event) => {
              setSlugTouched(true);
              setForm((prev) => ({ ...prev, slug: event.target.value }));
            }}
            placeholder="plex-media-server"
          />
        </Field>

        <fieldset className="col-span-full">
          <legend className={fieldLabelClass}>Categories (Select One or More)</legend>
          <div className="tape-transport-bay flex flex-wrap items-center gap-1.5">
            {ServiceCategorySchema.options.map((option) => {
              const selected = form.categories.includes(option);
              const checkboxId = `${baseId}-cat-${option}`;
              return (
                <label
                  key={option}
                  htmlFor={checkboxId}
                  data-active={selected}
                  className="tape-deck-btn h-8 cursor-pointer px-2.5 text-micro"
                >
                  {selected && <span className="tape-deck-indicator" aria-hidden="true" />}
                  <input
                    id={checkboxId}
                    name="categories"
                    type="checkbox"
                    value={option}
                    checked={selected}
                    onChange={() => toggleCategory(option)}
                    className="sr-only"
                  />
                  <span>{CATEGORY_LABELS[option]}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <Field label="Icon" htmlFor={iconId}>
          <Select
            name="icon"
            value={form.icon}
            onChange={(event) => {
              const parsed = ServiceIconSchema.safeParse(event.target.value);
              if (parsed.success) {
                setForm((prev) => ({ ...prev, icon: parsed.data }));
              }
            }}
          >
            {ServiceIconSchema.options.map((option) => (
              <option key={option} value={option}>
                {ICON_LABELS[option]}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Visibility" htmlFor={visibilityId}>
          <Select
            name="visibility"
            value={form.visibility}
            onChange={(event) => {
              const parsed = ServiceVisibilitySchema.safeParse(event.target.value);
              if (parsed.success) {
                setForm((prev) => ({ ...prev, visibility: parsed.data }));
              }
            }}
          >
            {ServiceVisibilitySchema.options.map((option) => (
              <option key={option} value={option}>
                {VISIBILITY_LABELS[option]}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Sort order" htmlFor={sortOrderId}>
          <TextInput
            name="sortOrder"
            type="number"
            min={0}
            max={9999}
            value={form.sortOrder}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, sortOrder: event.target.value }));
            }}
          />
        </Field>

        <div className="pt-2">
          <ToggleRow
            id={enabledId}
            name="enabled"
            variant="inline"
            label="Enabled on Launchpad"
            checked={form.enabled}
            onChange={(enabled) => {
              setForm((prev) => ({ ...prev, enabled }));
            }}
          />
        </div>

        <div className="col-span-full">
          <Field label="Description" htmlFor={descriptionId}>
            <TextArea
              name="description"
              rows={2}
              maxLength={240}
              value={form.description}
              onChange={(event) => {
                setForm((prev) => ({ ...prev, description: event.target.value }));
              }}
              placeholder="Stream movies, shows, and live TV"
            />
          </Field>
        </div>

        <div className="lg:col-span-1 2xl:col-span-2">
          <Field label="Launch URL" htmlFor={launchUrlId}>
            <TextInput
              name="launchUrl"
              type="url"
              required
              value={form.launchUrl}
              onChange={(event) => {
                setForm((prev) => ({ ...prev, launchUrl: event.target.value }));
              }}
              placeholder="https://plex.example.com"
            />
          </Field>

          <label htmlFor={launchVisibilityId} className={`${fieldLabelClass} mt-3`}>
            Link for users
          </label>
          <Select
            id={launchVisibilityId}
            name="launchLinkVisibility"
            value={form.launchLinkVisibility}
            aria-describedby={launchPreviewId}
            onChange={(event) => {
              const next = LAUNCH_LINK_OPTIONS.find((option) => option.value === event.target.value);
              if (next) {
                setForm((prev) => ({ ...prev, launchLinkVisibility: next.value }));
              }
            }}
          >
            {LAUNCH_LINK_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <p id={launchPreviewId} className="mt-1 text-xs text-ink-muted">
            {launchLinkPreviewText(form.launchLinkVisibility, form.launchUrl)}
          </p>
        </div>

        <Field label="Primary button label" htmlFor={actionLabelId}>
          <TextInput
            name="actionLabel"
            type="text"
            maxLength={32}
            value={form.actionLabel}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, actionLabel: event.target.value }));
            }}
            placeholder="Open (or Get the App)"
          />
        </Field>

        <div className="col-span-full space-y-2 rounded-card border border-line-subtle bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="block text-micro font-semibold uppercase tracking-wider text-ink-secondary">
                Extra Links (Optional)
              </span>
              <span className="text-micro text-ink-muted">
                Add secondary buttons like Get the App, iOS, Android, or Docs.
              </span>
            </div>
            <button
              type="button"
              onClick={addExtraLink}
              disabled={form.extraLinks.length >= MAX_EXTRA_LINKS}
              className="tape-deck-btn h-8 px-2.5 text-micro text-amber disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add link</span>
            </button>
          </div>

          {form.extraLinks.length > 0 && (
            <div className="space-y-2 pt-1">
              {form.extraLinks.map((draft, index) => {
                const linkLabelId = `${baseId}-extra-label-${index}`;
                const linkUrlId = `${baseId}-extra-url-${index}`;
                return (
                  <div
                    key={index}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]"
                  >
                    <div>
                      <label htmlFor={linkLabelId} className="sr-only">
                        Extra link {index + 1} label
                      </label>
                      <TextInput
                        id={linkLabelId}
                        name={`extraLinks[${index}].label`}
                        type="text"
                        maxLength={32}
                        value={draft.label}
                        onChange={(event) => updateExtraLink(index, 'label', event.target.value)}
                        placeholder="Get the App"
                      />
                    </div>
                    <div>
                      <label htmlFor={linkUrlId} className="sr-only">
                        Extra link {index + 1} URL
                      </label>
                      <TextInput
                        id={linkUrlId}
                        name={`extraLinks[${index}].url`}
                        type="url"
                        value={draft.url}
                        onChange={(event) => updateExtraLink(index, 'url', event.target.value)}
                        placeholder="https://www.plex.tv/media-server-downloads/#plex-app"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => removeExtraLink(index)}
                      aria-label={`Remove extra link ${index + 1}`}
                      className="tape-deck-btn h-9 px-2.5 text-xs text-status-error"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="col-span-full space-y-2 rounded-card border border-line-subtle bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="block text-micro font-semibold uppercase tracking-wider text-ink-secondary">
                App Links (Optional)
              </span>
              <span className="text-micro text-ink-muted">
                Open a native app (plex://, jellyfin://) or an app-store link, shown by device.
              </span>
            </div>
            <button
              type="button"
              onClick={addAppLink}
              disabled={form.appLinks.length >= MAX_APP_LINKS}
              className="tape-deck-btn h-8 px-2.5 text-micro text-amber disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add app link</span>
            </button>
          </div>

          {form.appLinks.length > 0 && (
            <div className="space-y-2 pt-1">
              {form.appLinks.map((draft, index) => {
                const platformId = `${baseId}-app-platform-${index}`;
                const labelId = `${baseId}-app-label-${index}`;
                const urlId = `${baseId}-app-url-${index}`;
                const errorId = `${baseId}-app-error-${index}`;
                const urlError = appLinkError(draft);
                return (
                  <div key={index} className="space-y-1">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,2fr)_auto]">
                      <div>
                        <label htmlFor={platformId} className="sr-only">
                          App link {index + 1} platform
                        </label>
                        <Select
                          id={platformId}
                          name={`appLinks[${index}].platform`}
                          value={draft.platform}
                          onChange={(event) =>
                            updateAppLink(index, {
                              platform: event.target.value as AppLinkPlatform,
                            })
                          }
                        >
                          {APP_LINK_PLATFORMS.map((platform) => (
                            <option key={platform} value={platform}>
                              {APP_LINK_PLATFORM_LABELS[platform]}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <label htmlFor={labelId} className="sr-only">
                          App link {index + 1} label
                        </label>
                        <TextInput
                          id={labelId}
                          name={`appLinks[${index}].label`}
                          type="text"
                          maxLength={32}
                          value={draft.label}
                          onChange={(event) => updateAppLink(index, { label: event.target.value })}
                          placeholder="Open in Plex"
                        />
                      </div>
                      <div>
                        <label htmlFor={urlId} className="sr-only">
                          App link {index + 1} URL
                        </label>
                        <TextInput
                          id={urlId}
                          name={`appLinks[${index}].url`}
                          type="text"
                          value={draft.url}
                          onChange={(event) => updateAppLink(index, { url: event.target.value })}
                          aria-invalid={urlError !== null}
                          aria-describedby={urlError !== null ? errorId : undefined}
                          placeholder="plex://"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeAppLink(index)}
                        aria-label={`Remove app link ${index + 1}`}
                        className="tape-deck-btn h-9 px-2.5 text-xs text-status-error"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <p
                      id={urlError !== null ? errorId : undefined}
                      role={urlError !== null ? 'alert' : undefined}
                      className="min-h-[1.25rem] text-micro text-status-error"
                    >
                      {urlError ?? ''}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="col-span-full">
          <Field label="Health Probe URL (Optional)" htmlFor={healthProbeUrlId}>
            <TextInput
              name="healthProbeUrl"
              type="url"
              value={form.healthProbeUrl}
              onChange={(event) => {
                setForm((prev) => ({ ...prev, healthProbeUrl: event.target.value }));
              }}
              placeholder="https://plex.example.com/identity"
            />
          </Field>
        </div>

        {form.visibility === 'allowlist' && (
          <fieldset className="col-span-full" aria-describedby={`${allowedUsersId}-hint`}>
            <legend className={fieldLabelClass}>Allowed users</legend>
            <p id={`${allowedUsersId}-hint`} className="mb-2 text-xs text-ink-secondary">
              Anyone who signs in as one of these accounts, through Plex, Jellyfin, or your identity provider.
              Admins always have access.
            </p>
            {directoryError ? (
              <p role="alert" className="mb-2 text-xs text-status-error">
                {directoryError}
              </p>
            ) : null}
            {(() => {
              if (directoryUsers === null && directoryError === null) {
                return (
                  <div
                    aria-label="Loading users"
                    aria-busy="true"
                    className="h-40 space-y-1.5 overflow-hidden"
                  >
                    {[0, 1, 2, 3].map((idx) => (
                      <div
                        key={idx}
                        className="h-8 animate-pulse rounded-card border border-line-subtle bg-card"
                      />
                    ))}
                  </div>
                );
              }
              const known = new Set((directoryUsers ?? []).map((user) => user.subject));
              const rows = [
                ...(directoryUsers ?? []).map((user) => ({
                  subject: user.subject,
                  label: user.username,
                  provider: user.provider,
                })),
                // Allowed subjects that are not in the directory yet stay visible so saving never drops them.
                ...form.allowedSubjects
                  .filter((subject) => !known.has(subject))
                  .map((subject) => ({ subject, label: subject, provider: subject.split(':')[0] ?? '' })),
              ];
              if (rows.length === 0) {
                return <p className="text-xs text-ink-secondary">No users found yet.</p>;
              }
              return (
                <ul className="max-h-56 min-h-[10rem] space-y-1 overflow-y-auto">
                  {rows.map((row) => {
                    const checkboxId = `${allowedUsersId}-${row.subject}`;
                    return (
                      <li key={row.subject}>
                        <label
                          htmlFor={checkboxId}
                          className="flex cursor-pointer items-center gap-2 rounded-card border border-line-subtle px-2 py-1.5 text-xs"
                        >
                          <input
                            id={checkboxId}
                            name="allowedSubjects"
                            type="checkbox"
                            value={row.subject}
                            checked={form.allowedSubjects.includes(row.subject)}
                            onChange={() => toggleSubject(row.subject)}
                            className="h-4 w-4 shrink-0 accent-amber"
                          />
                          <span className="min-w-0 flex-1 truncate">{row.label}</span>
                          <span className="font-mono text-micro uppercase text-ink-secondary">{row.provider}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              );
            })()}
          </fieldset>
        )}

        {!inModal && (
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
            <p
              role={formError ? 'alert' : undefined}
              className="min-h-[1.25rem] text-xs text-status-error"
            >
              {formError ?? ''}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeEditForm}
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
                <span>{mutating ? 'Saving…' : 'Save service'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </form>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-ink">
            Launchpad cards
          </h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Configure launchpad links, visibility rules, and optional health probe URLs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSyncFromEnv && (
            <button
              type="button"
              disabled={mutating}
              onClick={() => {
                void handleSyncFromEnv();
              }}
              className="tape-deck-btn h-9 px-3 text-xs disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-amber ${mutating ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Sync from Env</span>
            </button>
          )}
          <button
            type="button"
            disabled={mutating}
            onClick={openCreateForm}
            className="tape-deck-btn h-9 px-3 text-xs text-amber disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add service</span>
          </button>
        </div>
      </div>

      <div className="rounded-card border border-line bg-card">
        {loading && services.length === 0 ? (
          <ServicesSkeleton />
        ) : services.length === 0 && error ? (
          <div
            role="alert"
            className="m-4 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </div>
        ) : services.length === 0 ? (
          <div className="p-6 text-center text-xs text-ink-secondary">
            No services configured yet. Use Add Service to create the first entry.
          </div>
        ) : (
          <ul className="divide-y divide-line-subtle">
            {orderedServices.map((service) => {
              const isEditing = editingId === service.id;
              return (
                <li
                  key={service.id}
                  ref={(node) => {
                    if (node) {
                      rowRefs.current.set(service.id, node);
                    } else {
                      rowRefs.current.delete(service.id);
                    }
                  }}
                  className="px-4 py-3"
                >
                  <div className="flex items-start justify-between gap-2 sm:items-center sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-sm font-semibold text-ink">
                          {service.name}
                        </span>
                        <span className="rounded-ctl border border-line bg-elevated px-1.5 py-0.5 font-mono text-micro text-ink-secondary">
                          {service.slug}
                        </span>
                        {service.categories.map((cat) => (
                          <span
                            key={cat}
                            className="rounded-ctl border border-line bg-surface px-1.5 py-0.5 text-micro uppercase tracking-wider text-ink-secondary"
                          >
                            {CATEGORY_LABELS[cat]}
                          </span>
                        ))}
                        {service.extraLinks.length > 0 && (
                          <span className="rounded-ctl border border-line bg-surface px-1.5 py-0.5 text-micro uppercase tracking-wider text-ink-secondary">
                            +{service.extraLinks.length}{' '}
                            {service.extraLinks.length === 1 ? 'Link' : 'Links'}
                          </span>
                        )}
                        <span className="rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro uppercase tracking-wider text-amber">
                          {VISIBILITY_LABELS[service.visibility]}
                        </span>
                        <span
                          className={`rounded-ctl border px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider ${
                            service.enabled
                              ? 'border-status-success/40 bg-status-success/10 text-status-success'
                              : 'border-line bg-surface text-ink-muted'
                          }`}
                        >
                          {service.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                    </div>

                    <ToolTray className="shrink-0">
                      <ToolButton
                        icon={<Pencil className="h-3.5 w-3.5" />}
                        label="Edit"
                        ariaLabel={`Edit ${service.name}`}
                        ariaExpanded={isEditing}
                        ariaControls={isEditing ? `${baseId}-service-edit-${service.id}` : undefined}
                        variant={isEditing ? 'accent' : 'default'}
                        disabled={mutating}
                        onClick={() => toggleEditForm(service)}
                      />
                      <ToolButton
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        label="Delete"
                        ariaLabel={`Delete ${service.name}`}
                        variant="danger"
                        disabled={mutating}
                        onClick={() => setDeleteTarget(service)}
                      />
                    </ToolTray>
                  </div>

                  <div className="mt-1 flex min-w-0 items-center gap-1.5">
                    <p
                      className="min-w-0 flex-1 truncate text-xs text-ink-secondary"
                      title={service.launchUrl}
                    >
                      {service.launchUrl}
                    </p>
                    {launchLinkVisibleToUsers(service.launchLinkVisibility, service.launchUrl) ? null : (
                      <StatusChip
                        tone="neutral"
                        label="LAN only"
                        title={LAN_ONLY_HINT}
                        ariaLabel={LAN_ONLY_HINT}
                      />
                    )}
                  </div>

                  {isEditing ? renderFormFields(false) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Modal
        open={creating}
        onClose={closeCreateModal}
        title="New service"
        size="lg"
        dismissible={!mutating}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p
              role={formError ? 'alert' : undefined}
              className="min-h-[1.25rem] text-xs text-status-error"
            >
              {formError ?? ''}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeCreateModal}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
              <button
                type="submit"
                form={createFormId}
                disabled={mutating}
                className="tape-deck-btn h-9 px-4 text-xs text-amber"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{mutating ? 'Saving…' : 'Save service'}</span>
              </button>
            </div>
          </div>
        }
      >
        {renderFormFields(true)}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete service"
        message={
          deleteTarget
            ? `Are you sure you want to remove ${deleteTarget.name} (${deleteTarget.slug}) from the launchpad? This action cannot be undone.`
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
