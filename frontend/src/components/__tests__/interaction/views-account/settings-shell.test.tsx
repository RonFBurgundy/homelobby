// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { Globe, Plug, Shield } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsSectionRegistry } from '../../../../settings/registry';
import { renderWithProviders } from '../../../../test/dom';
import { SettingsView } from '../../../views/SettingsView';

function buildRegistry() {
  const registry = createSettingsSectionRegistry();
  registry.register({
    id: 'general',
    label: 'General',
    description: 'Site name and defaults',
    icon: Globe,
    order: 1,
    render: () => <div data-testid="panel-general">General panel body</div>,
  });
  registry.register({
    id: 'seerr-conn',
    label: 'Seerr Integration',
    description: 'Configure movie and TV request server',
    icon: Plug,
    order: 2,
    requiresAnyFeature: ['seerr'],
    render: () => <div data-testid="panel-seerr">Seerr panel body</div>,
  });
  registry.register({
    id: 'book-routing',
    label: 'Book Routing',
    description: 'Choose default ebook indexer',
    icon: Shield,
    order: 3,
    checkVisible: async () => false,
    render: () => <div data-testid="panel-book-routing">Book routing body</div>,
  });
  registry.register({
    id: 'security',
    label: 'Sign-In Security',
    description: 'Sessions and authenticator policy',
    icon: Shield,
    order: 4,
    render: ({ openSection }) => (
      <div data-testid="panel-security">
        <span>Security panel body</span>
        <button type="button" onClick={() => openSection('general')}>
          Back to General
        </button>
      </div>
    ),
  });
  return registry;
}

describe('settings-shell interactions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('SettingsView: switches sections via desktop nav and mobile TabStrip, hides unconfigured & checkVisible=false sections', async () => {
    const registry = buildRegistry();
    const { user } = renderWithProviders(
      <SettingsView
        csrfToken="csrf-set-1"
        userId={1}
        availableFeatures={new Set()}
        sections={registry}
      />,
    );

    // Initial section is General
    expect(screen.getByTestId('panel-general')).toBeTruthy();

    // Unconfigured integration ('seerr') is hidden
    expect(screen.queryByRole('button', { name: 'Seerr Integration' })).toBeNull();

    // checkVisible: () => false hides 'Book Routing' asynchronously
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Book Routing' })).toBeNull();
    });

    // Click desktop nav button for Sign-In Security
    const desktopNav = screen.getByRole('navigation', { name: 'Settings sections' });
    const securityBtn = within(desktopNav).getByRole('button', { name: 'Sign-In Security' });
    await user.click(securityBtn);

    expect(screen.getByTestId('panel-security')).toBeTruthy();
    expect(securityBtn.getAttribute('aria-current')).toBe('page');

    // Switch back via mobile TabStrip
    const mobileTabs = screen.getByRole('tablist', { name: 'Settings sections' });
    await user.click(within(mobileTabs).getByRole('tab', { name: /General/i }));
    expect(screen.getByTestId('panel-general')).toBeTruthy();
  });

  it('SettingsView: shows feature-gated section when feature is available and filters via search input', async () => {
    const registry = buildRegistry();
    const { user } = renderWithProviders(
      <SettingsView
        csrfToken="csrf-set-2"
        userId={1}
        availableFeatures={new Set(['seerr'])}
        initialSection="unknown-section"
        sections={registry}
      />,
    );

    // Unknown initialSection falls back to first visible section
    expect(screen.getByTestId('panel-general')).toBeTruthy();

    // Seerr Integration is visible because 'seerr' is in availableFeatures
    const desktopNav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(desktopNav).getByRole('button', { name: 'Seerr Integration' })).toBeTruthy();

    // Search filters by description
    const searchInput = screen.getByLabelText('Search settings');
    await user.type(searchInput, 'movie and TV');

    expect(screen.getByTestId('panel-seerr')).toBeTruthy();
    expect(within(desktopNav).queryByRole('button', { name: 'General' })).toBeNull();

    // Unmatched search shows empty state in both nav and main area
    await user.clear(searchInput);
    await user.type(searchInput, 'nonexistent-xyz');

    expect(screen.getByText(/No settings sections match/)).toBeTruthy();
    expect(within(desktopNav).getByText('No matching sections.')).toBeTruthy();
  });
});
