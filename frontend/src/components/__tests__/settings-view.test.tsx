import { renderToStaticMarkup } from 'react-dom/server';
import { Puzzle } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { SettingsView, ServicesView } from '../views';
import {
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
  it('lists Features between Connections and Launchpad with a description tooltip', () => {
    const html = render();
    const connections = html.indexOf('>Connections<');
    const features = html.indexOf('>Features<');
    const launchpad = html.indexOf('>Launchpad<');
    expect(features).toBeGreaterThan(connections);
    expect(launchpad).toBeGreaterThan(features);
    expect(html).toContain('title="Switch set-up features on or off for everyone."');
  });

  it('opens the Features section by deep link without a second visible heading', () => {
    const html = render({ initialSection: 'features' });
    expect(html).toContain('<h2 class="sr-only">Features</h2>');
    expect(html).toContain('Loading features...');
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
  it('lists tabs for the default sections in order', () => {
    const html = render();
    expect(html).toContain('role="tablist"');
    const connections = html.indexOf('>Connections<');
    const launchpad = html.indexOf('>Launchpad<');
    expect(connections).toBeGreaterThan(-1);
    expect(launchpad).toBeGreaterThan(connections);
    const welcome = html.indexOf('>Welcome cards<');
    const branding = html.indexOf('>Branding<');
    expect(launchpad).toBeGreaterThan(-1);
    expect(welcome).toBeGreaterThan(launchpad);
    expect(branding).toBeGreaterThan(welcome);
  });

  it('shows General by default, first in the tab strip', () => {
    const html = render();
    expect(html).toContain('<h2 class="sr-only">General</h2>');
    expect(html).toContain('Loading general settings...');
    expect(html).not.toContain('Services are set up with environment variables on your server');
    expect(html.indexOf('>General<')).toBeLessThan(html.indexOf('>Connections<'));
    expect(html).toContain('title="Name and opening page."');
  });

  it('lists Notifications between Features and Launchpad and opens it by deep link', () => {
    const html = render({ initialSection: 'notifications' });
    expect(html.indexOf('>Notifications<')).toBeGreaterThan(html.indexOf('>Features<'));
    expect(html.indexOf('>Notifications<')).toBeLessThan(html.indexOf('>Launchpad<'));
    expect(html).toContain('title="Which notifications are emailed by default."');
    expect(html).toContain('<h2 class="sr-only">Notifications</h2>');
    expect(html).toContain('Loading notification defaults...');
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

  it('opens the launchpad section by deep link with its description', () => {
    const html = render({ initialSection: 'launchpad' });
    expect(html).toContain('title="Cards shown on the Services launchpad."');
    expect(html).toContain('<h2 class="sr-only">Launchpad</h2>');
    // Static render runs no effects: the panel shell is the proof the launchpad section mounted.
    expect(html).toContain('Launchpad cards');
    expect(html).toContain('Add Service');
  });

  it('honours initialSection', () => {
    const html = render({ initialSection: 'branding' });
    expect(html).toContain('<h2 class="sr-only">Branding</h2>');
    expect(html).toContain('aria-label="Theme"');
    expect(html).not.toContain('Launchpad cards');
  });

  it('falls back to the first visible section for an unknown id', () => {
    const html = render({ initialSection: 'nope' });
    expect(html).toContain('<h2 class="sr-only">General</h2>');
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
