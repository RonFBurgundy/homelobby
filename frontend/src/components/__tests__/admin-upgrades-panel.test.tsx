import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DonationLink, UpgradeGoal } from '@homelobby/shared';
import { AdminUpgradesPanel } from '../views/AdminUpgradesPanel';

function makeGoal(overrides: Partial<UpgradeGoal> = {}): UpgradeGoal {
  return {
    id: 1,
    title: '18TB Parity Drive',
    description: 'Replace aging parity drive.',
    targetCents: 35000,
    currentCents: 20000,
    status: 'funding',
    priority: 10,
    completedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeDonation(overrides: Partial<DonationLink> = {}): DonationLink {
  return {
    id: 1,
    label: 'Support on Ko-fi',
    provider: 'kofi',
    url: 'https://ko-fi.com/homelobby',
    description: 'Support server upgrades.',
    sortOrder: 10,
    enabled: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const noopHandlers = {
  onCreateGoal: vi.fn(async () => makeGoal()),
  onUpdateGoal: vi.fn(async () => makeGoal()),
  onDeleteGoal: vi.fn(async () => undefined),
  onCreateDonation: vi.fn(async () => makeDonation()),
  onUpdateDonation: vi.fn(async () => makeDonation()),
  onDeleteDonation: vi.fn(async () => undefined),
};

describe('AdminUpgradesPanel calm list', () => {
  it('renders skeletons for both lists while loading initially', () => {
    const html = renderToStaticMarkup(
      <AdminUpgradesPanel
        goals={[]}
        donationLinks={[]}
        loading
        mutating={false}
        error={null}
        {...noopHandlers}
      />,
    );
    expect(html).toContain('aria-label="Loading upgrade goals"');
    expect(html).toContain('aria-label="Loading donation links"');
    expect(html).toContain('animate-pulse');
    expect(html).not.toContain('Loading upgrade goals…');
    expect(html).not.toContain('Loading donation links…');
  });

  it('keeps initial load error inline when both lists are empty', () => {
    const html = renderToStaticMarkup(
      <AdminUpgradesPanel
        goals={[]}
        donationLinks={[]}
        loading={false}
        mutating={false}
        error="Unable to load upgrades"
        {...noopHandlers}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Unable to load upgrades');
  });

  it('renders no top alert banner when items exist and keeps create forms closed by default', () => {
    const html = renderToStaticMarkup(
      <AdminUpgradesPanel
        goals={[makeGoal()]}
        donationLinks={[makeDonation()]}
        loading={false}
        mutating={false}
        error="Mutation error"
        {...noopHandlers}
      />,
    );
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('New upgrade goal');
    expect(html).not.toContain('New donation link');
    expect(html).toContain('aria-label="Edit 18TB Parity Drive"');
    expect(html).toContain('aria-label="Delete 18TB Parity Drive"');
    expect(html).toContain('aria-label="Edit Support on Ko-fi"');
    expect(html).toContain('aria-label="Delete Support on Ko-fi"');
    expect(html).toContain('title="https://ko-fi.com/homelobby"');
  });
});
