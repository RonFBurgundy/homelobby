import { useEffect, useId, useState, type FormEvent } from 'react';
import { AlertCircle, Check, Flag, Loader2, X } from 'lucide-react';
import type { IssueProviderInfo } from '@homelobby/shared';
import { createIssue } from '../../services';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import { useIssueProviders } from '../../hooks/useIssueProviders';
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
  useHistoryLayer(open && descriptor !== null, onClose);
  const modalTitleId = useId();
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

  useEffect(() => {
    if (!open || !descriptor) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, descriptor, onClose]);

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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={modalTitleId}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-lg sm:rounded-[4px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <Flag className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            <h3
              id={modalTitleId}
              className="truncate text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]"
            >
              Report Issue
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report issue modal"
            className="tape-deck-btn h-8 shrink-0 px-2 text-xs"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="flex min-h-0 flex-1 flex-col">
          <div className="modal-body-scroll flex-1 min-h-0 space-y-4 overflow-y-auto p-5">
            <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 font-mono text-micro uppercase tracking-wider text-[var(--text-secondary)]">
                  {provider?.label ?? descriptor.provider}
                </span>
                <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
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
                className="mb-1 block text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Issue Type
              </label>
              <select
                id={issueTypeId}
                name="issueType"
                value={currentIssueType}
                disabled={submitting || submitted}
                onChange={(event) => setSelectedType(event.target.value)}
                className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian px-3 text-xs text-white focus:border-amber focus:outline-none disabled:opacity-50"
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
                      className="mb-1 block text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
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
                      className="h-9 w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian px-3 text-xs text-white focus:border-amber focus:outline-none disabled:opacity-50"
                    />
                  </div>
                ))}
              </div>
            )}

            <div>
              <label
                htmlFor={detailsId}
                className="mb-1 block text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Issue Details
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
                placeholder="Describe what is wrong..."
                className="w-full rounded-[3px] border border-[var(--border-default)] bg-obsidian px-3 py-2 text-xs text-white placeholder:text-[var(--text-muted)] focus:border-amber focus:outline-none disabled:opacity-50"
              />
              <p className="mt-1 text-micro text-[var(--text-muted)]">
                Minimum 3 characters. {message.length}/{maxLength}
              </p>
            </div>

            {submitted && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-[3px] border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
              >
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Issue reported. Thank you for letting us know.</span>
              </div>
            )}

            {(error ?? fetched.error) && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{error ?? fetched.error}</span>
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="tape-deck-btn h-9 px-3.5 text-xs text-[var(--text-secondary)]"
            >
              {submitted ? 'Close' : 'Cancel'}
            </button>
            {!submitted && (
              <button
                type="submit"
                disabled={!canSubmit}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{submitting ? 'Submitting...' : 'Submit Issue'}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
