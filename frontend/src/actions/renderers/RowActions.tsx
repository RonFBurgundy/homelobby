import { ReportIssueModal } from '../../components/media/ReportIssueModal';
import { ToolTray } from '../../components/ui';
import { useResolvedTitleActions } from '../TitleActionsProvider';
import type { TitleActionTarget } from '../types';
import { ActionControl, QuotaStatusBadge, orderToolRowItems } from './actionHelpers';

export interface RowActionsProps {
  readonly target: TitleActionTarget;
  readonly csrfToken?: string | null;
  readonly onIssueReported?: () => void;
  readonly className?: string;
}

/** Shared `ToolTray` renderer for `ListRow.tools` in canonical audit row order. */
export function RowActions({
  target,
  csrfToken,
  onIssueReported,
  className,
}: RowActionsProps): JSX.Element | null {
  const overrides =
    csrfToken !== undefined || onIssueReported !== undefined
      ? {
          ...(csrfToken !== undefined ? { csrfToken } : {}),
          ...(onIssueReported !== undefined ? { onIssueReported } : {}),
        }
      : undefined;

  const { items, context, fallbackReportModal } = useResolvedTitleActions(
    target,
    'row-tools',
    overrides,
  );

  if (items.length === 0 && fallbackReportModal.descriptor === null) {
    return null;
  }

  const ordered = orderToolRowItems(items);

  return (
    <>
      {ordered.length > 0 ? (
        <ToolTray className={className}>
          {ordered.map((item) =>
            item.quota ? (
              <span key={item.id} className="inline-flex items-center gap-1">
                <ActionControl item={item} ctx={context} compact />
                <QuotaStatusBadge quota={item.quota} quotas={context.quotas} />
              </span>
            ) : (
              <ActionControl key={item.id} item={item} ctx={context} compact />
            ),
          )}
        </ToolTray>
      ) : null}
      {fallbackReportModal.descriptor !== null ? (
        <ReportIssueModal
          open
          descriptor={fallbackReportModal.descriptor}
          csrfToken={fallbackReportModal.csrfToken}
          onClose={fallbackReportModal.close}
          {...(fallbackReportModal.onSubmitted
            ? { onSubmitted: fallbackReportModal.onSubmitted }
            : {})}
        />
      ) : null}
    </>
  );
}
