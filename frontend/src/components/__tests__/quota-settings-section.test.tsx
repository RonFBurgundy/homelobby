import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminQuotaIntegration } from '@homelobby/shared';
import { QuotaCards, type QuotaCardStatus } from '../../settings/QuotasSection';
import {
  buildQuotaPatch,
  draftFromIntegration,
  isDraftChanged,
  isDraftValid,
  validateLimitText,
  validateWindowText,
  withLimitMode,
  withWindowMode,
  type QuotaDraft,
} from '../../settings/quotaFormState';
import { fetchAdminQuotas, updateQuota } from '../../services/quotaSettingsApi';

function integration(over: Partial<AdminQuotaIntegration> = {}): AdminQuotaIntegration {
  return {
    integration: 'alpha',
    label: 'Alpha Service',
    days: 7,
    fallbackDays: 7,
    daysOverridden: false,
    kinds: [
      { kind: 'movie', label: 'Movies', limit: 5, fallback: 5, overridden: false },
      { kind: 'show', label: 'Shows', limit: null, fallback: null, overridden: false },
    ],
    ...over,
  };
}

function withKind(item: AdminQuotaIntegration, kind: string, over: Partial<AdminQuotaIntegration['kinds'][number]>): AdminQuotaIntegration {
  return { ...item, kinds: item.kinds.map((k) => (k.kind === kind ? { ...k, ...over } : k)) };
}

function edit(draft: QuotaDraft, kind: string, next: { mode: 'default' | 'unlimited' | 'custom'; text: string }): QuotaDraft {
  return { ...draft, limits: { ...draft.limits, [kind]: next } };
}

describe('draft and patch', () => {
  const item = integration();
  const base = draftFromIntegration(item);

  it('starts unchanged with no patch', () => {
    expect(isDraftChanged(base, base)).toBe(false);
    expect(buildQuotaPatch(base, base)).toBeNull();
  });

  it('maps overridden values to unlimited and custom drafts', () => {
    const d = draftFromIntegration({
      ...withKind(withKind(item, 'movie', { overridden: true, limit: 3 }), 'show', { overridden: true, limit: null }),
      days: 30,
      daysOverridden: true,
    });
    expect(d.limits.movie).toEqual({ mode: 'custom', text: '3' });
    expect(d.limits.show).toEqual({ mode: 'unlimited', text: '' });
    expect(d.window).toEqual({ mode: 'custom', text: '30' });
  });

  it('sends only the changed field', () => {
    const patch = buildQuotaPatch(edit(base, 'movie', { mode: 'custom', text: '9' }), base);
    expect(patch).toEqual({ limits: { movie: { source: 'custom', value: 9 } } });
  });

  it('sends null for unlimited, not env', () => {
    const patch = buildQuotaPatch(edit(base, 'movie', { mode: 'unlimited', text: '' }), base);
    expect(patch).toEqual({ limits: { movie: { source: 'custom', value: null } } });
  });

  it('sends { source: env } when going back to default', () => {
    const overridden = draftFromIntegration({
      ...withKind(item, 'movie', { overridden: true, limit: 3 }),
      days: 30,
      daysOverridden: true,
    });
    const back = { ...edit(overridden, 'movie', { mode: 'default', text: '' }), window: { mode: 'default' as const, text: '' } };
    expect(buildQuotaPatch(back, overridden)).toEqual({
      days: { source: 'env' },
      limits: { movie: { source: 'env' } },
    });
  });

  it('sends the window alone when only it changes', () => {
    const patch = buildQuotaPatch({ ...base, window: { mode: 'custom', text: '14' } }, base);
    expect(patch).toEqual({ days: { source: 'custom', value: 14 } });
  });

  it('treats the same number typed differently as unchanged', () => {
    const overridden = draftFromIntegration(withKind(item, 'movie', { overridden: true, limit: 3 }));
    const same = edit(overridden, 'movie', { mode: 'custom', text: ' 03 ' });
    expect(isDraftChanged(same, overridden)).toBe(false);
    expect(buildQuotaPatch(same, overridden)).toBeNull();
  });

  it('counts a switch to custom with the default number as a change', () => {
    const d = edit(base, 'movie', { mode: 'custom', text: '5' });
    expect(isDraftChanged(d, base)).toBe(true);
  });

  it('never turns an empty custom field into a patch', () => {
    const d = edit(base, 'movie', { mode: 'custom', text: '' });
    expect(isDraftValid(d)).toBe(false);
    expect(buildQuotaPatch(d, base)).toBeNull();
  });
});

describe('validation', () => {
  it.each([
    ['', false],
    ['  ', false],
    ['-1', false],
    ['1.5', false],
    ['abc', false],
    ['0', true],
    ['10000', true],
    ['10001', false],
  ])('limit %j valid=%s', (text, ok) => {
    expect(validateLimitText(text) === null).toBe(ok);
  });

  it.each([
    ['', false],
    ['0', false],
    ['1', true],
    ['365', true],
    ['366', false],
    ['1.5', false],
  ])('window %j valid=%s', (text, ok) => {
    expect(validateWindowText(text) === null).toBe(ok);
  });

  it('ignores the text of non-custom modes', () => {
    const base = draftFromIntegration(integration());
    expect(isDraftValid(edit(base, 'movie', { mode: 'unlimited', text: 'junk' }))).toBe(true);
  });
});

function render(
  items: readonly AdminQuotaIntegration[],
  opts: { drafts?: Record<string, QuotaDraft>; statuses?: Record<string, QuotaCardStatus>; canSave?: boolean } = {},
): string {
  return renderToStaticMarkup(
    <QuotaCards
      integrations={items}
      drafts={opts.drafts ?? {}}
      statuses={opts.statuses ?? {}}
      canSave={opts.canSave ?? true}
      onChange={() => undefined}
      onSave={() => undefined}
    />,
  );
}

describe('QuotaCards rendering', () => {
  it('shows intro text and the default values', () => {
    const html = render([integration({ fallbackDays: 7 })]);
    expect(html).toContain('Limits apply to each user. Admins are exempt.');
    expect(html).toContain('Server default (5)');
    expect(html).toContain('Server default (unlimited)');
    expect(html).toContain('Server default (7 days)');
    expect(html).toContain('Alpha Service');
  });

  it('says so when no integration uses limits', () => {
    expect(render([])).toContain('No connected service uses Home Lobby request limits.');
  });

  it('renders an unlimited override and a custom one with its number', () => {
    const item = withKind(withKind(integration(), 'movie', { overridden: true, limit: 12 }), 'show', {
      overridden: true,
      limit: null,
    });
    const html = render([item]);
    expect(html).toContain('value="12"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toMatch(/<option value="unlimited" selected="">/);
    expect(html).toMatch(/<option value="custom" selected="">/);
  });

  it('explains a limit of zero', () => {
    const html = render([withKind(integration(), 'movie', { overridden: true, limit: 0 })]);
    expect(html).toContain('Requests of this kind are turned off.');
    expect(render([integration()])).not.toContain('turned off');
  });

  it('renders an invented integration with no special casing', () => {
    const invented = integration({
      integration: 'zeta_9',
      label: 'Zeta Nine',
      fallbackDays: 1,
      kinds: [{ kind: 'gizmo', label: 'Gizmos', limit: 2, fallback: 2, overridden: false }],
    });
    const html = render([invented]);
    expect(html).toContain('Zeta Nine');
    expect(html).toContain('Gizmos');
    expect(html).toContain('Server default (2)');
    expect(html).toContain('Server default (1 day)');
    expect(html).toContain('id="quota-zeta_9-gizmo-mode"');
  });

  it('uses real labels and links an error with aria-describedby', () => {
    const base = draftFromIntegration(integration());
    const bad = edit(base, 'movie', { mode: 'custom', text: '-1' });
    const html = render([integration()], { drafts: { alpha: bad } });
    expect(html).toContain('for="quota-alpha-movie-mode"');
    expect(html).toContain('for="quota-alpha-movie-value"');
    expect(html).toContain('aria-describedby="quota-alpha-movie-error"');
    expect(html).toContain('id="quota-alpha-movie-error"');
    expect(html).toContain('h-11');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it('disables Save while unchanged, invalid, saving or without a token', () => {
    const item = integration();
    const base = draftFromIntegration(item);
    const saveDisabled = (html: string): boolean => /<button[^>]*disabled=""[^>]*>(Save|Saving…)</.test(html);
    expect(saveDisabled(render([item]))).toBe(true);
    const changed = edit(base, 'movie', { mode: 'custom', text: '9' });
    expect(saveDisabled(render([item], { drafts: { alpha: changed } }))).toBe(false);
    expect(saveDisabled(render([item], { drafts: { alpha: changed }, canSave: false }))).toBe(true);
    const invalid = edit(base, 'movie', { mode: 'custom', text: '' });
    expect(saveDisabled(render([item], { drafts: { alpha: invalid } }))).toBe(true);
    const saving = { alpha: { saving: true, saved: false, error: null } };
    expect(saveDisabled(render([item], { drafts: { alpha: changed }, statuses: saving }))).toBe(true);
  });

  it('does not render inline Saved status or error alert banners (handled via toast)', () => {
    const a = integration();
    const b = integration({ integration: 'beta', label: 'Beta' });
    const html = render([a, b], {
      statuses: {
        alpha: { saving: false, saved: true, error: null },
        beta: { saving: false, saved: false, error: 'Could not save those limits. boom' },
      },
    });
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('Could not save those limits. boom');
  });

  it('reserves helper/error slot height below custom inputs to avoid layout jumps', () => {
    const item = withKind(integration(), 'movie', { overridden: true, limit: 5 });
    const html = render([item]);
    expect(html).toContain('min-h-[1.5rem]');
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('quota API', () => {
  it('fetchAdminQuotas GETs the list', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ integrations: [integration()] }));
    const list = await fetchAdminQuotas(fetchImpl);
    expect(list[0]?.integration).toBe('alpha');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/quotas');
    expect(init?.method).toBe('GET');
  });

  it('updateQuota PUTs the patch with the CSRF header', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ integrations: [integration()] }));
    const patch = { limits: { movie: { source: 'env' as const } } };
    const list = await updateQuota('a/b', patch, 'tok', fetchImpl);
    expect(list).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/quotas/a%2Fb');
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toMatchObject({ 'X-CSRF-Token': 'tok', 'Content-Type': 'application/json' });
    expect(init?.body).toBe(JSON.stringify(patch));
  });

  it('updateQuota rejects with the server message on failure', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ error: 'Unknown quota' }), { status: 404, headers: { 'Content-Type': 'application/json' } }));
    await expect(updateQuota('x', { days: { source: 'env' } }, 't', fetchImpl)).rejects.toThrow('Unknown quota');
  });
});

describe('mode helpers', () => {
  it('prefills a numeric default when switching to custom', () => {
    expect(withLimitMode({ mode: 'default', text: '' }, 'custom', 5)).toEqual({ mode: 'custom', text: '5' });
    expect(withWindowMode({ mode: 'default', text: '' }, 'custom', 7)).toEqual({ mode: 'custom', text: '7' });
  });
  it('leaves text blank for unlimited or out-of-range fallbacks', () => {
    expect(withLimitMode({ mode: 'default', text: ' ' }, 'custom', null)).toEqual({ mode: 'custom', text: '' });
    expect(withLimitMode({ mode: 'default', text: '' }, 'custom', 10001)).toEqual({ mode: 'custom', text: '' });
    expect(withWindowMode({ mode: 'default', text: '' }, 'custom', 366)).toEqual({ mode: 'custom', text: '' });
    expect(withWindowMode({ mode: 'default', text: '' }, 'custom', 0)).toEqual({ mode: 'custom', text: '' });
  });
  it('keeps existing text and non-custom switches', () => {
    expect(withLimitMode({ mode: 'default', text: '3' }, 'custom', 5)).toEqual({ mode: 'custom', text: '3' });
    expect(withWindowMode({ mode: 'default', text: '9' }, 'custom', 7)).toEqual({ mode: 'custom', text: '9' });
    expect(withLimitMode({ mode: 'custom', text: '4' }, 'unlimited', 5)).toEqual({ mode: 'unlimited', text: '4' });
  });
});

describe('saving lock and blank custom', () => {
  const controls = (html: string): string[] => html.match(/<(?:select|input)\b[^>]*>/g) ?? [];
  it('disables every control of a saving card only', () => {
    const a = integration();
    const b = integration({ integration: 'beta', label: 'Beta' });
    const custom: QuotaDraft = {
      ...draftFromIntegration(a),
      limits: { movie: { mode: 'custom', text: '1' }, show: { mode: 'custom', text: '2' } },
      window: { mode: 'custom', text: '3' },
    };
    const html = render([a, b], {
      drafts: { alpha: custom, beta: custom },
      statuses: { alpha: { saving: true, saved: false, error: null } },
    });
    const alpha = controls(html).filter((c) => c.includes('quota-alpha-'));
    const beta = controls(html).filter((c) => c.includes('quota-beta-'));
    expect(alpha).toHaveLength(6);
    expect(beta).toHaveLength(6);
    expect(alpha.every((c) => c.includes('disabled=""'))).toBe(true);
    expect(beta.some((c) => c.includes('disabled=""'))).toBe(false);
  });
  it('shows blank custom as a neutral hint, Save disabled', () => {
    const item = integration();
    const d = edit(draftFromIntegration(item), 'movie', { mode: 'custom', text: '' });
    const html = render([item], { drafts: { alpha: d } });
    expect(html).toContain('aria-describedby="quota-alpha-movie-error"');
    expect(html).not.toContain('aria-invalid');
    expect(html).toMatch(/id="quota-alpha-movie-error" class="mt-1 text-micro text-ink-secondary"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save</);
  });
  it('still shows -1 as an error with aria-invalid', () => {
    const item = integration();
    const d = edit(draftFromIntegration(item), 'movie', { mode: 'custom', text: '-1' });
    const html = render([item], { drafts: { alpha: d } });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(/id="quota-alpha-movie-error" class="mt-1 text-micro text-status-error"/);
  });
});
