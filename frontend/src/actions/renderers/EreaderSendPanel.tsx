import { useEffect, useId, useState } from 'react';
import { CreateEreaderDeviceRequestSchema } from '@homelobby/shared';
import { Star } from 'lucide-react';
import { Field, TextInput, ToggleRow } from '../../components/ui';
import { clampList, clampText } from '../../lib';
import { createEreaderDevice } from '../../services';
import type { EreaderBookInfo } from '../adapters/books.adapter';
import type { TitleActionContext } from '../types';

export interface EreaderSendPanelProps {
  readonly book: EreaderBookInfo;
  readonly ctx: Pick<TitleActionContext, 'csrfToken' | 'ereaders' | 'navigate' | 'toast'>;
  readonly panelId: string;
  readonly onClose: () => void;
}

export interface AddAndSendEreaderParams {
  readonly label: string;
  readonly email: string;
  readonly isDefault: boolean;
  readonly book: EreaderBookInfo;
  readonly ctx: Pick<TitleActionContext, 'csrfToken' | 'ereaders' | 'toast'>;
}

export async function submitAddAndSendEreader({
  label,
  email,
  isDefault,
  book,
  ctx,
}: AddAndSendEreaderParams): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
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

  if (!ctx.csrfToken) {
    return { ok: false, error: 'Session CSRF token missing. Please refresh.' };
  }

  const created = await createEreaderDevice(parsed.data, ctx.csrfToken);
  await ctx.ereaders.reload?.();
  const result = await ctx.ereaders.send(book.bookId, {
    format: book.format,
    deviceId: created.id,
    title: clampText(book.title, 240),
    authors: clampList(book.authors, 10, 120),
  });
  const message = `Sent "${book.title}" to ${result.sentTo} (${result.format.toUpperCase()}).`;
  ctx.toast.success(message);
  book.onSentToEreader?.(message);
  return { ok: true };
}

/**
 * Inline Send to e-Reader panel rendered directly below `TitleToolRow` when the viewer
 * has zero devices (inline "Add your e-reader" form) or multiple devices (device picker).
 */
export function EreaderSendPanel({
  book,
  ctx,
  panelId,
  onClose,
}: EreaderSendPanelProps): JSX.Element {
  const headingId = useId();
  const formId = useId();
  const devices = ctx.ereaders.devices;
  const isAddMode = devices.length === 0;

  const [label, setLabel] = useState('');
  const [email, setEmail] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const defaultDeviceId = devices.find((d) => d.isDefault)?.id ?? devices[0]?.id ?? null;
  const [selectedDeviceId, setSelectedDeviceId] = useState<number | null>(defaultDeviceId);

  useEffect(() => {
    setSelectedDeviceId(devices.find((d) => d.isDefault)?.id ?? devices[0]?.id ?? null);
  }, [devices]);

  const sendToDevice = async (deviceId: number): Promise<void> => {
    const result = await ctx.ereaders.send(book.bookId, {
      format: book.format,
      deviceId,
      title: clampText(book.title, 240),
      authors: clampList(book.authors, 10, 120),
    });
    const message = `Sent "${book.title}" to ${result.sentTo} (${result.format.toUpperCase()}).`;
    ctx.toast.success(message);
    book.onSentToEreader?.(message);
  };

  const handleAddAndSend = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (submitting) return;

    setValidationError(null);
    setSubmitting(true);
    try {
      const outcome = await submitAddAndSendEreader({
        label,
        email,
        isDefault,
        book,
        ctx,
      });
      if (!outcome.ok) {
        setValidationError(outcome.error);
        return;
      }
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to save e-Reader or send book.';
      setValidationError(message);
      ctx.toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePickAndSend = async (): Promise<void> => {
    if (submitting || selectedDeviceId === null) return;
    setValidationError(null);
    setSubmitting(true);
    try {
      await sendToDevice(selectedDeviceId);
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to send book to e-Reader.';
      setValidationError(message);
      ctx.toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      id={panelId}
      role="region"
      aria-labelledby={headingId}
      className="request-panel-enter mt-1 rounded-card border border-line-subtle bg-card p-3.5"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h5
          id={headingId}
          className="font-mono text-xs font-semibold uppercase tracking-wider text-ink"
        >
          {isAddMode ? 'Add your e-reader' : 'Send to e-Reader'}
        </h5>
      </div>

      {isAddMode ? (
        <form onSubmit={(e) => void handleAddAndSend(e)} noValidate className="space-y-3">
          <button
            type="button"
            onClick={() => {
              book.onBeforeNavigate?.();
              ctx.navigate('guides');
            }}
            className="text-xs text-amber underline underline-offset-2 hover:text-ink"
          >
            How do I set up my Kindle or Kobo?
          </button>

          <Field label="Device label" htmlFor={`${formId}-label`}>
            <TextInput
              id={`${formId}-label`}
              name="ereaderLabel"
              type="text"
              required
              disabled={submitting}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Paperwhite, Kobo Clara"
            />
          </Field>

          <Field label="Send-to-Kindle / Device Email" htmlFor={`${formId}-email`}>
            <TextInput
              id={`${formId}-email`}
              name="ereaderEmail"
              type="email"
              required
              disabled={submitting}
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
            disabled={submitting}
          />

          {validationError && (
            <p role="alert" className="text-xs text-status-error">
              {validationError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle pt-2.5">
            <button
              type="submit"
              disabled={submitting}
              aria-busy={submitting ? 'true' : undefined}
              className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-amber disabled:opacity-50 sm:min-h-0"
            >
              {submitting ? 'Sending…' : 'Save & Send'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-ink-secondary disabled:opacity-50 sm:min-h-0"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div role="radiogroup" aria-labelledby={headingId} className="space-y-1.5">
            {devices.map((device) => {
              const radioId = `${formId}-device-${device.id}`;
              const checked = selectedDeviceId === device.id;
              return (
                <label
                  key={device.id}
                  htmlFor={radioId}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-ctl border px-3 py-2 text-xs transition-colors ${
                    checked
                      ? 'border-amber/60 bg-surface-elevated text-ink'
                      : 'border-line-subtle bg-surface text-ink-secondary hover:border-line'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <input
                      id={radioId}
                      type="radio"
                      name={`${formId}-ereaderDevice`}
                      value={device.id}
                      checked={checked}
                      disabled={submitting}
                      onChange={() => setSelectedDeviceId(device.id)}
                      className="accent-amber"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{device.label}</span>
                      <span className="block truncate text-tiny text-ink-muted">{device.email}</span>
                    </span>
                  </span>
                  {device.isDefault && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro font-semibold uppercase text-amber">
                      <Star className="h-2.5 w-2.5" aria-hidden="true" />
                      Default
                    </span>
                  )}
                </label>
              );
            })}
          </div>

          {validationError && (
            <p role="alert" className="text-xs text-status-error">
              {validationError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle pt-2.5">
            <button
              type="button"
              disabled={submitting || selectedDeviceId === null}
              aria-busy={submitting ? 'true' : undefined}
              onClick={() => void handlePickAndSend()}
              className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-amber disabled:opacity-50 sm:min-h-0"
            >
              {submitting ? 'Sending…' : 'Send to e-Reader'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="tape-deck-btn min-h-[40px] px-3 py-1 text-xs text-ink-secondary disabled:opacity-50 sm:min-h-0"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
