import { useCallback, useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import {
  WEBHOOK_FORMATS,
  type UserWebhookItem,
  type UserWebhooksResponse,
  type WebhookFormat,
} from '@homelobby/shared';
import { Plus, Send, Trash2, Webhook } from 'lucide-react';
import {
  createUserWebhook,
  deleteUserWebhook,
  fetchUserWebhooks,
  testUserWebhook,
} from '../../../services';
import { StatusChip } from '../../ui';
import {
  WEBHOOK_FORMAT_LABELS,
  canAddWebhook,
  describeTestResult,
  describeWebhookStatus,
  removeWebhook,
  upsertWebhook,
} from './webhooksHelpers';

export interface WebhookListProps {
  readonly webhooks: readonly UserWebhookItem[];
  readonly busy: boolean;
  readonly onTest: (id: number) => void;
  readonly onDelete: (id: number) => void;
}

/** Presentational list. Only the masked target is ever shown; the URL never reaches the client. */
export function WebhookList({ webhooks, busy, onTest, onDelete }: WebhookListProps): JSX.Element {
  if (webhooks.length === 0) {
    return <p className="text-xs text-ink-muted">No webhooks yet.</p>;
  }
  return (
    <ul className="space-y-1.5">
      {webhooks.map((w) => {
        const status = describeWebhookStatus(w);
        return (
          <li
            key={w.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-line-subtle bg-card px-3 py-2 text-xs"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-white">
                {w.label} <span className="text-ink-secondary">({WEBHOOK_FORMAT_LABELS[w.format]})</span>
              </p>
              <p className="truncate font-mono text-[11px] text-ink-muted">{w.target}</p>
            </div>
            <StatusChip tone={status.tone} label={status.label} />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onTest(w.id)}
                aria-label={`Send test to ${w.label}`}
                className="tape-deck-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-ink-secondary disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Send test
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onDelete(w.id)}
                aria-label={`Delete ${w.label}`}
                className="tape-deck-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-ink-secondary disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export interface WebhooksSectionProps {
  readonly csrfToken: string | null;
}

export function WebhooksSection({ csrfToken }: WebhooksSectionProps): JSX.Element | null {
  const formId = useId();
  const [data, setData] = useState<UserWebhooksResponse | null>(null);
  const [label, setLabel] = useState('');
  const [format, setFormat] = useState<WebhookFormat>('discord');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback((): void => {
    fetchUserWebhooks()
      .then(setData)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Failed to load webhooks'),
      );
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const run = useCallback(async (action: () => Promise<void>, failure: string): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
    } finally {
      setBusy(false);
    }
  }, []);

  const handleAdd = useCallback(
    (e: FormEvent<HTMLFormElement>): void => {
      e.preventDefault();
      if (!csrfToken) return;
      void run(async () => {
        const created = await createUserWebhook({ label, format, url }, csrfToken);
        setData((prev) => (prev ? { ...prev, webhooks: upsertWebhook(prev.webhooks, created) } : prev));
        setLabel('');
        setUrl('');
        setMessage('Webhook added.');
      }, 'Failed to add webhook');
    },
    [csrfToken, format, label, run, url],
  );

  const handleDelete = useCallback(
    (id: number): void => {
      if (!csrfToken) return;
      void run(async () => {
        await deleteUserWebhook(id, csrfToken);
        setData((prev) => (prev ? { ...prev, webhooks: removeWebhook(prev.webhooks, id) } : prev));
      }, 'Failed to delete webhook');
    },
    [csrfToken, run],
  );

  const handleTest = useCallback(
    (id: number): void => {
      if (!csrfToken) return;
      void run(async () => {
        const result = await testUserWebhook(id, csrfToken);
        setMessage(describeTestResult(result));
        reload();
      }, 'Failed to send test');
    },
    [csrfToken, reload, run],
  );

  if (!data || !data.available) {
    return error ? (
      <p role="alert" className="text-[11px] text-status-error">
        {error}
      </p>
    ) : null;
  }

  const canAdd = canAddWebhook(data.webhooks.length, data.max, data.available);
  const inputClass =
    'w-full rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-white focus:border-amber focus:outline-none';

  return (
    <section className="rounded-[4px] border border-line-subtle bg-surface p-4">
      <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        <Webhook className="h-4 w-4 text-amber" aria-hidden="true" />
        Personal webhooks
      </h2>
      <p className="mb-3 text-xs text-ink-muted">
        Send your notifications to your own channel. Only https addresses on these hosts work:{' '}
        <span className="font-mono text-ink-secondary">{data.allowedHosts.join(', ')}</span>. The address
        is kept secret and is not shown again after saving.
      </p>
      <WebhookList
        webhooks={data.webhooks}
        busy={busy || !csrfToken}
        onTest={handleTest}
        onDelete={handleDelete}
      />
      {canAdd ? (
        <form onSubmit={handleAdd} className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label htmlFor={`${formId}-label`} className="mb-1 block text-[11px] text-ink-secondary">
              Label
            </label>
            <input
              id={`${formId}-label`}
              name="webhookLabel"
              type="text"
              required
              maxLength={60}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="My phone"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor={`${formId}-format`} className="mb-1 block text-[11px] text-ink-secondary">
              Format
            </label>
            <select
              id={`${formId}-format`}
              name="webhookFormat"
              value={format}
              onChange={(e) => {
                const next = WEBHOOK_FORMATS.find((f) => f === e.target.value);
                if (next) setFormat(next);
              }}
              className={inputClass}
            >
              {WEBHOOK_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {WEBHOOK_FORMAT_LABELS[f]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${formId}-url`} className="mb-1 block text-[11px] text-ink-secondary">
              Webhook URL
            </label>
            <input
              id={`${formId}-url`}
              name="webhookUrl"
              type="url"
              required
              autoComplete="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className={inputClass}
            />
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={busy || !csrfToken}
              className="tape-deck-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-white disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
              Add webhook
            </button>
          </div>
        </form>
      ) : (
        <p className="mt-3 text-xs text-ink-muted">
          You have reached the limit of {data.max} webhooks. Delete one to add another.
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-[11px] text-ink-secondary">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-[11px] text-status-error">
          {error}
        </p>
      )}
    </section>
  );
}
