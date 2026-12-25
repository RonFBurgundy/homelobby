import { useEffect, useId, useState, type FormEvent } from 'react';
import { AlertCircle, Check, Flag, Loader2 } from 'lucide-react';
import type { IssueProviderInfo } from '@homelobby/shared';
import { createIssue } from '../../services';
import { useIssueProviders } from '../../hooks/useIssueProviders';
import { Modal } from '../ui';
import {
  buildDetails,
  detailFieldsFor,
  findProvider,
  messageLimitFor,
  toCreateRequest,
  type ReportIssueDescriptor,
} from '../views/issues/issuesRegistry';

export interface ReportIssueModalProps {
  readonly open: boolean;
  readonly descriptor: ReportIssueDescriptor | null;
  /** Provider list (from `/api/issues`). Fetched once when omitted. */
  readonly providers?: readonly IssueProviderInfo[];
  readonly csrfToken: string | null;
  readonly onClose: () => void;
  readonly onSubmitted?: () => void;
}

/**
 * Shared Obsidian modal for reporting an issue against any registered issue provider.
 * Issue types come from the provider; submission goes to `POST /api/issues/:provider`.
 */
export function ReportIssueModal({
  open,
  descriptor,
  providers: providersProp,
  csrfToken,
  onClose,
  onSubmitted,
}: ReportIssueModalProps): JSX.Element | null {
  const formId = useId();
  const issueTypeId = useId();
  const detailsId = useId();

  const fetched = useIssueProviders(open && descriptor !== null && providersProp === undefined);
  const providers = providersProp ?? fetched.providers;
  const provider =
    descriptor !== null && providers !== null ? findProvider(providers, descriptor.provider) : undefined;
  const issueTypes = provider?.issueTypes ?? [];
  const maxLength = messageLimitFor(provider);
  const detailFields = detailFieldsFor(provider, descriptor?.target.kind ?? '');

  const [selectedType, setSelectedType] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [detailValues, setDetailValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const currentIssueType = issueTypes.some((t) => t.id === selectedType)
    ? selectedType
    : (issueTypes[0]?.id ?? '');

  useEffect(() => {
    setSelectedType('');
    setMessage('');
    setDetailValues({});
    setSubmitting(false);
    setSubmitted(false);
    setError(null);
  }, [open, descriptor?.provider, descriptor?.target.kind, descriptor?.target.id, descriptor?.target.title]);

  if (!open || !descriptor) {
    return null;
  }

  const trimmedMessage = message.trim();
  const canSubmit =
    !submitting && !submitted && trimmedMessage.length >= 3 && currentIssueType !== '';

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!csrfToken) {
      setError('Session CSRF token missing. Please refresh.');
      return;
    }
    if (trimmedMessage.length < 3) {
      setError('Please enter at least 3 characters describing the issue.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      await createIssue(
        descriptor.provider,
        toCreateRequest(
          descriptor,
          currentIssueType,
          trimmedMessage,
          buildDetails(detailFields, detailValues),
        ),
        csrfToken,
      );
      setSubmitted(true);
      onSubmitted?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to submit issue report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Report issue"
      titleIcon={<Flag className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />}
      closeLabel="Close report issue modal"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="tape-deck-btn h-9 px-3.5 text-xs text-ink-secondary"
          >
            {submitted ? 'Close' : 'Cancel'}
          </button>
          {!submitted && (
            <button
              type="submit"
              form={formId}
              disabled={!canSubmit}
              className="tape-deck-btn h-9 px-3.5 text-xs text-amber disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{submitting ? 'Submitting…' : 'Submit issue'}</span>
            </button>
          )}
        </>
      }
    >
      <form id={formId} onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
            <div className="rounded-card border border-line bg-card px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-ctl border border-line bg-elevated px-1.5 py-0.5 font-mono text-micro uppercase tracking-wider text-ink-secondary">
                  {provider?.label ?? descriptor.provider}
                </span>
                <span className="truncate text-sm font-semibold text-ink">
                  {descriptor.target.title}
                </span>
              </div>
              {descriptor.target.subtitle && (
                <p className="mt-0.5 truncate text-xs text-amber">{descriptor.target.subtitle}</p>
              )}
            </div>

            <div>
              <label
                htmlFor={issueTypeId}
                className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary"
              >
                Issue type
              </label>
              <select
                id={issueTypeId}
                name="issueType"
                value={currentIssueType}
                disabled={submitting || submitted}
                onChange={(event) => setSelectedType(event.target.value)}
                className="h-9 w-full rounded-ctl border border-line bg-obsidian px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:opacity-50"
              >
                {issueTypes.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {detailFields.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {detailFields.map((field) => (
                  <div key={field.key}>
                    <label
                      htmlFor={`${detailsId}-${field.key}`}
                      className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary"
                    >
                      {field.label}
                    </label>
                    <input
                      id={`${detailsId}-${field.key}`}
                      name={field.key}
                      type={field.type}
                      {...(field.type === 'number' ? { min: field.min ?? 0 } : { maxLength: 200 })}
                      value={detailValues[field.key] ?? ''}
                      disabled={submitting || submitted}
                      onChange={(event) =>
                        setDetailValues((prev) => ({ ...prev, [field.key]: event.target.value }))
                      }
                      className="h-9 w-full rounded-ctl border border-line bg-obsidian px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:opacity-50"
                    />
                  </div>
                ))}
              </div>
            )}

            <div>
              <label
                htmlFor={detailsId}
                className="mb-1 block text-micro font-semibold uppercase tracking-wider text-ink-secondary"
              >
                Issue details
              </label>
              <textarea
                id={detailsId}
                name="issueMessage"
                required
                minLength={3}
                maxLength={maxLength}
                rows={4}
                value={message}
                disabled={submitting || submitted}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="Describe what is wrong…"
                className="w-full rounded-ctl border border-line bg-obsidian px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none disabled:opacity-50"
              />
              <p className="mt-1 text-micro text-ink-muted">
                Minimum 3 characters. {message.length}/{maxLength}
              </p>
            </div>

            {submitted && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-ctl border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
              >
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Issue reported. Thank you for letting us know.</span>
              </div>
            )}

            {(error ?? fetched.error) && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{error ?? fetched.error}</span>
              </div>
            )}
      </form>
    </Modal>
  );
}
