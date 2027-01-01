import type { RequestGroup } from '@homelobby/shared';

export interface RawTrackseerrRequest {
  readonly id?: string | number;
  readonly user_id?: string | number | null;
  readonly item_type?: string;
  readonly title?: string;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly foreign_id?: string | null;
  readonly cover_url?: string | null;
  readonly status?: string | null;
  readonly current_quality?: string | null;
  readonly status_message?: string | null;
  readonly created_at?: string | null;
  readonly batch_id?: string | null;
  readonly batch_kind?: string | null;
  readonly trigger?: string | null;
  readonly trigger_ref?: string | null;
  readonly trigger_label?: string | null;
}

function cleanGroupField(value: unknown, max: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, max);
}

export function normalizeRequestGroup(raw: RawTrackseerrRequest): RequestGroup | null {
  const label = cleanGroupField(raw.trigger_label, 300) || null;
  const batchId = cleanGroupField(raw.batch_id, 190);
  if (batchId.length > 0) {
    return {
      id: `batch:${batchId}`,
      kind: cleanGroupField(raw.batch_kind, 40) || 'batch',
      label,
    };
  }
  const trigger = cleanGroupField(raw.trigger, 40);
  const triggerRef = cleanGroupField(raw.trigger_ref, 150);
  if (trigger.length > 0 && triggerRef.length > 0) {
    return { id: `${trigger}:${triggerRef}`, kind: trigger, label };
  }
  return null;
}
