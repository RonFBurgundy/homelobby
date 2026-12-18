import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  LocalNotificationChannelItem,
  LocalNotificationSourceItem,
  UserWebhookItem,
} from '@homelobby/shared';
import { ChannelToggles } from '../views/account/ChannelToggles';
import {
  applyChannelToggle,
  channelPrefPatch,
  channelUnavailableNote,
  isChannelEnabled,
  resolveChannels,
} from '../views/account/channelToggles';
import { WebhookList } from '../views/account/WebhooksSection';
import {
  canAddWebhook,
  describeTestResult,
  describeWebhookStatus,
  removeWebhook,
  upsertWebhook,
} from '../views/account/webhooksHelpers';
import { createUserWebhook, deleteUserWebhook, fetchUserWebhooks, testUserWebhook } from '../../services';

const channels: LocalNotificationChannelItem[] = [
  { id: 'email', label: 'Email', available: true, prefKey: 'notificationEmail' },
  { id: 'webhook', label: 'Webhook', available: true, prefKey: 'notificationWebhook' },
];

const sources: LocalNotificationSourceItem[] = [
  {
    source: 'books',
    label: 'Book availability',
    emailDefault: true,
    emailEnabled: true,
    channels: { email: true, webhook: false },
  },
  {
    source: 'seerr',
    label: 'Movies & TV',
    emailDefault: false,
    emailEnabled: false,
    channels: { email: false, webhook: true },
  },
];

function toggles(over: Partial<Parameters<typeof ChannelToggles>[0]> = {}): string {
  return renderToStaticMarkup(
    <ChannelToggles
      heading="Notification channels"
      sources={sources}
      channels={channels}
      disabled={false}
      error={null}
      onToggle={() => undefined}
      {...over}
    />,
  );
}

describe('ChannelToggles', () => {
  it('renders one labelled switch per channel per source', () => {
    const html = toggles();
    expect(html.match(/role="switch"/g)).toHaveLength(4);
    expect(html.match(/<label/g)).toHaveLength(4);
    for (const name of [
      'notification-email-books',
      'notification-webhook-books',
      'notification-email-seerr',
      'notification-webhook-seerr',
    ]) {
      expect(html).toContain(`name="${name}"`);
    }
    // webhook for seerr is the only webhook switch that is on
    expect(html.match(/checked=""/g)).toHaveLength(2);
  });

  it('renders a single column when only one channel is reported (no hardcoded webhook branch)', () => {
    const html = toggles({ channels: [channels[0] as LocalNotificationChannelItem] });
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).not.toContain('notification-webhook-');
  });

  it('renders a third channel generically', () => {
    const push: LocalNotificationChannelItem = {
      id: 'push',
      label: 'Push',
      available: true,
      prefKey: 'notificationEmail',
    };
    const html = toggles({ channels: [...channels, push] });
    expect(html.match(/role="switch"/g)).toHaveLength(6);
    expect(html).toContain('name="notification-push-books"');
  });

  it('disables only unavailable channels and explains why', () => {
    const html = toggles({ channels: [channels[0] as LocalNotificationChannelItem, { ...(channels[1] as LocalNotificationChannelItem), available: false }] });
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain('Webhook notifications are turned off on this server.');
    expect(html).not.toContain('Email is not configured');
  });

  it('renders nothing without sources or channels, and shows errors', () => {
    expect(toggles({ sources: [] })).toBe('');
    expect(toggles({ channels: [] })).toBe('');
    expect(toggles({ error: 'Nope' })).toContain('role="alert"');
  });
});

describe('channel helpers', () => {
  it('applyChannelToggle changes only the targeted source and channel', () => {
    const next = applyChannelToggle(sources, 'books', 'webhook', true);
    expect(next[0]?.channels).toEqual({ email: true, webhook: true });
    expect(next[1]).toBe(sources[1]);
    expect(sources[0]?.channels?.['webhook']).toBe(false);
    const email = applyChannelToggle(sources, 'seerr', 'email', true);
    expect(email[1]?.emailEnabled).toBe(true);
  });

  it('isChannelEnabled falls back to the legacy email field', () => {
    const legacy: LocalNotificationSourceItem = { source: 'x', label: 'X', emailDefault: false, emailEnabled: true };
    expect(isChannelEnabled(legacy, 'email')).toBe(true);
    expect(isChannelEnabled(legacy, 'webhook')).toBe(false);
  });

  it('maps a channel to the right preference patch', () => {
    expect(channelPrefPatch('notificationWebhook', 'books', true)).toEqual({ notificationWebhook: { books: true } });
    expect(channelPrefPatch('notificationEmail', 'books', false)).toEqual({ notificationEmail: { books: false } });
  });

  it('resolveChannels uses the server list, else the legacy email shape', () => {
    expect(resolveChannels({ channels, emailAvailable: true })).toEqual(channels);
    expect(resolveChannels({ channels: [], emailAvailable: true })).toEqual([
      { id: 'email', label: 'Email', available: true, prefKey: 'notificationEmail' },
    ]);
    expect(channelUnavailableNote(channels[0] as LocalNotificationChannelItem)).toContain('Email is not configured');
  });
});

const hook: UserWebhookItem = {
  id: 7,
  label: 'My phone',
  format: 'ntfy',
  target: 'ntfy.sh/\u20269f3a',
  lastStatus: 'http_404',
  lastErrorAt: '2026-12-17T10:00:00Z',
  disabled: false,
  createdAt: '2026-12-01T00:00:00Z',
};

describe('webhook list and helpers', () => {
  it('shows label, format, masked target and status, with labelled actions', () => {
    const html = renderToStaticMarkup(
      <WebhookList webhooks={[hook]} busy={false} onTest={() => undefined} onDelete={() => undefined} />,
    );
    expect(html).toContain('My phone');
    expect(html).toContain('ntfy');
    expect(html).toContain('ntfy.sh/\u20269f3a');
    expect(html).toContain('HTTP 404');
    expect(html).toContain('aria-label="Send test to My phone"');
    expect(html).toContain('aria-label="Delete My phone"');
  });

  it('shows an empty state and a turned-off chip', () => {
    expect(
      renderToStaticMarkup(<WebhookList webhooks={[]} busy={false} onTest={() => undefined} onDelete={() => undefined} />),
    ).toContain('No webhooks yet');
    expect(describeWebhookStatus({ lastStatus: 'http_500', disabled: true })).toEqual({ label: 'Turned off', tone: 'error' });
  });

  it('describes statuses and test results', () => {
    expect(describeWebhookStatus({ lastStatus: null, disabled: false }).tone).toBe('neutral');
    expect(describeWebhookStatus({ lastStatus: 'ok', disabled: false })).toEqual({ label: 'Working', tone: 'success' });
    expect(describeWebhookStatus({ lastStatus: 'timeout', disabled: false }).label).toBe('Timed out');
    expect(describeWebhookStatus({ lastStatus: 'weird', disabled: false }).label).toBe('Failed');
    expect(describeTestResult({ ok: true, status: 'ok' })).toContain('Test sent');
    expect(describeTestResult({ ok: false, status: 'blocked' })).toBe('Test failed: Blocked.');
  });

  it('limits and list updates', () => {
    expect(canAddWebhook(2, 3, true)).toBe(true);
    expect(canAddWebhook(3, 3, true)).toBe(false);
    expect(canAddWebhook(0, 3, false)).toBe(false);
    expect(removeWebhook([hook], 7)).toEqual([]);
    expect(upsertWebhook([hook], { ...hook, label: 'Renamed' })[0]?.label).toBe('Renamed');
    expect(upsertWebhook([hook], { ...hook, id: 8 })).toHaveLength(2);
  });
});

describe('webhook API client', () => {
  function fakeFetch(status: number, body: unknown): typeof fetch {
    return vi.fn(async () => new Response(body === null ? null : JSON.stringify(body), { status })) as unknown as typeof fetch;
  }

  it('parses list, create and test responses and sends the CSRF token', async () => {
    const list = await fetchUserWebhooks(
      fakeFetch(200, { available: true, max: 3, allowedHosts: ['ntfy.sh'], webhooks: [hook] }),
    );
    expect(list.webhooks).toHaveLength(1);

    const f = fakeFetch(201, hook);
    await createUserWebhook({ label: 'x', format: 'ntfy', url: 'https://ntfy.sh/t' }, 'tok', f);
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/account/notifications/webhooks');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');

    expect(await testUserWebhook(7, 'tok', fakeFetch(200, { ok: false, status: 'http_404' }))).toEqual({ ok: false, status: 'http_404' });
  });

  it('surfaces the server reason on rejection and handles 204 delete', async () => {
    await expect(
      createUserWebhook({ label: 'x', format: 'json', url: 'http://x' }, 't', fakeFetch(400, { error: 'The URL must use https' })),
    ).rejects.toThrow('The URL must use https');
    await expect(deleteUserWebhook(7, 't', fakeFetch(204, null))).resolves.toBeUndefined();
  });
});
