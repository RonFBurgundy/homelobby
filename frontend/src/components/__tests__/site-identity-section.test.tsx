import { renderToStaticMarkup } from 'react-dom/server';
import { Compass, Settings } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import type { AdminGeneralSettings } from '@homelobby/shared';
import { SiteIdentityForm, SiteIdentitySection } from '../../settings/SiteIdentitySection';
import {
  buildGeneralPatch,
  draftFromSettings,
  isGeneralChanged,
  isGeneralValid,
  landingOptions,
  showsServerDefault,
  validateName,
  withNameText,
  withServerDefault,
} from '../../settings/generalFormState';
import { fetchGeneralSettings, updateGeneralSettings } from '../../services/generalSettingsApi';
import { visibleNavItems } from '../../pages/visibility';
import type { PageDef } from '../../pages/types';

function settings(over: Partial<AdminGeneralSettings> = {}): AdminGeneralSettings {
  return {
    appName: { value: 'Home Lobby', fallback: 'Home Lobby', overridden: false },
    landingPage: null,
    requireAdminMfa: false,
    trustProviderMfa: true,
    ...over,
  };
}

function overridden(): AdminGeneralSettings {
  return settings({ appName: { value: 'Our Place', fallback: 'Home Lobby', overridden: true }, landingPage: 'services' });
}

function page(over: Partial<PageDef> & { id: string }): PageDef {
  return {
    label: over.id,
    description: '',
    group: 'homelab',
    icon: Compass,
    order: 10,
    render: () => null,
    ...over,
  };
}

describe('patch building', () => {
  const base = settings();
  const draft = draftFromSettings(base);

  it('starts unchanged with no patch', () => {
    expect(buildGeneralPatch(draft, base)).toBeNull();
    expect(isGeneralChanged(draft, base)).toBe(false);
  });

  it('sends only the name when only the name changed, trimmed', () => {
    expect(buildGeneralPatch(withNameText(draft, '  Our Place  '), base)).toEqual({
      appName: { source: 'custom', value: 'Our Place' },
    });
  });

  it('sends nothing when the trimmed name equals the saved one', () => {
    expect(buildGeneralPatch(withNameText(draft, ' Home Lobby '), base)).toBeNull();
  });

  it('sends only the landing page when only it changed, and null for automatic', () => {
    expect(buildGeneralPatch({ ...draft, landing: 'services' }, base)).toEqual({ landingPage: 'services' });
    const saved = overridden();
    expect(buildGeneralPatch({ ...draftFromSettings(saved), landing: '' }, saved)).toEqual({ landingPage: null });
  });

  it('sends both fields when both changed', () => {
    expect(buildGeneralPatch({ ...withNameText(draft, 'X'), landing: 'services' }, base)).toEqual({
      appName: { source: 'custom', value: 'X' },
      landingPage: 'services',
    });
  });

  it('sends { source: env } for the server default only while the name is overridden', () => {
    const saved = overridden();
    const back = withServerDefault(draftFromSettings(saved), saved);
    expect(back.nameText).toBe('Home Lobby');
    expect(buildGeneralPatch(back, saved)).toEqual({ appName: { source: 'env' } });
    const plain = withServerDefault(withNameText(draft, 'Typed'), base);
    expect(buildGeneralPatch(plain, base)).toBeNull();
  });

  it('typing after the server default cancels the reset', () => {
    const saved = overridden();
    const back = withServerDefault(draftFromSettings(saved), saved);
    const typed = withNameText(back, 'Another');
    expect(typed.useDefault).toBe(false);
    expect(buildGeneralPatch(typed, saved)).toEqual({ appName: { source: 'custom', value: 'Another' } });
  });
});

describe('name validation', () => {
  const draft = draftFromSettings(settings());
  it('refuses blank and whitespace-only names', () => {
    expect(validateName(withNameText(draft, ''))).toBe('Enter a name.');
    expect(validateName(withNameText(draft, '   '))).toBe('Enter a name.');
    expect(isGeneralValid(withNameText(draft, '   '))).toBe(false);
  });

  it('allows exactly 64 characters after trimming and refuses 65', () => {
    expect(validateName(withNameText(draft, ` ${'a'.repeat(64)} `))).toBeNull();
    expect(validateName(withNameText(draft, 'a'.repeat(65)))).toBe('Use 64 characters or fewer.');
  });

  it('refuses control characters and line breaks', () => {
    expect(validateName(withNameText(draft, 'a\nb'))).toBe('Do not use control characters or line breaks.');
    expect(validateName(withNameText(draft, 'a\u0007b'))).toBe('Do not use control characters or line breaks.');
  });

  it('does not validate the text while using the server default', () => {
    expect(validateName({ ...draft, nameText: '', useDefault: true })).toBeNull();
  });
});

describe('server default button', () => {
  const base = settings();
  it('is hidden until the name is edited', () => {
    expect(showsServerDefault(draftFromSettings(base), base)).toBe(false);
    expect(showsServerDefault(withNameText(draftFromSettings(base), 'Other'), base)).toBe(true);
  });
  it('shows while overridden and hides once pressed', () => {
    const saved = overridden();
    expect(showsServerDefault(draftFromSettings(saved), saved)).toBe(true);
    expect(showsServerDefault(withServerDefault(draftFromSettings(saved), saved), saved)).toBe(false);
  });
});

describe('opening page options', () => {
  const pages = [
    page({ id: 'discover', label: 'Discover' }),
    page({ id: 'services', label: 'Services' }),
    page({ id: 'settings', label: 'Settings', adminOnly: true, icon: Settings }),
    page({ id: 'account', label: 'Account', hiddenFromMenu: true }),
    page({ id: 'comics', label: 'Comics', requiresAnyFeature: ['comics'] }),
  ];

  function optionsFor(available: string[], saved: string | null) {
    const visible = visibleNavItems(pages, new Set(available), [], 'user');
    return landingOptions(visible, saved, pages);
  }

  it('starts with automatic, then only user-visible menu pages', () => {
    const options = optionsFor([], null);
    expect(options.map((o) => o.value)).toEqual(['', 'discover', 'services']);
    expect(options[0]?.label).toBe('Automatic (Discover, or Services without media)');
  });

  it('adds a page once its feature is available', () => {
    expect(optionsFor(['comics'], null).map((o) => o.value)).toContain('comics');
  });

  it('keeps a saved page that is no longer available, labelled', () => {
    const options = optionsFor([], 'comics');
    expect(options.at(-1)).toEqual({ value: 'comics', label: 'Comics (not available)' });
  });

  it('labels a saved admin-only or hidden page as not available', () => {
    expect(optionsFor([], 'settings').at(-1)?.label).toBe('Settings (not available)');
    expect(optionsFor([], 'account').at(-1)?.label).toBe('Account (not available)');
  });

  it('shows an invented page by its id', () => {
    expect(optionsFor([], 'ghost').at(-1)).toEqual({ value: 'ghost', label: 'ghost (not available)' });
  });

  it('does not duplicate an available saved page', () => {
    expect(optionsFor([], 'services').filter((o) => o.value === 'services')).toHaveLength(1);
  });
});

describe('SiteIdentityForm rendering', () => {
  const base = settings();
  const options = landingOptions([page({ id: 'services', label: 'Services' })], null);

  function render(over: Partial<React.ComponentProps<typeof SiteIdentityForm>> = {}): string {
    return renderToStaticMarkup(
      <SiteIdentityForm
        settings={base}
        draft={draftFromSettings(base)}
        options={options}
        saving={false}
        canSave
        onChange={() => undefined}
        onSave={() => undefined}
        {...over}
      />,
    );
  }

  it('renders labelled fields, Site identity heading, and hints', () => {
    const html = render();
    expect(html).toContain('aria-labelledby="general-title"');
    expect(html).toContain('>Site identity<');
    expect(html).toContain('for="general-app-name"');
    expect(html).toContain('>App name<');
    expect(html).toContain('for="general-landing"');
    expect(html).toContain('>Opening page<');
    expect(html).toContain('The name under an installed app icon does not change.');
    expect(html).toContain('Used when someone opens the app without a link to a specific page.');
    expect(html).toContain('Automatic (Discover, or Services without media)');
    expect(html).not.toContain('Use server default');
  });

  it('shows the server default button with its fallback while overridden', () => {
    const saved = overridden();
    const html = render({ settings: saved, draft: draftFromSettings(saved) });
    expect(html).toContain('Use server default (Home Lobby)');
  });

  it('disables Save while unchanged and enables it after an edit', () => {
    expect(render()).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
    const edited = withNameText(draftFromSettings(base), 'Other');
    expect(render({ draft: edited })).not.toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
  });

  it('disables Save and shows the error for an invalid name', () => {
    const html = render({ draft: withNameText(draftFromSettings(base), 'a'.repeat(70)) });
    expect(html).toContain('Use 64 characters or fewer.');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
  });

  it('locks every control while saving', () => {
    const html = render({ saving: true, draft: withNameText(draftFromSettings(overridden()), 'Z'), settings: overridden() });
    expect(html).toContain('Saving…');
    expect(html).toMatch(/<input[^>]*disabled=""/);
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use server default/);
  });

  it('renders no inline saved/error banner and reserves slots for validation and server-default button', () => {
    const html = render();
    expect(html).toContain('min-h-[1.25rem]');
    expect(html).toContain('min-h-[2.75rem]');
    expect(html).toContain('uppercase tracking-wider');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
  });

  it('cannot save without a session token', () => {
    const html = render({ canSave: false, draft: withNameText(draftFromSettings(base), 'Other') });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
  });
});

describe('SiteIdentitySection initial render', () => {
  it('renders a skeleton placeholder while fetching settings', () => {
    const html = renderToStaticMarkup(
      <SiteIdentitySection
        csrfToken="tok"
        availableFeatures={new Set<string>()}
        onAppInfoChanged={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Loading site identity"');
    expect(html).toContain('animate-pulse');
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('general settings API', () => {
  it('fetchGeneralSettings GETs and parses', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(overridden()));
    const result = await fetchGeneralSettings(fetchImpl);
    expect(result.appName.value).toBe('Our Place');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/general');
    expect(init?.method).toBe('GET');
  });

  it('updateGeneralSettings PUTs the patch with the CSRF header', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(settings()));
    const patch = { appName: { source: 'env' as const } };
    const result = await updateGeneralSettings(patch, 'tok', fetchImpl);
    expect(result.landingPage).toBeNull();
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/admin/general');
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toMatchObject({ 'X-CSRF-Token': 'tok', 'Content-Type': 'application/json' });
    expect(init?.body).toBe(JSON.stringify(patch));
  });

  it('rejects with the server message on failure', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ error: 'Invalid general settings' }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
    await expect(updateGeneralSettings({ landingPage: null }, 't', fetchImpl)).rejects.toThrow('Invalid general settings');
  });

  it('rejects a malformed response', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ nope: true }));
    await expect(fetchGeneralSettings(fetchImpl)).rejects.toThrow();
  });
});
