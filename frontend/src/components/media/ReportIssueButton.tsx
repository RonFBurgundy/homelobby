import { useEffect, useId, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useFeatureAvailable } from '../../features/FeaturesContext';
import { ToolButton } from '../ui';
import type { ReportIssueDescriptor } from '../views/issues/issuesRegistry';
import { ReportIssueModal } from './ReportIssueModal';

export interface ReportIssueButtonProps {
  readonly descriptor: ReportIssueDescriptor | null;
  readonly csrfToken: string | null;
  readonly unavailableReason?: string;
  readonly onSubmitted?: () => void;
}

/**
 * Uniform header action button for reporting an issue from any title detail modal.
 * Owns the `ReportIssueModal` open state and hides itself when `issues` or CSRF is absent.
 */
export function ReportIssueButton({
  descriptor,
  csrfToken,
  unavailableReason,
  onSubmitted,
}: ReportIssueButtonProps): JSX.Element | null {
  const issuesAvailable = useFeatureAvailable('issues');
  const reasonId = useId();
  const [open, setOpen] = useState<boolean>(false);

  const provider = descriptor?.provider;
  const kind = descriptor?.target.kind;
  const targetId = descriptor?.target.id;

  useEffect(() => {
    setOpen(false);
  }, [provider, kind, targetId]);

  if (!issuesAvailable || !csrfToken) {
    return null;
  }

  if (descriptor === null) {
    if (!unavailableReason) {
      return null;
    }
    return (
      <>
        <ToolButton
          compact
          disabled
          icon={<AlertTriangle aria-hidden="true" />}
          label="Report issue"
          title={unavailableReason}
          ariaDescribedBy={reasonId}
          onClick={() => undefined}
        />
        <span id={reasonId} className="sr-only">
          {unavailableReason}
        </span>
      </>
    );
  }

  return (
    <>
      <ToolButton
        compact
        icon={<AlertTriangle aria-hidden="true" />}
        label="Report issue"
        onClick={() => setOpen(true)}
      />
      <ReportIssueModal
        open={open}
        descriptor={descriptor}
        csrfToken={csrfToken}
        onClose={() => setOpen(false)}
        {...(onSubmitted ? { onSubmitted } : {})}
      />
    </>
  );
}
