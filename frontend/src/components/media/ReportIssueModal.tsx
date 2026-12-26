import { useEffect, useId, useState, type FormEvent } from 'react';
import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react';
import type { IssueProviderInfo } from '@homelobby/shared';
import { createIssue } from '../../services';
import { useIssueProviders } from '../../hooks/useIssueProviders';
import { Field, Modal, Select, useToast } from '../ui';
import {
  buildDetails,
  detailFieldsFor,
  findProvider,
  messageLimitFor,
  toCreateRequest,
  type IssueStructureSeason,
  type IssueTargetStructure,
  type ReportIssueDescriptor,
} from '../views/issues/issuesRegistry';

/** Returns 1..episodeCount for a known season in `structure`, or `[]` when unknown. */
export function episodeOptions(
  structure: IssueTargetStructure | undefined,
  seasonNumber: number | null,
): readonly number[] {
  if (!structure || seasonNumber === null || !Number.isInteger(seasonNumber)) return [];
  const season = structure.seasons.find((s) => s.number === seasonNumber);
  if (!season || season.episodeCount === undefined || season.episodeCount <= 0) return [];
  return Array.from({ length: season.episodeCount }, (_, i) => i + 1);
}

function visibleSeasons(structure: IssueTargetStructure): readonly IssueStructureSeason[] {
  return structure.seasons.filter((s) => s.number !== 0 || (s.episodeCount !== undefined && s.episodeCount > 0));
}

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
  const messageErrorId = useId();
  const toast = useToast();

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
      toast.error('Session CSRF token missing. Please refresh.');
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
      toast.success('Issue reported. Thank you for letting us know.');
      onSubmitted?.();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Unable to submit issue report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Report issue"
      titleIcon={<AlertTriangle className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />}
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
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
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

            <Field label="Issue type" htmlFor={issueTypeId}>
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
            </Field>

            {detailFields.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {detailFields.map((field) => {
                  const fieldId = `${detailsId}-${field.key}`;
                  const value = detailValues[field.key] ?? '';
                  const structure = descriptor.structure;
                  const handleFieldChange = (nextValue: string): void => {
                    setDetailValues((prev) => {
                      const next: Record<string, string> = { ...prev, [field.key]: nextValue };
                      for (const dependent of detailFields) {
                        if (dependent.dependsOn === field.key) {
                          next[dependent.key] = '';
                        }
                      }
                      return next;
                    });
                  };

                  if (field.type === 'season' && structure) {
                    const seasons = visibleSeasons(structure);
                    return (
                      <Field key={field.key} label={field.label} htmlFor={fieldId}>
                        <Select
                          id={fieldId}
                          name={field.key}
                          value={value}
                          disabled={submitting || submitted}
                          onChange={(event) => handleFieldChange(event.target.value)}
                          className="h-9 bg-obsidian"
                        >
                          <option value="">Whole series</option>
                          {seasons.map((s) => (
                            <option key={s.number} value={String(s.number)}>
                              {s.number === 0 ? 'Specials' : `Season ${s.number}`}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    );
                  }

                  if (field.type === 'episode' && structure) {
                    const parentRaw = field.dependsOn ? (detailValues[field.dependsOn] ?? '').trim() : '';
                    const selectedSeasonNum =
                      parentRaw !== '' && /^\d+$/.test(parentRaw) ? Number(parentRaw) : null;
                    const selectedSeason =
                      selectedSeasonNum !== null
                        ? structure.seasons.find((s) => s.number === selectedSeasonNum)
                        : undefined;
                    const hasAnyEpisodeCounts = structure.seasons.some((s) => s.episodeCount !== undefined);
                    const useSelect =
                      selectedSeason !== undefined
                        ? selectedSeason.episodeCount !== undefined
                        : hasAnyEpisodeCounts;

                    if (useSelect) {
                      const episodes = episodeOptions(structure, selectedSeasonNum);
                      return (
                        <Field key={field.key} label={field.label} htmlFor={fieldId}>
                          <Select
                            id={fieldId}
                            name={field.key}
                            value={value}
                            disabled={submitting || submitted || selectedSeasonNum === null}
                            onChange={(event) => handleFieldChange(event.target.value)}
                            className="h-9 bg-obsidian"
                          >
                            <option value="">All episodes</option>
                            {episodes.map((ep) => (
                              <option key={ep} value={String(ep)}>
                                Episode {ep}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      );
                    }
                  }

                  const inputType = field.type === 'text' ? 'text' : 'number';
                  return (
                    <Field key={field.key} label={field.label} htmlFor={fieldId}>
                      <input
                        id={fieldId}
                        name={field.key}
                        type={inputType}
                        {...(inputType === 'number' ? { min: field.min ?? 0 } : { maxLength: 200 })}
                        value={value}
                        disabled={submitting || submitted}
                        onChange={(event) => handleFieldChange(event.target.value)}
                        className="h-9 w-full rounded-ctl border border-line bg-obsidian px-3 text-xs text-ink focus:border-amber focus:outline-none disabled:opacity-50"
                      />
                    </Field>
                  );
                })}
              </div>
            )}

            <Field
              label="Issue details"
              htmlFor={detailsId}
              hint={`Minimum 3 characters. ${message.length}/${maxLength}`}
            >
              <textarea
                id={detailsId}
                name="issueMessage"
                required
                minLength={3}
                maxLength={maxLength}
                rows={4}
                value={message}
                disabled={submitting || submitted}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? messageErrorId : undefined}
                onChange={(event) => {
                  setMessage(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="Describe what is wrong…"
                className="w-full rounded-ctl border border-line bg-obsidian px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none disabled:opacity-50"
              />
              <p
                id={messageErrorId}
                role={error ? 'alert' : undefined}
                className="mt-1 min-h-[1.25rem] text-tiny text-status-error"
              >
                {error ?? ''}
              </p>
            </Field>

            {fetched.error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{fetched.error}</span>
              </div>
            )}
      </form>
    </Modal>
  );
}
