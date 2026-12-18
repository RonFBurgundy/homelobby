import type { UserWebhookItem, WebhookFormat } from '@homelobby/shared';
import type { StatusTone } from '../../ui/statusTones';

export const WEBHOOK_FORMAT_LABELS: Readonly<Record<WebhookFormat, string>> = {
  discord: 'Discord',
  slack: 'Slack',
  ntfy: 'ntfy',
  json: 'Generic JSON',
};

const STATUS_TEXT: Readonly<Record<string, string>> = {
  ok: 'Working',
  blocked: 'Blocked',
  dns_error: 'DNS error',
  timeout: 'Timed out',
  network_error: 'Network error',
  payload_too_large: 'Too large',
};

export function describeWebhookStatus(item: Pick<UserWebhookItem, 'lastStatus' | 'disabled'>): {
  readonly label: string;
  readonly tone: StatusTone;
} {
  if (item.disabled) return { label: 'Turned off', tone: 'error' };
  const status = item.lastStatus;
  if (status === null) return { label: 'Not used yet', tone: 'neutral' };
  if (status === 'ok') return { label: STATUS_TEXT['ok'] ?? 'Working', tone: 'success' };
  const http = /^http_(\d{3})$/.exec(status);
  if (http) return { label: `HTTP ${http[1] ?? ''}`, tone: 'error' };
  return { label: STATUS_TEXT[status] ?? 'Failed', tone: 'error' };
}

export function describeTestResult(result: { readonly ok: boolean; readonly status: string }): string {
  if (result.ok) return 'Test sent. Check your channel.';
  const { label } = describeWebhookStatus({ lastStatus: result.status, disabled: false });
  return `Test failed: ${label}.`;
}

export function canAddWebhook(count: number, max: number, available: boolean): boolean {
  return available && count < max;
}

export function removeWebhook(items: readonly UserWebhookItem[], id: number): UserWebhookItem[] {
  return items.filter((w) => w.id !== id);
}

export function upsertWebhook(items: readonly UserWebhookItem[], item: UserWebhookItem): UserWebhookItem[] {
  return items.some((w) => w.id === item.id)
    ? items.map((w) => (w.id === item.id ? item : w))
    : [...items, item];
}
