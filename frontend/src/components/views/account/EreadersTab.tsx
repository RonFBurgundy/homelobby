import { useId, useRef, useState } from 'react';
import {
  CreateEreaderDeviceRequestSchema,
  type CreateEreaderDeviceRequest,
  type EreaderDevice,
  type UpdateEreaderDeviceRequest,
} from '@homelobby/shared';
import { BookOpen, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { keepInView } from '../../../lib';
import {
  ConfirmButton,
  Field,
  SettingsCard,
  TextInput,
  ToggleRow,
  ToolButton,
  ToolTray,
  useToast,
} from '../../ui';

export interface EreadersTabProps {
  readonly devices: readonly EreaderDevice[];
  readonly smtpConfigured: boolean;
  readonly saving: boolean;
  readonly onAddDevice: (input: CreateEreaderDeviceRequest) => Promise<boolean>;
  readonly onUpdateDevice?: (id: number, input: UpdateEreaderDeviceRequest) => Promise<boolean>;
  readonly onRemoveDevice: (id: number) => Promise<boolean>;
  readonly onOpenGuides?: () => void;
  readonly initialEditingId?: number | null;
}

function validateEreaderForm(
  label: string,
  email: string,
  isDefault: boolean,
): { readonly ok: true; readonly data: CreateEreaderDeviceRequest } | { readonly ok: false; readonly error: string } {
  const parsed = CreateEreaderDeviceRequestSchema.safeParse({
    label,
    email,
    isDefault,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error:
        issue?.path[0] === 'email'
          ? 'Enter a valid Send-to-Kindle or Kobo email address.'
          : 'Enter a device label (1–60 characters).',
    };
  }
  return { ok: true, data: parsed.data };
}

export function EreadersTab({
  devices,
  smtpConfigured,
  saving,
  onAddDevice,
  onUpdateDevice,
  onRemoveDevice,
  onOpenGuides,
  initialEditingId = null,
}: EreadersTabProps): JSX.Element {
  const formId = useId();
  const toast = useToast();
  const rowRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const initialDevice =
    initialEditingId !== null
      ? (devices.find((d) => d.id === initialEditingId) ?? null)
      : null;
  const [editingId, setEditingId] = useState<number | null>(initialDevice?.id ?? null);
  const [editLabel, setEditLabel] = useState(initialDevice?.label ?? '');
  const [editEmail, setEditEmail] = useState(initialDevice?.email ?? '');
  const [editIsDefault, setEditIsDefault] = useState(initialDevice?.isDefault ?? false);
  const [editError, setEditError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (saving) return;
    const validated = validateEreaderForm(label, email, isDefault);
    if (!validated.ok) {
      setAddError(validated.error);
      return;
    }
    setAddError(null);
    const ok = await onAddDevice(validated.data);
    if (ok) {
      setLabel('');
      setEmail('');
      setIsDefault(false);
    }
  };

  const toggleEdit = (device: EreaderDevice): void => {
    const rowEl = rowRefs.current.get(device.id) ?? null;
    keepInView(rowEl, () => {
      if (editingId === device.id) {
        setEditingId(null);
        setEditError(null);
        return;
      }
      setEditingId(device.id);
      setEditLabel(device.label);
      setEditEmail(device.email);
      setEditIsDefault(device.isDefault);
      setEditError(null);
    });
  };

  const cancelEdit = (deviceId: number): void => {
    const rowEl = rowRefs.current.get(deviceId) ?? null;
    keepInView(rowEl, () => {
      setEditingId(null);
      setEditError(null);
    });
  };

  const saveEdit = async (e: React.FormEvent, deviceId: number): Promise<void> => {
    e.preventDefault();
    if (saving || !onUpdateDevice) return;

    const validated = validateEreaderForm(editLabel, editEmail, editIsDefault);
    if (!validated.ok) {
      setEditError(validated.error);
      return;
    }

    setEditError(null);
    const ok = await onUpdateDevice(deviceId, validated.data);
    if (ok) {
      const rowEl = rowRefs.current.get(deviceId) ?? null;
      keepInView(rowEl, () => {
        setEditingId(null);
        setEditError(null);
      });
      toast.success('e-Reader device updated.');
    }
  };

  const handleRemoveDevice = async (deviceId: number): Promise<void> => {
    await onRemoveDevice(deviceId);
    if (editingId === deviceId) {
      setEditingId(null);
      setEditError(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <SettingsCard
        icon={<BookOpen className="h-4 w-4 text-amber" aria-hidden="true" />}
        title="Registered e-Readers"
        actions={
          <span
            className={`rounded-ctl border px-2 py-0.5 text-micro font-semibold uppercase ${
              smtpConfigured
                ? 'border-status-success/40 bg-status-success/10 text-status-success'
                : 'border-amber/40 bg-amber/10 text-amber'
            }`}
          >
            {smtpConfigured ? 'SMTP ready' : 'SMTP not configured'}
          </span>
        }
      >

        {devices.length === 0 ? (
          <p className="text-xs text-ink-muted">
            No e-Reader devices added yet. Add your Kindle or Kobo email to send books directly.
          </p>
        ) : (
          <ul className="space-y-2">
            {devices.map((device) => {
              const isEditing = editingId === device.id;
              const editorId = `${formId}-edit-${device.id}`;
              return (
                <li
                  key={device.id}
                  ref={(node) => {
                    if (node) {
                      rowRefs.current.set(device.id, node);
                    } else {
                      rowRefs.current.delete(device.id);
                    }
                  }}
                  className="rounded-ctl border border-line-subtle bg-card px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-ink">
                          {device.label}
                        </span>
                        {device.isDefault && (
                          <span className="inline-flex items-center gap-1 rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro font-semibold uppercase text-amber">
                            <Star className="h-2.5 w-2.5" aria-hidden="true" />
                            Default
                          </span>
                        )}
                      </div>
                      <p className="truncate text-tiny text-ink-secondary">{device.email}</p>
                    </div>
                    <ToolTray>
                      <ToolButton
                        icon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
                        label="Edit"
                        ariaLabel={`Edit ${device.label}`}
                        ariaExpanded={isEditing}
                        ariaControls={isEditing ? editorId : undefined}
                        variant={isEditing ? 'accent' : 'default'}
                        disabled={saving || !onUpdateDevice}
                        onClick={() => toggleEdit(device)}
                      />
                      <ConfirmButton
                        size="md"
                        variant="danger"
                        disabled={saving}
                        ariaLabel={`Delete ${device.label}`}
                        onConfirm={() => handleRemoveDevice(device.id)}
                        className="tape-deck-btn inline-flex items-center gap-1 text-tiny disabled:opacity-50 min-h-[40px] sm:min-h-0 px-2.5 py-1 text-ink-secondary hover:text-status-error"
                      >
                        <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">
                          <Trash2 className="h-3.5 w-3.5" />
                        </span>
                        <span className="hidden sm:inline">Delete</span>
                      </ConfirmButton>
                    </ToolTray>
                  </div>

                  {isEditing && (
                    <form
                      id={editorId}
                      noValidate
                      onSubmit={(e) => void saveEdit(e, device.id)}
                      className="mt-3 space-y-3 border-t border-line-subtle pt-3"
                    >
                      <Field label="Device label" htmlFor={`${editorId}-label`}>
                        <TextInput
                          id={`${editorId}-label`}
                          name="editEreaderLabel"
                          type="text"
                          required
                          disabled={saving}
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          placeholder="e.g. Paperwhite, Kobo Clara"
                        />
                      </Field>

                      <Field label="Send-to-Kindle / Device Email" htmlFor={`${editorId}-email`}>
                        <TextInput
                          id={`${editorId}-email`}
                          name="editEreaderEmail"
                          type="email"
                          required
                          disabled={saving}
                          value={editEmail}
                          onChange={(e) => setEditEmail(e.target.value)}
                          placeholder="name@kindle.com"
                        />
                      </Field>

                      <ToggleRow
                        id={`${editorId}-default`}
                        name="editEreaderDefault"
                        label="Set as default e-Reader"
                        checked={editIsDefault}
                        onChange={setEditIsDefault}
                        disabled={saving}
                      />

                      {editError && (
                        <p role="alert" className="text-xs text-status-error">
                          {editError}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={saving}
                          className="tape-deck-btn px-3 py-1.5 text-xs text-amber disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => cancelEdit(device.id)}
                          className="tape-deck-btn px-3 py-1.5 text-xs text-ink-secondary disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsCard>

      <SettingsCard icon={<Plus className="h-4 w-4 text-amber" aria-hidden="true" />} title="Add Kindle / Kobo Device">

        {onOpenGuides && (
          <button
            type="button"
            onClick={onOpenGuides}
            className="mb-3 text-xs text-amber underline underline-offset-2 hover:text-ink"
          >
            How do I set up my Kindle or Kobo?
          </button>
        )}

        <form noValidate onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <Field label="Device label">
            <TextInput
              name="ereaderLabel"
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Paperwhite, Kobo Clara"
            />
          </Field>

          <Field label="Send-to-Kindle / Device Email">
            <TextInput
              name="ereaderEmail"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@kindle.com"
            />
          </Field>

          <ToggleRow
            id={`${formId}-default`}
            name="ereaderDefault"
            label="Set as default e-Reader"
            checked={isDefault}
            onChange={setIsDefault}
          />

          {addError && (
            <p role="alert" className="text-xs text-status-error">
              {addError}
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="tape-deck-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs text-ink disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            Add e-Reader
          </button>
        </form>
      </SettingsCard>
    </div>
  );
}
