// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WEBHOOK_FORMATS,
  type CreateUserWebhookRequest,
  type UserWebhookItem,
  type WebhookFormat,
} from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { WebhooksSection } from '../../../views/account/WebhooksSection';

const INITIAL_HOOK: UserWebhookItem = {
  id: 7,
  label: 'My phone',
  format: 'ntfy',
  target: 'ntfy.sh/\u20269f3a',
  lastStatus: 'http_404',
  lastErrorAt: '2026-12-17T10:00:00Z',
  disabled: false,
  createdAt: '2026-12-01T00:00:00Z',
};

const ALLOWED_HOSTS = ['discord.com', 'hooks.slack.com', 'ntfy.sh', 'example.com'];

describe('WebhooksSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(WEBHOOK_FORMATS)(
    'adds a %s webhook, clears input, and never echoes the full secret URL back',
    async (fmt) => {
      const { calls } = stubFetch({
        'GET /api/account/notifications/webhooks': {
          available: true,
          max: 10,
          allowedHosts: ALLOWED_HOSTS,
          webhooks: [],
        },
        'POST /api/account/notifications/webhooks': (init?: RequestInit) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as CreateUserWebhookRequest;
          return {
            id: 11,
            label: body.label,
            format: body.format,
            target: `masked.host/\u2026${body.format}`,
            lastStatus: null,
            lastErrorAt: null,
            disabled: false,
            createdAt: '2026-12-20T00:00:00Z',
          } satisfies UserWebhookItem;
        },
      });

      const { user } = renderWithProviders(<WebhooksSection csrfToken="csrf-wh-1" />);

      expect(await screen.findByText('No webhooks yet.')).toBeTruthy();

      const secretUrl = `https://discord.com/api/webhooks/secret-${fmt}-token-xyz`;
      const label = `Hook ${fmt}`;

      const labelInput = screen.getByLabelText('Label') as HTMLInputElement;
      const formatSelect = screen.getByLabelText('Format') as HTMLSelectElement;
      const urlInput = screen.getByLabelText('Webhook URL') as HTMLInputElement;

      await user.type(labelInput, label);
      await user.selectOptions(formatSelect, fmt as WebhookFormat);
      await user.type(urlInput, secretUrl);
      await user.click(screen.getByRole('button', { name: 'Add webhook' }));

      expect(await screen.findByText(label)).toBeTruthy();
      expect(screen.getByText(`masked.host/\u2026${fmt}`)).toBeTruthy();
      // Full URL is cleared from the input and never echoed in the DOM
      expect(urlInput.value).toBe('');
      expect(document.body.textContent).not.toContain(secretUrl);

      const postCalls = calls.filter(
        (c) => c.method === 'POST' && c.path === '/api/account/notifications/webhooks',
      );
      expect(postCalls).toHaveLength(1);
      expect(JSON.parse(String(postCalls[0]?.init?.body))).toEqual({
        label,
        format: fmt,
        url: secretUrl,
      });
      expect((postCalls[0]?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe(
        'csrf-wh-1',
      );
    },
  );

  it('test-sends a webhook and updates status chip and toast (success and failure)', async () => {
    let testCount = 0;
    const { calls } = stubFetch({
      'GET /api/account/notifications/webhooks': {
        available: true,
        max: 3,
        allowedHosts: ALLOWED_HOSTS,
        webhooks: [INITIAL_HOOK],
      },
      'POST /api/account/notifications/webhooks/7/test': () => {
        testCount += 1;
        return testCount === 1
          ? { ok: true, status: 'ok' }
          : { ok: false, status: 'timeout' };
      },
    });

    const { user } = renderWithProviders(<WebhooksSection csrfToken="csrf-wh-2" />);

    const testBtn = await screen.findByRole('button', { name: 'Send test to My phone' });
    expect(screen.getByText('HTTP 404')).toBeTruthy();

    await user.click(testBtn);

    expect(await screen.findByText('Working')).toBeTruthy();
    expect(await screen.findByText(/Test sent/i)).toBeTruthy();

    await user.click(testBtn);
    expect(await screen.findByText('Timed out')).toBeTruthy();

    const testCalls = calls.filter(
      (c) => c.method === 'POST' && c.path === '/api/account/notifications/webhooks/7/test',
    );
    expect(testCalls).toHaveLength(2);
    expect((testCalls[0]?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe(
      'csrf-wh-2',
    );
  });

  it('deletes a webhook after two-tap confirmation via DELETE', async () => {
    const { calls } = stubFetch({
      'GET /api/account/notifications/webhooks': {
        available: true,
        max: 3,
        allowedHosts: ALLOWED_HOSTS,
        webhooks: [INITIAL_HOOK],
      },
      'DELETE /api/account/notifications/webhooks/7': null,
    });

    const { user } = renderWithProviders(<WebhooksSection csrfToken="csrf-wh-3" />);

    await user.click(await screen.findByRole('button', { name: 'Delete My phone' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryByText('My phone')).toBeNull();
    });
    expect(screen.getByText('No webhooks yet.')).toBeTruthy();

    const delCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/account/notifications/webhooks/7',
    );
    expect(delCall).toBeDefined();
    expect((delCall?.init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-wh-3');
  });

  it('shows server error alert when the initial load fails', async () => {
    stubFetch({});
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () =>
        new Response(JSON.stringify({ error: 'Webhooks service unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    renderWithProviders(<WebhooksSection csrfToken="csrf-wh-4" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Webhooks service unavailable');
  });

  it('hides the add form when at max webhook limit', async () => {
    stubFetch({
      'GET /api/account/notifications/webhooks': {
        available: true,
        max: 1,
        allowedHosts: ALLOWED_HOSTS,
        webhooks: [INITIAL_HOOK],
      },
    });

    renderWithProviders(<WebhooksSection csrfToken="csrf-wh-5" />);
    expect(await screen.findByText(/reached the limit of 1 webhooks/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add webhook' })).toBeNull();
  });

  it('a rejected create keeps the typed values and the button usable; delete Cancel sends nothing', async () => {
    const { calls } = stubFetch({
      'GET /api/account/notifications/webhooks': {
        available: true,
        max: 3,
        allowedHosts: ALLOWED_HOSTS,
        webhooks: [INITIAL_HOOK],
      },
      'POST /api/account/notifications/webhooks': () => errorResponse(400, 'That host is not allowed.'),
    });
    const { user } = renderWithProviders(<WebhooksSection csrfToken="csrf-wh-6" />);

    await user.type(await screen.findByLabelText('Label'), 'Bad hook');
    await user.type(screen.getByLabelText('Webhook URL'), 'https://evil.test/x');
    await user.click(screen.getByRole('button', { name: 'Add webhook' }));

    expect(await screen.findByText('That host is not allowed.')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Label').value).toBe('Bad hook');
    expect(screen.getByRole('button', { name: 'Add webhook' }).hasAttribute('disabled')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Delete My phone' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Delete My phone' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});
