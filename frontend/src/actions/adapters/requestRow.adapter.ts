import { AlertTriangle, ListChecks, XCircle } from 'lucide-react';
import { CANCEL_RECORD_ONLY_NOTE } from '../cancelMessages';
import type { RequestRowActionPayload } from '../targets';
import type { TitleActionAdapter, TitleActionContext, TitleActionItem, TitleActionTarget } from '../types';

function isRequestRowPayload(value: unknown): value is RequestRowActionPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'request-row' &&
    typeof (value as { onCancel?: unknown }).onCancel === 'function'
  );
}

/**
 * My Requests row actions for sources without a richer target: edit seasons (when the source offers it),
 * report an issue (when the row is reportable) and cancel (when the server allows it). Order on the row comes from
 * `RowActions`; availability comes only from the row's own data, never from the source's name.
 */
export const requestRowAdapter: TitleActionAdapter = {
  id: 'request-row',

  matches(target: TitleActionTarget): boolean {
    return target.kind === 'request-row' && isRequestRowPayload(target.payload);
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    if (!isRequestRowPayload(target.payload)) {
      return [];
    }
    const payload = target.payload;
    const items: TitleActionItem[] = [];

    if (payload.onToggleEdit !== undefined) {
      items.push({
        id: 'edit-seasons',
        label: 'Edit seasons',
        ariaLabel: 'Edit seasons',
        icon: ListChecks,
        active: payload.editing,
        availability: { state: 'enabled' },
        surfaces: ['row-tools'],
        priority: 80,
        onRun: payload.onToggleEdit,
      });
    }

    const descriptor = payload.issueTarget;
    if (payload.canReport && descriptor !== null) {
      items.push({
        id: 'report-issue',
        label: 'Report issue',
        ariaLabel: 'Report issue',
        icon: AlertTriangle,
        availability: { state: 'enabled' },
        surfaces: ['row-tools'],
        priority: 90,
        onRun: () => ctx.openReportIssue(descriptor),
      });
    }

    if (payload.canCancel) {
      items.push({
        id: 'cancel-request',
        label: 'Cancel',
        ariaLabel: 'Cancel',
        icon: XCircle,
        variant: 'danger',
        confirm: true,
        ...(payload.cancelRemovesRecordOnly ? { description: CANCEL_RECORD_ONLY_NOTE } : {}),
        busy: payload.cancelling,
        availability: { state: 'enabled' },
        surfaces: ['row-tools'],
        priority: 100,
        onRun: payload.onCancel,
      });
    }
    return items;
  },
};

export const adapter: TitleActionAdapter = requestRowAdapter;
