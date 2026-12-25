import { renderToStaticMarkup } from 'react-dom/server';
import { Puzzle } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { SettingsView, ServicesView, filterSettingsSections } from '../views';
import {
  SETTINGS_SECTION_ANNOUNCEMENTS,
  SETTINGS_SECTION_BRANDING,
  SETTINGS_SECTION_CONNECTIONS,
  SETTINGS_SECTION_FEATURES,
  SETTINGS_SECTION_GENERAL,
  SETTINGS_SECTION_NOTIFICATIONS,
  SETTINGS_SECTION_SIGNIN,
  SETTINGS_SECTION_USERS,
  SETTINGS_SECTION_WELCOME_CARDS,
  createDefaultSettingsSections,
  createSettingsSectionRegistry,
  type SettingsSectionDef,
} from '../../settings';

vi.mock('../../services', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchServices: vi.fn(() => Promise.resolve([])),
    fetchAdminServices: vi.fn(() => Promise.resolve([])),
  };
});

vi.mock('../../settings/SignInSecuritySection', () => ({
  SignInSecuritySection: ({ csrfToken }: { csrfToken: string | null }) => (
    <div data-signin-security={csrfToken ?? ''} />
  ),
}));

const NONE: ReadonlySet<string> = new Set<string>();

function render(props: Partial<React.ComponentProps<typeof SettingsView>> = {}): string {
  return renderToStaticMarkup(
    <SettingsView csrfToken="t" userId={1} availableFeatures={NONE} {...props} />,
  );
}

function fake(overrides: Partial<SettingsSectionDef> = {}): SettingsSectionDef {
  return {
    id: 'fake',
    label: 'Fake Integration',
    description: 'A second registered section.',
    icon: Puzzle,
    order: 50,
    render: () => <p>fake-body</p>,
    ...overrides,
  };
}

describe('SettingsView features tab', () => {
  it('lists Features between Connections and Users with a description tooltip', () => {
    const html = render();
    const connections = html.indexOf('>Connections<');
    const features = html.indexOf('>Features<');
    const users = html.indexOf('>Users<');
    expect(features).toBeGreaterThan(connections);
    expect(users).toBeGreaterThan(features);
    expect(html).toContain('title="Switch set-up features on or off for everyone."');
  });

  it('opens the Features section by deep link without a second visible heading', () => {
    const html = render({ initialSection: 'features' });
    expect(html).toContain('<h2 class="sr-only">Features</h2>');
    expect(html).toContain('Loading features…');
    expect(html).not.toContain('Services are set up with environment variables');
  });

  it('hands every section the feature-change callback and a section opener', () => {
    const seen: Array<{ changed: unknown; open: unknown }> = [];
    const sections = createSettingsSectionRegistry();
    sections.register(
      fake({
        id: 'probe',
        order: 1,
        render: (props) => {
          seen.push({ changed: props.onFeaturesChanged, open: props.openSection });
          return <p>probe-body</p>;
        },
      }),
    );
    const onFeaturesChanged = vi.fn();
    render({ sections, initialSection: 'probe', onFeaturesChanged });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.changed).toBe(onFeaturesChanged);
    expect(typeof seen[0]?.open).toBe('function');
  });
});

describe('SettingsView', () => {
  it('registers the 9 grouped default sections in order with Launchpad and Welcome cards', () => {
    const sections = createDefaultSettingsSections().list(NONE);
    expect(sections.map((s) => s.id)).toEqual([
      SETTINGS_SECTION_GENERAL,
      SETTINGS_SECTION_WELCOME_CARDS,
      SETTINGS_SECTION_CONNECTIONS,
      SETTINGS_SECTION_FEATURES,
      SETTINGS_SECTION_USERS,
      SETTINGS_SECTION_SIGNIN,
      SETTINGS_SECTION_NOTIFICATIONS,
      SETTINGS_SECTION_ANNOUNCEMENTS,
      SETTINGS_SECTION_BRANDING,
    ]);
  });

  it('renders both the mobile chip strip and the desktop left rail with all 9 sections', () => {
    const html = render();
    expect(html).toContain('role="tablist"');
    expect(html).toContain('<nav aria-label="Settings sections"');
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain('>General<');

    // Every default section appears in both the mobile tab strip and desktop left rail.
    for (const label of [
      'Launchpad',
      'Welcome cards',
      'Connections',
      'Features',
      'Users',
      'Sign-in',
      'Notifications',
      'Announcements',
      'Branding',
    ]) {
      expect(html.match(new RegExp(`>${label}<`, 'g'))?.length).toBeGreaterThanOrEqual(2);
    }

    const launchpad = html.indexOf('>Launchpad<');
    const welcomeCards = html.indexOf('>Welcome cards<');
    const connections = html.indexOf('>Connections<');
    const features = html.indexOf('>Features<');
    const users = html.indexOf('>Users<');
    const signIn = html.indexOf('>Sign-in<');
    const notifications = html.indexOf('>Notifications<');
    const announcements = html.indexOf('>Announcements<');
    const branding = html.indexOf('>Branding<');
    expect(launchpad).toBeGreaterThan(-1);
    expect(welcomeCards).toBeGreaterThan(launchpad);
    expect(connections).toBeGreaterThan(welcomeCards);
    expect(features).toBeGreaterThan(connections);
    expect(users).toBeGreaterThan(features);
    expect(signIn).toBeGreaterThan(users);
    expect(notifications).toBeGreaterThan(signIn);
    expect(announcements).toBeGreaterThan(notifications);
    expect(branding).toBeGreaterThan(announcements);
  });

  it('renders an accessible labelled search input and filters sections by label or description', () => {
    const all = createDefaultSettingsSections().list(NONE);
    expect(filterSettingsSections(all, '')).toHaveLength(9);
    expect(filterSettingsSections(all, '   ')).toHaveLength(9);
    expect(filterSettingsSections(all, 'welcome').map((s) => s.id)).toEqual([
      SETTINGS_SECTION_WELCOME_CARDS,
    ]);
    expect(filterSettingsSections(all, 'USER').map((s) => s.id)).toEqual([SETTINGS_SECTION_USERS]);
    expect(filterSettingsSections(all, 'request limits').map((s) => s.id)).toEqual([
      SETTINGS_SECTION_USERS,
    ]);
    expect(filterSettingsSections(all, 'logo').map((s) => s.id)).toEqual([
      SETTINGS_SECTION_BRANDING,
    ]);
    expect(filterSettingsSections(all, 'no-such-setting')).toHaveLength(0);

    const unfilteredHtml = render();
    expect(unfilteredHtml).toContain('type="search"');
    expect(unfilteredHtml).toContain('name="settings-search"');
    expect(unfilteredHtml).toContain('Search settings</label>');

    const filteredHtml = render({ initialQuery: 'request limits' });
    expect(filteredHtml).toContain('>Users<');
    expect(filteredHtml).not.toContain('>Connections<');
    expect(filteredHtml).not.toContain('>Branding<');
    expect(filteredHtml).toContain('<h2 class="sr-only">Users</h2>');

    const emptyHtml = render({ initialQuery: 'zzzz-unmatched' });
    expect(emptyHtml).toContain('No matching sections.');
    expect(emptyHtml).toContain('zzzz-unmatched');
  });

  it('shows Launchpad by default at id general without Onboarding or Sign-in security content', () => {
    const html = render();
    expect(html).toContain('<h2 class="sr-only">Launchpad</h2>');
    expect(html).not.toContain('aria-label="Loading site identity"');
    expect(html).not.toContain('Loading general settings…');
    expect(html).toContain('Launchpad cards');
    expect(html).toContain('Add service');
    expect(html).not.toContain('New card');
    expect(html).not.toContain('data-signin-security');
    expect(html).not.toContain('Services are set up with environment variables on your server');
    expect(html).toContain('title="Service cards on the launchpad."');
  });

  it('opens Welcome cards by deep link with Onboarding content only', () => {
    const html = render({ initialSection: SETTINGS_SECTION_WELCOME_CARDS });
    expect(html).toContain('<h2 class="sr-only">Welcome cards</h2>');
    expect(html).toContain('title="Cards shown to people until they act on or dismiss them."');
    expect(html).toContain('New card');
    expect(html).not.toContain('Launchpad cards');
  });

  it('renders Sign-in security block above Sign-in settings in the Sign-in section', () => {
    const html = render({ initialSection: SETTINGS_SECTION_SIGNIN });
    expect(html).toContain('<h2 class="sr-only">Sign-in</h2>');
    const securityAt = html.indexOf('data-signin-security="t"');
    const oidcAt = html.indexOf('aria-label="Loading sign-in settings"');
    expect(securityAt).toBeGreaterThan(-1);
    expect(oidcAt).toBeGreaterThan(securityAt);
  });

  it('opens Users by deep link with its grouped description and composite content', () => {
    const html = render({ initialSection: 'users' });
    expect(html).toContain('title="Members, feature access, and request limits."');
    expect(html).toContain('<h2 class="sr-only">Users</h2>');
    expect(html).toContain('Loading feature access…');
    expect(html).toContain('Loading request limits…');
  });

  it('lists Notifications between Users and Branding and opens it by deep link', () => {
    const html = render({ initialSection: 'notifications' });
    expect(html.indexOf('>Notifications<')).toBeGreaterThan(html.indexOf('>Users<'));
    expect(html.indexOf('>Notifications<')).toBeLessThan(html.indexOf('>Branding<'));
    expect(html).toContain('title="Which notifications are emailed by default."');
    expect(html).toContain('<h2 class="sr-only">Notifications</h2>');
    expect(html).toContain('Loading notification defaults…');
  });

  it('opens Connections by deep link', () => {
    const html = render({ initialSection: 'connections' });
    expect(html).toContain('<h2 class="sr-only">Connections</h2>');
    expect(html).toContain('Services are set up with environment variables on your server');
    expect(html).not.toContain('Launchpad cards');
  });

  it('hands every section the app-info callback and the available features', () => {
    const seen: Array<{ info: unknown; features: unknown }> = [];
    const sections = createSettingsSectionRegistry();
    sections.register(
      fake({
        id: 'probe',
        order: 1,
        render: (props) => {
          seen.push({ info: props.onAppInfoChanged, features: props.availableFeatures });
          return <p>probe-body</p>;
        },
      }),
    );
    const onAppInfoChanged = vi.fn();
    const availableFeatures = new Set(['music']);
    render({ sections, initialSection: 'probe', onAppInfoChanged, availableFeatures });
    expect(seen[0]?.info).toBe(onAppInfoChanged);
    expect(seen[0]?.features).toBe(availableFeatures);
  });

  it('honours initialSection for Branding and mounts Theme, Site identity, and Branding uploads in order', () => {
    const html = render({ initialSection: 'branding' });
    expect(html).toContain('<h2 class="sr-only">Branding</h2>');
    expect(html).toContain('title="Theme, logo, and site identity."');
    const themeAt = html.indexOf('aria-label="Theme"');
    const siteIdentityAt = html.indexOf('aria-label="Loading site identity"');
    const brandingAt = html.indexOf('aria-label="Loading branding assets"');
    expect(themeAt).toBeGreaterThan(-1);
    expect(siteIdentityAt).toBeGreaterThan(themeAt);
    expect(brandingAt).toBeGreaterThan(siteIdentityAt);
    expect(html).not.toContain('Launchpad cards');
  });

  it('falls back to the first visible section for an unknown id', () => {
    const html = render({ initialSection: 'nope' });
    expect(html).toContain('<h2 class="sr-only">Launchpad</h2>');
  });

  it('renders a registered fake section through the registry', () => {
    const sections = createDefaultSettingsSections();
    sections.register(fake());
    const html = render({ sections, initialSection: 'fake' });
    expect(html).toContain('Fake Integration');
    expect(html).toContain('fake-body');
  });

  it('rejects a duplicate section id', () => {
    const registry = createSettingsSectionRegistry();
    registry.register(fake());
    expect(() => registry.register(fake())).toThrow(/already registered/);
  });

  it('hides a section whose feature is unmet and falls back', () => {
    const sections = createSettingsSectionRegistry();
    sections.register(fake({ id: 'a', label: 'Always', order: 10, render: () => <p>always-body</p> }));
    sections.register(
      fake({ id: 'gated', label: 'Gated', order: 20, requiresAnyFeature: ['music'], render: () => <p>gated-body</p> }),
    );
    const hidden = render({ sections, initialSection: 'gated' });
    expect(hidden).not.toContain('>Gated<');
    expect(hidden).toContain('always-body');
    const shown = render({ sections, initialSection: 'gated', availableFeatures: new Set(['music']) });
    expect(shown).toContain('>Gated<');
    expect(shown).toContain('gated-body');
  });
});

describe('ServicesView for an admin', () => {
  it('has no Manage button', () => {
    const html = renderToStaticMarkup(<ServicesView isAdmin csrfToken="t" userId={1} />);
    expect(html).toContain('aria-label="Filter services"');
    expect(html).not.toContain('Manage');
    expect(html).not.toContain('Back to Launchpad');
  });
});
