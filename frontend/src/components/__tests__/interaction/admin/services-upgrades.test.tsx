// @vitest-environment happy-dom
import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminServiceItem,
  CreateDonationLinkRequest,
  CreateServiceRequest,
  CreateUpgradeGoalRequest,
  DonationLink,
  UpdateDonationLinkRequest,
  UpdateServiceRequest,
  UpdateUpgradeGoalRequest,
  UpgradeGoal,
} from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { AdminServicesPanel } from '../../../views/AdminServicesPanel';
import { AdminUpgradesPanel } from '../../../views/AdminUpgradesPanel';
import { LaunchpadSection } from '../../../../settings/LaunchpadSection';
import { useUpgrades } from '../../../../hooks/useUpgrades';

function makeService(overrides: Partial<AdminServiceItem> = {}): AdminServiceItem {
  return {
    id: 1,
    slug: 'plex',
    name: 'Plex Media Server',
    description: 'Stream movies and shows',
    category: 'media',
    categories: ['media'],
    launchUrl: 'https://plex.homelobby.example.com',
    launchLinkUsersCanSee: true,
    launchLinkVisibility: 'auto',
    actionLabel: 'Open',
    extraLinks: [],
    appLinks: [],
    icon: 'tv',
    visibility: 'all_users',
    sortOrder: 10,
    enabled: true,
    healthProbeUrl: null,
    allowedSubjects: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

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

function csrfHeader(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token'];
}

function UpgradesHarness({ csrfToken }: { readonly csrfToken: string }) {
  const upgrades = useUpgrades(true, true, csrfToken, 1);
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          void upgrades.loadAdminUpgrades();
        }}
      >
        Load admin upgrades
      </button>
      <AdminUpgradesPanel
        goals={upgrades.adminGoals}
        donationLinks={upgrades.adminDonationLinks}
        loading={upgrades.loading}
        mutating={upgrades.mutating}
        error={upgrades.error}
        onCreateGoal={upgrades.createGoal}
        onUpdateGoal={upgrades.updateGoal}
        onDeleteGoal={upgrades.removeGoal}
        onCreateDonation={upgrades.createDonation}
        onUpdateDonation={upgrades.updateDonation}
        onDeleteDonation={upgrades.removeDonation}
      />
    </div>
  );
}

describe('AdminServicesPanel interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('adds, edits, reorders by sortOrder, and deletes service tiles with CSRF headers via LaunchpadSection', async () => {
    const plex = makeService({ id: 1, slug: 'plex', name: 'Plex Media Server', sortOrder: 10 });
    const jellyfin = makeService({
      id: 2,
      slug: 'jellyfin',
      name: 'Jellyfin',
      launchUrl: 'https://jf.homelobby.example.com',
      sortOrder: 20,
    });
    const radarr = makeService({
      id: 3,
      slug: 'radarr',
      name: 'Radarr',
      categories: ['utilities'],
      category: 'utilities',
      launchUrl: 'https://radarr.homelobby.example.com',
      sortOrder: 30,
    });

    const { calls } = stubFetch({
      'GET /api/services': { services: [] },
      'GET /api/admin/services': { services: [plex, jellyfin] },
      'POST /api/admin/services': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as CreateServiceRequest;
        return { service: { ...radarr, ...body, id: 3 } };
      },
      'PATCH /api/admin/services/2': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as UpdateServiceRequest;
        return { service: { ...jellyfin, ...body } };
      },
      'DELETE /api/admin/services/1': null,
      'POST /api/admin/services/sync-env': { created: [], skippedSlugs: ['plex'] },
    });

    const { user } = renderWithProviders(
      <LaunchpadSection csrfToken="csrf-svc-1" userId={1} />,
    );

    expect(await screen.findByText('Plex Media Server')).toBeTruthy();
    expect(screen.getByText('Jellyfin')).toBeTruthy();

    // Add a new service tile via modal
    await user.click(screen.getByRole('button', { name: 'Add service' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Radarr');
    expect((within(dialog).getByLabelText('Slug') as HTMLInputElement).value).toBe('radarr');
    await user.type(
      within(dialog).getByLabelText('Launch URL'),
      'https://radarr.homelobby.example.com',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save service' }));

    expect(await screen.findByText('Service created')).toBeTruthy();
    expect(screen.getByText('Radarr')).toBeTruthy();

    const postCall = calls.find((c) => c.method === 'POST' && c.path === '/api/admin/services');
    expect(postCall).toBeDefined();
    expect(csrfHeader(postCall?.init)).toBe('csrf-svc-1');

    // Edit Jellyfin and move its sortOrder ahead of Plex (5 < 10) to reorder tiles
    await user.click(screen.getByRole('button', { name: 'Edit Jellyfin' }));
    const editForm = document.querySelector('form[id*="-service-edit-2"]') as HTMLFormElement;
    expect(editForm).toBeTruthy();

    const nameInput = within(editForm).getByLabelText('Name') as HTMLInputElement;
    const sortInput = within(editForm).getByLabelText('Sort order') as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, 'Jellyfin 4K');
    await user.clear(sortInput);
    await user.type(sortInput, '5');
    await user.click(within(editForm).getByRole('button', { name: 'Save service' }));

    expect(await screen.findByText('Service saved')).toBeTruthy();
    const listItems = screen.getAllByRole('listitem');
    expect(listItems[0]?.textContent).toContain('Jellyfin 4K');
    expect(listItems[1]?.textContent).toContain('Plex Media Server');

    const patchCall = calls.find((c) => c.method === 'PATCH' && c.path === '/api/admin/services/2');
    expect(patchCall).toBeDefined();
    expect(csrfHeader(patchCall?.init)).toBe('csrf-svc-1');
    expect(JSON.parse(String(patchCall?.init?.body))).toMatchObject({
      name: 'Jellyfin 4K',
      sortOrder: 5,
    });

    // Two-tap ConfirmButton delete on Plex Media Server
    const deleteBtn = screen.getByRole('button', { name: 'Delete Plex Media Server' });
    await user.click(deleteBtn);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBe(deleteBtn);

    // Tap elsewhere disarms
    await user.click(screen.getByText('Launchpad cards'));
    expect(screen.getByRole('button', { name: 'Delete Plex Media Server' })).toBe(deleteBtn);

    // Two taps execute DELETE with CSRF header
    await user.click(deleteBtn);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryByText('Plex Media Server')).toBeNull();
    });
    const deleteCall = calls.find((c) => c.method === 'DELETE' && c.path === '/api/admin/services/1');
    expect(deleteCall).toBeDefined();
    expect(csrfHeader(deleteCall?.init)).toBe('csrf-svc-1');

    // Sync from Env
    const syncBtn = screen.getByRole('button', { name: 'Sync from Env' }) as HTMLButtonElement;
    await waitFor(() => expect(syncBtn.disabled).toBe(false));
    await user.click(syncBtn);
    expect(
      await screen.findByText('All configured environment services are already added'),
    ).toBeTruthy();
    const syncCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/admin/services/sync-env',
    );
    expect(syncCall).toBeDefined();
    expect(csrfHeader(syncCall?.init)).toBe('csrf-svc-1');
  });

  it('validates extra links and surfaces mutation error toast while leaving form open', async () => {
    const onCreate = vi.fn(async (_input: CreateServiceRequest) => {
      throw new Error('Slug already exists');
    });
    const onUpdate = vi.fn(async (_id: number, _input: UpdateServiceRequest) => makeService());
    const onDelete = vi.fn(async (_id: number) => undefined);

    const { user } = renderWithProviders(
      <AdminServicesPanel
        services={[]}
        loading={false}
        mutating={false}
        error={null}
        onCreate={onCreate}
        onUpdate={onUpdate}
        onDelete={onDelete}
      />,
    );

    expect(screen.getByText(/No services configured yet/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add service' }));
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Name'), 'Overseerr');
    await user.type(within(dialog).getByLabelText('Launch URL'), 'https://seerr.example.com');

    // Add incomplete extra link -> inline validation error blocks submit
    await user.click(within(dialog).getByRole('button', { name: 'Add link' }));
    await user.type(within(dialog).getByLabelText('Extra link 1 label'), 'Docs');
    await user.click(within(dialog).getByRole('button', { name: 'Save service' }));

    expect(within(dialog).getByRole('alert').textContent).toContain(
      'Each extra link must include both a label and a URL.',
    );
    expect(onCreate).not.toHaveBeenCalled();

    // Remove the incomplete link and submit -> error toast keeps modal open
    await user.click(within(dialog).getByRole('button', { name: 'Remove extra link 1' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save service' }));

    expect(await screen.findByText('Slug already exists')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('loads allowlist directory users when visibility is set to allowlist', async () => {
    const loadUsers = vi.fn(async () => [
      {
        subject: 'plex:10',
        provider: 'plex',
        username: 'bob',
        email: null,
        thumb: null,
        role: 'user' as const,
        signedIn: true,
        deniedFeatureIds: [],
      },
    ]);
    const onCreate = vi.fn(async (input: CreateServiceRequest) =>
      makeService({ ...input, id: 9 }),
    );

    const { user } = renderWithProviders(
      <AdminServicesPanel
        services={[]}
        loading={false}
        mutating={false}
        error={null}
        onCreate={onCreate}
        onUpdate={vi.fn(async () => makeService())}
        onDelete={vi.fn(async () => undefined)}
        loadUsers={loadUsers}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Add service' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Visibility'), 'allowlist');

    const bobCheckbox = (await within(dialog).findByLabelText(/bob/)) as HTMLInputElement;
    await user.click(bobCheckbox);
    expect(bobCheckbox.checked).toBe(true);

    await user.type(within(dialog).getByLabelText('Name'), 'Private Tool');
    await user.type(within(dialog).getByLabelText('Launch URL'), 'https://tool.example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Save service' }));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          visibility: 'allowlist',
          allowedSubjects: ['plex:10'],
        }),
      );
    });
  });
});

describe('AdminUpgradesPanel interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('creates, edits, and two-tap deletes upgrade goals and donation links with CSRF headers', async () => {
    const initialGoal = makeGoal();
    const initialDonation = makeDonation();

    const { calls } = stubFetch({
      'GET /api/upgrades': { goals: [initialGoal], donationLinks: [initialDonation] },
      'GET /api/admin/upgrades': { goals: [initialGoal], donationLinks: [initialDonation] },
      'POST /api/admin/upgrades/goals': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as CreateUpgradeGoalRequest;
        return { goal: makeGoal({ ...body, id: 2 }) };
      },
      'PATCH /api/admin/upgrades/goals/1': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as UpdateUpgradeGoalRequest;
        return { goal: makeGoal({ ...initialGoal, ...body }) };
      },
      'DELETE /api/admin/upgrades/goals/1': null,
      'POST /api/admin/upgrades/donations': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as CreateDonationLinkRequest;
        return { donationLink: makeDonation({ ...body, id: 2 }) };
      },
      'PATCH /api/admin/upgrades/donations/1': (init: RequestInit | undefined) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as UpdateDonationLinkRequest;
        return { donationLink: makeDonation({ ...initialDonation, ...body }) };
      },
      'DELETE /api/admin/upgrades/donations/1': null,
    });

    const { user } = renderWithProviders(<UpgradesHarness csrfToken="csrf-upg-1" />);
    await user.click(screen.getByRole('button', { name: 'Load admin upgrades' }));

    expect(await screen.findByText('18TB Parity Drive')).toBeTruthy();
    expect(screen.getByText('Support on Ko-fi')).toBeTruthy();

    // Create upgrade goal
    await user.click(screen.getByRole('button', { name: 'Add goal' }));
    const goalDialog = await screen.findByRole('dialog');
    await user.type(within(goalDialog).getByLabelText('Title'), '10GbE NIC');
    const targetInput = within(goalDialog).getByLabelText('Target Amount (USD)') as HTMLInputElement;
    await user.clear(targetInput);
    await user.type(targetInput, '150');
    await user.click(within(goalDialog).getByRole('button', { name: 'Save goal' }));

    expect(await screen.findByText('Upgrade goal created')).toBeTruthy();
    expect(screen.getByText('10GbE NIC')).toBeTruthy();

    const createGoalCall = calls.find(
      (c) => c.method === 'POST' && c.path === '/api/admin/upgrades/goals',
    );
    expect(createGoalCall).toBeDefined();
    expect(csrfHeader(createGoalCall?.init)).toBe('csrf-upg-1');
    expect(JSON.parse(String(createGoalCall?.init?.body))).toMatchObject({
      title: '10GbE NIC',
      targetCents: 15000,
    });

    // Edit existing upgrade goal
    await user.click(screen.getByRole('button', { name: 'Edit 18TB Parity Drive' }));
    const editGoalForm = document.querySelector('form[id*="-goal-edit-1"]') as HTMLFormElement;
    await user.selectOptions(within(editGoalForm).getByLabelText('Status'), 'ordered');
    await user.click(within(editGoalForm).getByRole('button', { name: 'Save goal' }));

    expect(await screen.findByText('Upgrade goal saved')).toBeTruthy();
    expect(screen.getByText('Ordered')).toBeTruthy();

    const patchGoalCall = calls.find(
      (c) => c.method === 'PATCH' && c.path === '/api/admin/upgrades/goals/1',
    );
    expect(patchGoalCall).toBeDefined();
    expect(csrfHeader(patchGoalCall?.init)).toBe('csrf-upg-1');

    // Two-tap delete upgrade goal
    const deleteGoalBtn = screen.getByRole('button', { name: 'Delete 18TB Parity Drive' });
    await user.click(deleteGoalBtn);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryByText('18TB Parity Drive')).toBeNull();
    });
    const delGoalCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/admin/upgrades/goals/1',
    );
    expect(delGoalCall).toBeDefined();
    expect(csrfHeader(delGoalCall?.init)).toBe('csrf-upg-1');

    // Create donation link
    const addLinkBtn = screen.getByRole('button', { name: 'Add donation link' }) as HTMLButtonElement;
    await waitFor(() => expect(addLinkBtn.disabled).toBe(false));
    await user.click(addLinkBtn);
    const donationDialog = await screen.findByRole('dialog');
    await user.type(within(donationDialog).getByLabelText('Label'), 'GitHub Sponsors');
    await user.selectOptions(within(donationDialog).getByLabelText('Provider'), 'github');
    await user.type(
      within(donationDialog).getByLabelText('Donation URL'),
      'https://github.com/sponsors/homelobby',
    );
    await user.click(within(donationDialog).getByRole('button', { name: 'Save link' }));

    expect(await screen.findByText('Donation link created')).toBeTruthy();
    expect(screen.getAllByText('GitHub Sponsors')).toHaveLength(2);

    // Two-tap delete donation link
    const deleteDonationBtn = screen.getByRole('button', { name: 'Delete Support on Ko-fi' });
    await user.click(deleteDonationBtn);
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryByText('Support on Ko-fi')).toBeNull();
    });
    const delDonationCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/admin/upgrades/donations/1',
    );
    expect(delDonationCall).toBeDefined();
    expect(csrfHeader(delDonationCall?.init)).toBe('csrf-upg-1');
  });

  it('validates invalid target amount and keeps panel usable when save fails', async () => {
    const onCreateGoal = vi.fn(async () => {
      throw new Error('Upgrade quota exceeded');
    });
    function StatefulErrorPanel() {
      const [goals] = useState([makeGoal()]);
      return (
        <AdminUpgradesPanel
          goals={goals}
          donationLinks={[]}
          loading={false}
          mutating={false}
          error={null}
          onCreateGoal={onCreateGoal}
          onUpdateGoal={async () => makeGoal()}
          onDeleteGoal={async () => undefined}
          onCreateDonation={async () => makeDonation()}
          onUpdateDonation={async () => makeDonation()}
          onDeleteDonation={async () => undefined}
        />
      );
    }

    const { user } = renderWithProviders(<StatefulErrorPanel />);

    await user.click(screen.getByRole('button', { name: 'Add goal' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Title'), 'UPS');
    const targetInput = within(dialog).getByLabelText('Target Amount (USD)') as HTMLInputElement;
    await user.clear(targetInput);
    await user.type(targetInput, '0');
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }));
    expect(within(dialog).getByRole('alert').textContent).toContain(
      'Target amount must be greater than $0.',
    );
    expect(onCreateGoal).not.toHaveBeenCalled();

    await user.clear(targetInput);
    await user.type(targetInput, '200');
    await user.click(within(dialog).getByRole('button', { name: 'Save goal' }));

    expect(await screen.findByText('Upgrade quota exceeded')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('handles server load error gracefully', async () => {
    stubFetch({
      'GET /api/upgrades': errorResponse(500, 'Upgrades down'),
    });

    renderWithProviders(<UpgradesHarness csrfToken="csrf-upg-err" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Upgrades down');
  });
});
