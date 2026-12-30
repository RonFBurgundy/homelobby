// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DonationLink,
  GuidesConfigResponse,
  UpgradeGoal,
} from '@homelobby/shared';
import { renderLimitedMarkdown } from '../../../../onboarding/markdown';
import { renderWithProviders } from '../../../../test/dom';
import { GuidesView } from '../../../views/GuidesView';
import { UpgradesView } from '../../../views/UpgradesView';

const GUIDES_CONFIG: GuidesConfigResponse = {
  senderEmail: 'books@homelobby.example.com',
  ereaderSendingEnabled: true,
  maxAttachmentMb: 25,
  authenticatorRecommended: true,
};

const ACTIVE_GOAL: UpgradeGoal = {
  id: 1,
  title: 'NVMe Cache Drive',
  description: '2TB enterprise NVMe for faster transcodes',
  targetCents: 20000,
  currentCents: 10000,
  status: 'funding',
  priority: 1,
  completedAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-15T00:00:00Z',
};

const COMPLETED_GOAL: UpgradeGoal = {
  id: 2,
  title: '10GbE Switch',
  description: 'Upgraded core backbone',
  targetCents: 30000,
  currentCents: 30000,
  status: 'installed',
  priority: 2,
  completedAt: '2026-11-20T00:00:00Z',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-11-20T00:00:00Z',
};

const DONATION_LINKS: DonationLink[] = [
  {
    id: 10,
    provider: 'kofi',
    label: 'Buy server coffee',
    url: 'https://ko-fi.com/homelobby',
    description: 'Helps cover electricity and drives',
    sortOrder: 1,
    enabled: true,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 11,
    provider: 'other',
    label: 'Unsafe link',
    url: 'javascript:alert(1)' as unknown as string,
    description: 'Should not render as anchor',
    sortOrder: 2,
    enabled: true,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
];

describe('guides-upgrades interactions', () => {
  afterEach(() => {
    window.location.hash = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('GuidesView: switches tabs, copies sender email, and triggers account section actions', async () => {
    const onOpenAccountSection = vi.fn();

    const { user } = renderWithProviders(
      <GuidesView
        config={GUIDES_CONFIG}
        loading={false}
        error={null}
        initialGuide="kindle"
        onOpenAccountSection={onOpenAccountSection}
      />,
    );

    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    expect(screen.getByText('Send books to your Kindle')).toBeTruthy();
    expect(screen.getByText('books@homelobby.example.com')).toBeTruthy();

    // Copy sender address
    await user.click(screen.getByRole('button', { name: 'Copy sender address' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('books@homelobby.example.com');
    });
    expect(await screen.findByText('Copied')).toBeTruthy();

    // Open e-Readers account section
    await user.click(screen.getByRole('button', { name: 'Open e-Readers' }));
    expect(onOpenAccountSection).toHaveBeenCalledWith('ereaders');

    // Switch to Authenticator tab and click Open security
    await user.click(screen.getByRole('tab', { name: /Authenticator/i }));
    expect(screen.getByText('Set up an authenticator app')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open security' }));
    expect(onOpenAccountSection).toHaveBeenCalledWith('security');
  });

  it('GuidesView: shows note when ereader sending is disabled and alert on error', () => {
    const { rerender } = renderWithProviders(
      <GuidesView
        config={{ ...GUIDES_CONFIG, ereaderSendingEnabled: false }}
        loading={false}
        error={null}
        initialGuide="kobo"
        onOpenAccountSection={vi.fn()}
      />,
    );

    expect(screen.getByRole('note').textContent).toContain("Email sending isn't set up");

    rerender(
      <GuidesView
        config={null}
        loading={false}
        error="Failed to load guide config"
        initialGuide="kindle"
        onOpenAccountSection={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Failed to load guide config');
  });

  it('onboarding/markdown: renders safe https & internal links, navigates on internal click, and strips javascript: href', async () => {
    const { user } = renderWithProviders(
      <div>
        {renderLimitedMarkdown(
          [
            'Visit [Home](https://example.com) or [Account](#/account).',
            '',
            '- Bad [XSS](javascript:alert) link',
            '- **Bold** and *italic*',
          ].join('\n'),
        )}
      </div>,
    );

    const extLink = screen.getByRole('link', { name: 'Home' }) as HTMLAnchorElement;
    expect(extLink.href).toBe('https://example.com/');
    expect(extLink.target).toBe('_blank');
    expect(extLink.rel).toBe('noopener noreferrer');

    const intLink = screen.getByRole('link', { name: 'Account' }) as HTMLAnchorElement;
    await user.click(intLink);
    expect(window.location.hash).toBe('#/account');

    // javascript: link is rendered as plain text, not an <a>
    expect(screen.queryByRole('link', { name: 'XSS' })).toBeNull();
    expect(screen.getByText(/Bad XSS link/)).toBeTruthy();
  });

  it('UpgradesView: renders active/completed goals and safe donation links, and toggles admin Manage view', async () => {
    const onLoadAdminUpgrades = vi.fn(async () => {});
    const { user } = renderWithProviders(
      <UpgradesView
        isAdmin
        goals={[ACTIVE_GOAL, COMPLETED_GOAL]}
        donationLinks={DONATION_LINKS}
        adminGoals={[]}
        adminDonationLinks={[]}
        loading={false}
        mutating={false}
        error={null}
        onLoadAdminUpgrades={onLoadAdminUpgrades}
        onCreateGoal={vi.fn()}
        onUpdateGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onCreateDonation={vi.fn()}
        onUpdateDonation={vi.fn()}
        onDeleteDonation={vi.fn()}
      />,
    );

    // Active goal & progress bar
    expect(screen.getByText('NVMe Cache Drive')).toBeTruthy();
    const progress = screen.getByRole('progressbar', { name: 'NVMe Cache Drive funding progress' });
    expect(progress.getAttribute('aria-valuenow')).toBe('50');

    // Completed goal
    expect(screen.getByText('10GbE Switch')).toBeTruthy();
    expect(screen.getByText('Installed')).toBeTruthy();

    // Safe donation link renders <a>, unsafe javascript: link does not
    const supportLinks = screen.getAllByRole('link', { name: 'Support' }) as HTMLAnchorElement[];
    expect(supportLinks).toHaveLength(1);
    expect(supportLinks[0]!.href).toBe('https://ko-fi.com/homelobby');

    // Admin Manage toggle
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    expect(onLoadAdminUpgrades).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Back to Upgrades' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back to Upgrades' }));
    expect(screen.getByText('NVMe Cache Drive')).toBeTruthy();
  });

  it('UpgradesView: renders empty state and error alert', () => {
    const { rerender } = renderWithProviders(
      <UpgradesView
        isAdmin={false}
        goals={[]}
        donationLinks={[]}
        adminGoals={[]}
        adminDonationLinks={[]}
        loading={false}
        mutating={false}
        error={null}
        onLoadAdminUpgrades={vi.fn()}
        onCreateGoal={vi.fn()}
        onUpdateGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onCreateDonation={vi.fn()}
        onUpdateDonation={vi.fn()}
        onDeleteDonation={vi.fn()}
      />,
    );

    expect(screen.getByText('No server upgrades or support links listed yet')).toBeTruthy();

    rerender(
      <UpgradesView
        isAdmin={false}
        goals={[]}
        donationLinks={[]}
        adminGoals={[]}
        adminDonationLinks={[]}
        loading={false}
        mutating={false}
        error="Upgrades unavailable"
        onLoadAdminUpgrades={vi.fn()}
        onCreateGoal={vi.fn()}
        onUpdateGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onCreateDonation={vi.fn()}
        onUpdateDonation={vi.fn()}
        onDeleteDonation={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Upgrades unavailable');
  });
});
