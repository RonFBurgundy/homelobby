import { useId, useState } from 'react';
import type { CreateEreaderDeviceRequest, EreaderDevice } from '@homelobby/shared';
import { BookOpen, Plus, Star, Trash2 } from 'lucide-react';

export interface EreadersTabProps {
  readonly devices: EreaderDevice[];
  readonly smtpConfigured: boolean;
  readonly saving: boolean;
  readonly onAddDevice: (input: CreateEreaderDeviceRequest) => Promise<boolean>;
  readonly onRemoveDevice: (id: number) => Promise<boolean>;
  readonly onOpenGuides?: () => void;
}

export function EreadersTab({
  devices,
  smtpConfigured,
  saving,
  onAddDevice,
  onRemoveDevice,
  onOpenGuides,
}: EreadersTabProps): JSX.Element {
  const formId = useId();
  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!label.trim() || !email.trim()) return;
    const ok = await onAddDevice({
      label: label.trim(),
      email: email.trim(),
      isDefault,
    });
    if (ok) {
      setLabel('');
      setEmail('');
      setIsDefault(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            <BookOpen className="h-4 w-4 text-amber" aria-hidden="true" />
            Registered e-Readers
          </h2>
          <span
            className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-semibold uppercase ${
              smtpConfigured
                ? 'border-status-success/40 bg-status-success/10 text-status-success'
                : 'border-amber/40 bg-amber/10 text-amber'
            }`}
          >
            {smtpConfigured ? 'SMTP Ready' : 'SMTP Not Configured'}
          </span>
        </div>

        {devices.length === 0 ? (
          <p className="text-xs text-ink-muted">
            No e-Reader devices added yet. Add your Kindle or Kobo email to send books directly.
          </p>
        ) : (
          <ul className="space-y-2">
            {devices.map((device) => (
              <li
                key={device.id}
                className="flex items-center justify-between gap-3 rounded-[3px] border border-line-subtle bg-card px-3 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-semibold text-white">
                      {device.label}
                    </span>
                    {device.isDefault && (
                      <span className="inline-flex items-center gap-1 rounded-[3px] border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber">
                        <Star className="h-2.5 w-2.5" aria-hidden="true" />
                        Default
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-ink-secondary">{device.email}</p>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void onRemoveDevice(device.id)}
                  aria-label={`Delete ${device.label}`}
                  className="rounded-[3px] p-1.5 text-ink-secondary hover:bg-card-hover hover:text-status-error disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
        <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          <Plus className="h-4 w-4 text-amber" aria-hidden="true" />
          Add Kindle / Kobo Device
        </h2>

        {onOpenGuides && (
          <button
            type="button"
            onClick={onOpenGuides}
            className="mb-3 text-xs text-amber underline underline-offset-2 hover:text-white"
          >
            How do I set up my Kindle or Kobo?
          </button>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <label htmlFor={`${formId}-label`} className="mb-1 block text-xs text-ink-secondary">
              Device Label
            </label>
            <input
              id={`${formId}-label`}
              name="ereaderLabel"
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Paperwhite, Kobo Clara"
              className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor={`${formId}-email`} className="mb-1 block text-xs text-ink-secondary">
              Send-to-Kindle / Device Email
            </label>
            <input
              id={`${formId}-email`}
              name="ereaderEmail"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@kindle.com"
              className="w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none"
            />
          </div>

          <label
            htmlFor={`${formId}-default`}
            className="flex items-center justify-between rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs text-white"
          >
            <span>Set as default e-Reader</span>
            <input
              id={`${formId}-default`}
              name="ereaderDefault"
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="h-4 w-4 accent-amber"
            />
          </label>

          <button
            type="submit"
            disabled={saving}
            className="tape-deck-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs text-white disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
            Add e-Reader
          </button>
        </form>
      </section>
    </div>
  );
}
