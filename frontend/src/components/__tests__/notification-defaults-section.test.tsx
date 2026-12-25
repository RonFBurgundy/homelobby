import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminNotificationDefault, AdminNotificationDefaults } from '@homelobby/shared';
import { NotificationDefaultsList } from '../../settings/NotificationDefaultsSection';
import {
  INITIAL_NOTIFICATION_DEFAULTS_STATE,
  displayedEmail,
  isSaving,
  notificationDefaultsReducer,
  type NotificationDefaultsState,
} from '../../settings/notificationDefaultsState';
import { fetchNotificationDefaults, updateNotificationDefault } from '../../services/notificationDefaultsApi';

function source(id: string, over: Partial<AdminNotificationDefault> = {}): AdminNotificationDefault {
  return { source: id, label: `Source ${id}`, email: false, fallback: false, overridden: false, ...over };
}

function data(sources: AdminNotificationDefault[], emailConfigured = true): AdminNotificationDefaults {
  return { emailConfigured, sources };
}

function loaded(sources: AdminNotificationDefault[], emailConfigured = true): NotificationDefaultsState {
  return notificationDefaultsReducer(INITIAL_NOTIFICATION_DEFAULTS_STATE, {
    type: 'loaded',
    data: data(sources, emailConfigured),
  });
}

describe('reducer', () => {
  it('shows the requested value while saving, and the fallback while resetting', () => {
    const a = source('a', { email: true, fallback: false, overridden: true });
    let state = loaded([a]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: false, seq: 1 });
    expect(displayedEmail(state, a)).toBe(false);
    expect(isSaving(state, 'a')).toBe(true);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: null, seq: 2 });
    expect(displayedEmail(state, a)).toBe(false);
    const b = source('b', { email: true, fallback: true });
    expect(displayedEmail(loaded([b]), b)).toBe(true);
  });

  it('applies a success and clears the pending row', () => {
    let state = loaded([source('a')]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: true, seq: 1 });
    state = notificationDefaultsReducer(state, {
      type: 'succeeded',
      source: 'a',
      data: data([source('a', { email: true, overridden: true })]),
    });
    expect(state.data?.sources[0]).toMatchObject({ email: true, overridden: true });
    expect(isSaving(state, 'a')).toBe(false);
    expect(state.appliedSeq).toBe(1);
  });

  it('a late response never undoes another row that was saved after it was sent', () => {
    let state = loaded([source('a'), source('b')]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: true, seq: 1 });
    state = notificationDefaultsReducer(state, { type: 'started', source: 'b', email: true, seq: 2 });
    // B answers first and already includes B's change; A's older answer still shows B as saved-off.
    state = notificationDefaultsReducer(state, {
      type: 'succeeded',
      source: 'b',
      data: data([source('a'), source('b', { email: true, overridden: true })]),
    });
    state = notificationDefaultsReducer(state, {
      type: 'succeeded',
      source: 'a',
      data: data([source('a', { email: true, overridden: true }), source('b')]),
    });
    expect(state.data?.sources.map((s) => [s.source, s.email])).toEqual([
      ['a', true],
      ['b', true],
    ]);
    expect(state.appliedSeq).toBe(2);
  });

  it('a pending row keeps its asked-for value when another response lands', () => {
    let state = loaded([source('a'), source('b')]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: true, seq: 1 });
    state = notificationDefaultsReducer(state, { type: 'started', source: 'b', email: true, seq: 2 });
    state = notificationDefaultsReducer(state, {
      type: 'succeeded',
      source: 'b',
      data: data([source('a'), source('b', { email: true, overridden: true })]),
    });
    const a = state.data?.sources[0];
    expect(a && displayedEmail(state, a)).toBe(true);
    expect(isSaving(state, 'a')).toBe(true);
  });

  it('a failure reverts only that row and records its message', () => {
    let state = loaded([source('a'), source('b')]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: true, seq: 1 });
    state = notificationDefaultsReducer(state, { type: 'started', source: 'b', email: true, seq: 2 });
    state = notificationDefaultsReducer(state, { type: 'failed', source: 'a', message: 'Could not change that default.' });
    const a = state.data?.sources[0];
    expect(a && displayedEmail(state, a)).toBe(false);
    expect(state.errors['a']).toBe('Could not change that default.');
    expect(isSaving(state, 'b')).toBe(true);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: true, seq: 3 });
    expect(state.errors['a']).toBeUndefined();
  });
});

describe('NotificationDefaultsList rendering', () => {
  function render(state: NotificationDefaultsState, canSave = true): string {
    return renderToStaticMarkup(
      <NotificationDefaultsList state={state} canSave={canSave} onToggle={() => undefined} onReset={() => undefined} />,
    );
  }

  it('renders the intro and one switch per source', () => {
    const html = render(loaded([source('a'), source('b', { email: true })]));
    expect(html).toContain('Whether new notifications are also emailed, for people who have not chosen for themselves.');
    expect(html).toContain('Source a');
    expect(html).toContain('Source b');
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).toContain('aria-checked="true"');
    expect(html).not.toContain('Email is not set up');
    expect(html).not.toContain('Reset');
  });

  it('says email is not set up, with the switches still usable', () => {
    const html = render(loaded([source('a')], false));
    expect(html).toContain('Email is not set up on this server, so nothing is sent yet.');
    expect(html).not.toContain('disabled=""');
  });

  it('shows the empty message', () => {
    expect(render(loaded([]))).toContain('No connected service sends notifications.');
  });

  it('marks an overridden row with a Reset button', () => {
    const html = render(loaded([source('a', { email: true, overridden: true })]));
    expect(html).toContain('Changed from the built-in default');
    expect(html).toContain('>Reset<');
  });

  it('locks only the row that is saving', () => {
    let state = loaded([source('a'), source('b')]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: true, seq: 1 });
    const html = render(state);
    const rows = html.split('<li').slice(1);
    expect(rows[0]).toContain('disabled=""');
    expect(rows[0]).toContain('aria-busy="true"');
    expect(rows[1]).not.toContain('disabled=""');
  });

  it('keeps Reset mounted and disabled while an overridden row is saving', () => {
    let state = loaded([source('a', { email: true, overridden: true })]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: null, seq: 1 });
    const html = render(state);
    expect(html).toContain('>Reset<');
    expect(html).toMatch(/disabled=""[^>]*>Reset</);
  });

  it('reserves the override footer slot height on non-overridden rows', () => {
    const html = render(loaded([source('a', { email: false, overridden: false })]));
    expect(html).toContain('invisible');
    expect(html).not.toContain('>Reset<');
  });

  it('does not render an inline alert on a row when a save fails (errors go to toast)', () => {
    let state = loaded([source('a')]);
    state = notificationDefaultsReducer(state, { type: 'started', source: 'a', email: true, seq: 1 });
    state = notificationDefaultsReducer(state, { type: 'failed', source: 'a', message: 'Could not change that default. boom' });
    const html = render(state);
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('Could not change that default. boom');
  });

  it('disables switches without a session token', () => {
    expect(render(loaded([source('a')]), false)).toContain('disabled=""');
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('notification defaults API', () => {
  it('fetchNotificationDefaults GETs and parses', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(data([source('a')])));
    const result = await fetchNotificationDefaults(fetchImpl);
    expect(result.sources[0]?.source).toBe('a');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/notifications/defaults');
    expect(init?.method).toBe('GET');
  });

  it('updateNotificationDefault PUTs the value with the CSRF header and an encoded source', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(data([source('a/b')])));
    await updateNotificationDefault('a/b', true, 'tok', fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/notifications/defaults/a%2Fb');
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toMatchObject({ 'X-CSRF-Token': 'tok', 'Content-Type': 'application/json' });
    expect(init?.body).toBe(JSON.stringify({ email: true }));
  });

  it('sends null to reset', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(data([])));
    await updateNotificationDefault('a', null, 'tok', fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ email: null }));
  });

  it('rejects with the server message on failure', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ error: 'Unknown notification source' }), { status: 404, headers: { 'Content-Type': 'application/json' } }));
    await expect(updateNotificationDefault('x', true, 't', fetchImpl)).rejects.toThrow('Unknown notification source');
  });
});
