// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OnboardingAdminResponse, OnboardingAdminTemplate } from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import {
  AdminOnboardingSection,
  NewCardForm,
  TemplateEditor,
} from '../../../views/AdminOnboardingSection';

function makeTemplate(overrides: Partial<OnboardingAdminTemplate> = {}): OnboardingAdminTemplate {
  return {
    id: 'plex.plexamp',
    placements: ['music'],
    defaultPlacements: ['music'],
    placementsOverridden: false,
    title: 'Get Plexamp',
    defaultTitle: 'Get Plexamp',
    body: 'Listen with **Plexamp** on mobile.',
    defaultBody: 'Listen with **Plexamp** on mobile.',
    enabled: true,
    enabledByDefault: true,
    titleOverridden: false,
    bodyOverridden: false,
    actionLabel: 'Download',
    defaultActionLabel: 'Download',
    action: { type: 'link', url: 'https://plexamp.com' },
    defaultAction: { type: 'link', url: 'https://plexamp.com' },
    actionOverridden: false,
    extraLinks: [],
    defaultExtraLinks: [],
    extraLinksOverridden: false,
    custom: false,
    applicable: true,
    ...overrides,
  };
}

function makeAdminResponse(): OnboardingAdminResponse {
  return {
    services: [
      {
        serviceSlug: 'plex',
        templates: [
          makeTemplate(),
          makeTemplate({
            id: 'plex.custom-guide',
            placements: ['discover'],
            title: 'Custom Plex Tips',
            defaultTitle: 'Custom Plex Tips',
            body: 'Check the **guides**.',
            defaultBody: 'Check the **guides**.',
            actionLabel: 'Open guides',
            defaultActionLabel: 'Open guides',
            action: { type: 'route', route: '#/guides' },
            defaultAction: { type: 'route', route: '#/guides' },
            custom: true,
          }),
        ],
      },
      {
        serviceSlug: 'books',
        templates: [
          makeTemplate({
            id: 'books.ereader',
            placements: ['books'],
            defaultPlacements: ['books'],
            title: 'Connect e-reader',
            defaultTitle: 'Connect e-reader',
            body: 'Add your Kindle email.',
            defaultBody: 'Add your Kindle email.',
            enabled: false,
            enabledByDefault: false,
            actionLabel: 'Set up',
            defaultActionLabel: 'Set up',
            action: { type: 'flow', flow: 'books.ereader-setup' },
            defaultAction: { type: 'flow', flow: 'books.ereader-setup' },
            applicable: false,
          }),
        ],
      },
    ],
  };
}

function csrfHeader(init: RequestInit | undefined): string | undefined {
  return (init?.headers as Record<string, string> | undefined)?.['X-CSRF-Token'];
}

describe('AdminOnboardingSection interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('loads cards from GET /api/admin/onboarding and toggles a card switch with CSRF header', async () => {
    const initial = makeAdminResponse();
    const updated: OnboardingAdminResponse = {
      ...initial,
      services: initial.services.map((group) =>
        group.serviceSlug !== 'plex'
          ? group
          : {
              ...group,
              templates: group.templates.map((t) =>
                t.id === 'plex.plexamp' ? { ...t, enabled: false } : t,
              ),
            },
      ),
    };

    const { calls } = stubFetch({
      'GET /api/admin/onboarding': initial,
      'PUT /api/admin/onboarding/plex.plexamp': updated,
    });

    const { user } = renderWithProviders(<AdminOnboardingSection csrfToken="csrf-onb-1" />);

    const toggle = (await screen.findByRole('switch', {
      name: 'Show Get Plexamp',
    })) as HTMLButtonElement;
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    await user.click(toggle);

    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });
    expect(await screen.findByText('Disabled Get Plexamp')).toBeTruthy();

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/onboarding/plex.plexamp',
    );
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-onb-1');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({ enabled: false });
  });

  it('shows inline error on initial load failure and keeps controls usable on toggle error', async () => {
    stubFetch({
      'GET /api/admin/onboarding': errorResponse(500, 'Onboarding store offline'),
    });

    renderWithProviders(<AdminOnboardingSection csrfToken="csrf-onb-err" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Onboarding store offline');
  });

  it('handles toggle mutation error cleanly without losing state', async () => {
    const initial = makeAdminResponse();
    const { calls } = stubFetch({
      'GET /api/admin/onboarding': initial,
      'PUT /api/admin/onboarding/plex.plexamp': errorResponse(500, 'Save failed'),
    });

    const { user } = renderWithProviders(<AdminOnboardingSection csrfToken="csrf-onb-2" />);
    const toggle = (await screen.findByRole('switch', {
      name: 'Show Get Plexamp',
    })) as HTMLButtonElement;

    await user.click(toggle);

    expect(await screen.findByText('Save failed')).toBeTruthy();
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('edits copy, placements, action, and extra links in TemplateEditor and saves via PUT', async () => {
    const initial = makeAdminResponse();
    const savedResponse: OnboardingAdminResponse = {
      ...initial,
      services: initial.services.map((group) =>
        group.serviceSlug !== 'plex'
          ? group
          : {
              ...group,
              templates: group.templates.map((t) =>
                t.id === 'plex.plexamp'
                  ? {
                      ...t,
                      title: 'Try Plexamp Today',
                      titleOverridden: true,
                      body: 'Stream **high-res** audio.',
                      bodyOverridden: true,
                      placements: ['music', 'discover'],
                      placementsOverridden: true,
                      extraLinks: [{ label: 'Docs', url: '#/guides' }],
                      extraLinksOverridden: true,
                    }
                  : t,
              ),
            },
      ),
    };

    const { calls } = stubFetch({
      'GET /api/admin/onboarding': initial,
      'PUT /api/admin/onboarding/plex.plexamp': savedResponse,
    });

    const { user } = renderWithProviders(<AdminOnboardingSection csrfToken="csrf-onb-3" />);

    await user.click(await screen.findByRole('button', { name: 'Edit Get Plexamp' }));

    const editor = document.querySelector('[id$="-editor-plex.plexamp"]') as HTMLElement;
    expect(editor).toBeTruthy();

    const titleInput = within(editor).getByLabelText('Title') as HTMLInputElement;
    const bodyInput = within(editor).getByLabelText('Body') as HTMLTextAreaElement;

    await user.clear(titleInput);
    await user.type(titleInput, 'Try Plexamp Today');
    await user.clear(bodyInput);
    await user.type(bodyInput, 'Stream **high-res** audio.');

    // Live preview reflects updated copy
    const preview = within(editor).getByLabelText('Preview');
    expect(preview.textContent).toContain('Try Plexamp Today');
    expect(preview.textContent).toContain('high-res');

    // Toggle an additional placement
    const discoverCheckbox = within(editor).getByLabelText('discover') as HTMLInputElement;
    await user.click(discoverCheckbox);
    expect(discoverCheckbox.checked).toBe(true);

    // Add an extra link
    await user.click(within(editor).getByRole('button', { name: 'Add link' }));
    const linkLabel = within(editor).getByLabelText('Extra link 1 label') as HTMLInputElement;
    const linkUrl = within(editor).getByLabelText('Extra link 1 URL') as HTMLInputElement;
    await user.type(linkLabel, 'Docs');
    await user.type(linkUrl, '#/guides');

    // Dirty guard triggers ConfirmDialog when switching to another card; Keep editing preserves draft
    await user.click(screen.getByRole('button', { name: 'Edit Custom Plex Tips' }));
    expect(await screen.findByText('Discard unsaved changes')).toBeTruthy();
    const keepButtons = screen.getAllByRole('button', { name: 'Keep editing' });
    await user.click(keepButtons[keepButtons.length - 1]!);
    expect(titleInput.value).toBe('Try Plexamp Today');

    // Validation error when title cleared disables Save
    await user.clear(titleInput);
    expect(within(editor).getByRole('alert').textContent).toContain('Title cannot be empty.');
    const saveBtn = within(editor).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Restore valid title and save
    await user.type(titleInput, 'Try Plexamp Today');
    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);

    expect(await screen.findByText('Onboarding card saved')).toBeTruthy();
    expect(screen.getAllByText('Try Plexamp Today').length).toBeGreaterThanOrEqual(1);

    const putCall = calls.find(
      (c) => c.method === 'PUT' && c.path === '/api/admin/onboarding/plex.plexamp',
    );
    expect(putCall).toBeDefined();
    expect(csrfHeader(putCall?.init)).toBe('csrf-onb-3');
    expect(JSON.parse(String(putCall?.init?.body))).toEqual({
      title: 'Try Plexamp Today',
      body: 'Stream **high-res** audio.',
      placements: ['music', 'discover'],
      extraLinks: [{ label: 'Docs', url: '#/guides' }],
    });
  });

  it('creates a custom card via NewCardForm and deletes it via two-tap ConfirmButton', async () => {
    const initial = makeAdminResponse();
    const createdCard = makeTemplate({
      id: 'welcome-aboard',
      placements: ['discover'],
      title: 'Welcome Aboard',
      defaultTitle: 'Welcome Aboard',
      body: 'Start browsing here.',
      defaultBody: 'Start browsing here.',
      actionLabel: 'Browse',
      defaultActionLabel: 'Browse',
      action: { type: 'route', route: '#/discover' },
      defaultAction: { type: 'route', route: '#/discover' },
      custom: true,
    });
    const afterCreate: OnboardingAdminResponse = {
      services: [
        ...initial.services,
        { serviceSlug: 'lobby', templates: [createdCard] },
      ],
    };

    const { calls } = stubFetch({
      'GET /api/admin/onboarding': initial,
      'POST /api/admin/onboarding': afterCreate,
      'DELETE /api/admin/onboarding/welcome-aboard': { ok: true },
    });

    const { user } = renderWithProviders(<AdminOnboardingSection csrfToken="csrf-onb-4" />);

    await user.click(await screen.findByRole('button', { name: 'New card' }));

    const dialog = await screen.findByRole('dialog');
    // Submitting empty shows validation error without firing POST
    await user.click(within(dialog).getByRole('button', { name: 'Create card' }));
    expect(within(dialog).getByRole('alert').textContent).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    // Fill out the new card form; typing Title auto-generates Card ID
    await user.type(within(dialog).getByLabelText('Title'), 'Welcome Aboard');
    const idInput = within(dialog).getByLabelText('Card ID') as HTMLInputElement;
    expect(idInput.value).toBe('welcome-aboard');

    await user.type(within(dialog).getByLabelText('Service slug'), 'lobby');
    await user.type(within(dialog).getByLabelText('Body'), 'Start browsing here.');
    await user.type(within(dialog).getByLabelText('Primary button label'), 'Browse');
    await user.selectOptions(within(dialog).getByLabelText('Action type'), 'route');
    const targetInput = within(dialog).getByLabelText('Action target') as HTMLInputElement;
    await user.clear(targetInput);
    await user.type(targetInput, '#/discover');

    await user.click(within(dialog).getByRole('button', { name: 'Create card' }));

    expect(await screen.findByText('Onboarding card created')).toBeTruthy();
    expect(screen.getByText('Welcome Aboard')).toBeTruthy();

    const postCall = calls.find((c) => c.method === 'POST' && c.path === '/api/admin/onboarding');
    expect(postCall).toBeDefined();
    expect(csrfHeader(postCall?.init)).toBe('csrf-onb-4');
    expect(JSON.parse(String(postCall?.init?.body))).toEqual({
      id: 'welcome-aboard',
      serviceSlug: 'lobby',
      placements: ['discover'],
      title: 'Welcome Aboard',
      body: 'Start browsing here.',
      actionLabel: 'Browse',
      action: { type: 'route', route: '#/discover' },
      enabled: true,
    });

    // Open created custom card editor and test two-tap ConfirmButton delete
    await user.click(screen.getByRole('button', { name: 'Edit Welcome Aboard' }));
    const editor = document.querySelector('[id$="-editor-welcome-aboard"]') as HTMLElement;
    const deleteBtn = within(editor).getByRole('button', { name: 'Delete' });

    // First tap arms without deleting
    await user.click(deleteBtn);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(within(editor).getByRole('button', { name: 'Are you sure?' })).toBe(deleteBtn);

    // Clicking outside disarms
    await user.click(screen.getByText('Welcome cards'));
    expect(within(editor).getByRole('button', { name: 'Delete' })).toBe(deleteBtn);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    // Arm and confirm on second tap -> sends DELETE with CSRF header
    await user.click(deleteBtn);
    await user.click(within(editor).getByRole('button', { name: 'Are you sure?' }));

    await waitFor(() => {
      expect(screen.queryAllByText('Welcome Aboard')).toHaveLength(0);
    });
    const deleteCall = calls.find(
      (c) => c.method === 'DELETE' && c.path === '/api/admin/onboarding/welcome-aboard',
    );
    expect(deleteCall).toBeDefined();
    expect(csrfHeader(deleteCall?.init)).toBe('csrf-onb-4');
  });

  it('supports bulk selection (row, group mixed/all, bulk disable, and placement updates)', async () => {
    const initial = makeAdminResponse();
    const afterBulk: OnboardingAdminResponse = {
      ...initial,
      services: initial.services.map((group) => ({
        ...group,
        templates: group.templates.map((t) =>
          t.id === 'plex.plexamp' || t.id === 'plex.custom-guide'
            ? { ...t, enabled: false }
            : t,
        ),
      })),
    };

    const { calls } = stubFetch({
      'GET /api/admin/onboarding': initial,
      'POST /api/admin/onboarding/bulk': afterBulk,
    });

    const { user } = renderWithProviders(<AdminOnboardingSection csrfToken="csrf-onb-5" />);

    const select = (await screen.findByRole('button', { name: 'Select' })) as HTMLButtonElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    await user.click(select);

    const region = await screen.findByRole('region', { name: 'Bulk onboarding actions' });
    expect(within(region).getByText('0 selected')).toBeTruthy();
    expect((within(region).getByRole('button', { name: 'Disable' }) as HTMLButtonElement).disabled).toBe(true);

    // Select one of two templates in plex -> group checkbox becomes mixed
    await user.click(screen.getByLabelText('Select Get Plexamp'));
    const plexGroupCheckbox = screen.getByLabelText('Select all in plex') as HTMLInputElement;
    expect(plexGroupCheckbox.getAttribute('aria-checked')).toBe('mixed');
    expect(within(region).getByText('1 selected')).toBeTruthy();

    // Click group checkbox to select all in plex
    await user.click(plexGroupCheckbox);
    expect(plexGroupCheckbox.getAttribute('aria-checked')).toBe('true');
    expect(within(region).getByText('2 selected')).toBeTruthy();

    // Bulk Disable
    await user.click(within(region).getByRole('button', { name: 'Disable' }));
    expect(await screen.findByText('Updated 2 cards')).toBeTruthy();

    // Bulk add placement via OverflowMenu
    await user.click(within(region).getByRole('button', { name: 'Show on placement' }));
    await user.click(await screen.findByRole('menuitem', { name: 'services' }));

    const bulkCalls = calls.filter(
      (c) => c.method === 'POST' && c.path === '/api/admin/onboarding/bulk',
    );
    expect(bulkCalls).toHaveLength(2);
    expect(csrfHeader(bulkCalls[0]?.init)).toBe('csrf-onb-5');
    expect(JSON.parse(String(bulkCalls[0]?.init?.body))).toEqual({
      templateIds: ['plex.plexamp', 'plex.custom-guide'],
      enabled: false,
    });
    expect(JSON.parse(String(bulkCalls[1]?.init?.body))).toEqual({
      templateIds: ['plex.plexamp', 'plex.custom-guide'],
      addPlacements: ['services'],
    });

    const done = within(region).getByRole('button', { name: 'Done' }) as HTMLButtonElement;
    await waitFor(() => expect(done.disabled).toBe(false));
    await user.click(done);
    expect(screen.queryByRole('region', { name: 'Bulk onboarding actions' })).toBeNull();
  });

  it('renders standalone TemplateEditor and NewCardForm directly', async () => {
    const onSaved = vi.fn();
    const onDeleted = vi.fn();
    const onCreated = vi.fn();
    const onCancel = vi.fn();

    stubFetch({
      'PUT /api/admin/onboarding/plex.custom-guide': makeAdminResponse(),
    });

    const { user } = renderWithProviders(
      <div>
        <TemplateEditor
          template={makeTemplate({ id: 'plex.custom-guide', custom: true })}
          csrfToken="csrf-direct"
          onSaved={onSaved}
          onDeleted={onDeleted}
        />
        <NewCardForm
          csrfToken="csrf-direct"
          onCreated={onCreated}
          onCancel={onCancel}
        />
      </div>,
    );

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('switch', { name: 'Enable plex.custom-guide' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
  });
});
