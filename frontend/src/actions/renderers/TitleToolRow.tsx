import { useEffect, useId, useState } from 'react';
import { ReportIssueModal } from '../../components/media/ReportIssueModal';
import { useResolvedTitleActions } from '../TitleActionsProvider';
import { extractEreaderBookInfo } from '../adapters/books.adapter';
import type { TitleActionTarget } from '../types';
import { EreaderSendPanel } from './EreaderSendPanel';
import {
  ActionControl,
  SplitActionButton,
  buildWindowToolRows,
} from './actionHelpers';

export interface TitleToolRowProps {
  readonly target: TitleActionTarget;
  readonly csrfToken?: string | null;
  readonly onIssueReported?: () => void;
  readonly className?: string;
}

/**
 * At-most-two-row tactile tape-deck tool bar directly under a title window's metadata block:
 * - Row 1 (primary): ONLY the Request split button (with compact limited-quota suffix inside)
 *   or, when nothing is requestable, the single primary consumption action.
 * - Row 2 (tools): uniform `h-9 w-9` icon-only keys in fixed order (Download/Open -> Save ->
 *   Report issue -> Open in app -> Trailer -> Copy link -> Send to e-Reader -> other), each with
 *   full `aria-label` and `title` tooltip.
 */
export function TitleToolRow({
  target,
  csrfToken,
  onIssueReported,
  className = '',
}: TitleToolRowProps): JSX.Element | null {
  const ereaderPanelId = useId();
  const [ereaderPanelOpen, setEreaderPanelOpen] = useState(false);

  useEffect(() => {
    setEreaderPanelOpen(false);
  }, [target.kind, target.id]);

  const overrides =
    csrfToken !== undefined || onIssueReported !== undefined
      ? {
          ...(csrfToken !== undefined ? { csrfToken } : {}),
          ...(onIssueReported !== undefined ? { onIssueReported } : {}),
        }
      : undefined;

  const { items, context, fallbackReportModal } = useResolvedTitleActions(
    target,
    'window',
    overrides,
  );

  useEffect(() => {
    if (context.ereaders.devices.length === 1) {
      setEreaderPanelOpen(false);
    }
  }, [context.ereaders.devices.length]);

  if (items.length === 0 && fallbackReportModal.descriptor === null) {
    return null;
  }

  const ereaderBookInfo = extractEreaderBookInfo(target);
  const usesInlineEreaderPanel =
    ereaderBookInfo !== null && context.ereaders.devices.length !== 1;

  const rows = buildWindowToolRows(items, context);
  const tools = usesInlineEreaderPanel
    ? rows.tools.map((item) =>
        item.id === 'send-to-ereader' && !item.onRun
          ? {
              ...item,
              active: ereaderPanelOpen,
              ariaExpanded: ereaderPanelOpen,
              ariaControls: ereaderPanelId,
              onRun: () => setEreaderPanelOpen((prev) => !prev),
            }
          : item,
      )
    : rows.tools;

  const hasPrimaryRow = rows.request !== null || rows.consume !== null;
  const hasToolRow = tools.length > 0;

  return (
    <>
      {hasPrimaryRow || hasToolRow ? (
        <div
          data-action-surface="window"
          className={`flex flex-col gap-2${className ? ` ${className}` : ''}`}
        >
          {hasPrimaryRow ? (
            <div data-tool-row="primary" className="flex flex-wrap items-center gap-2">
              {rows.request !== null ? (
                <SplitActionButton
                  key="request"
                  model={rows.request}
                  ctx={context}
                  quotas={context.quotas}
                />
              ) : rows.consume !== null ? (
                <SplitActionButton key="consume" model={rows.consume} ctx={context} />
              ) : null}
            </div>
          ) : null}
          {hasToolRow ? (
            <div data-tool-row="tools" className="flex flex-wrap items-center gap-1.5">
              {tools.map((item) => (
                <ActionControl
                  key={item.id}
                  item={item}
                  ctx={context}
                  iconOnly
                  iconSize="md"
                />
              ))}
            </div>
          ) : null}
          {usesInlineEreaderPanel && ereaderPanelOpen && ereaderBookInfo !== null ? (
            <EreaderSendPanel
              book={ereaderBookInfo}
              ctx={context}
              panelId={ereaderPanelId}
              onClose={() => setEreaderPanelOpen(false)}
            />
          ) : null}
        </div>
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
