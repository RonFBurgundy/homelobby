// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Trash2, XCircle } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EreaderDevice, SeerrMediaDetail } from '@homelobby/shared';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { ConfirmButton, OverflowMenu } from '../../ui';
import { RowActions, TitleActionsProvider, TitleToolRow } from '../../../actions';
import { requestRowActionTarget, seerrMediaActionTarget } from '../../../actions/targets';
import { EreadersTab } from '../../views/account/EreadersTab';
import { AuthenticatorResetSection } from '../../../settings/AuthenticatorResetSection';

describe('ConfirmButton two-tap behavior', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('arms on first tap (updating label, accessible name, and aria-live) and confirms once on second tap', async () => {
    const onConfirm = vi.fn();
    const { user } = renderWithProviders(
      <ConfirmButton ariaLabel="Delete item" onConfirm={onConfirm}>
        Delete
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Delete item' });
    await user.click(btn);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBe(btn);
    expect(btn.getAttribute('data-armed')).toBe('true');
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Are you sure?');

    await user.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('data-armed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete item' })).toBe(btn);
  });

  it('disarms on pointer-down outside, Escape, blur, and 5 s timeout without running', async () => {
    const onConfirm = vi.fn();
    const { user } = renderWithProviders(
      <div>
        <button type="button">Outside</button>
        <ConfirmButton ariaLabel="Delete item" onConfirm={onConfirm}>
          Delete
        </ConfirmButton>
      </div>,
    );

    const btn = screen.getByRole('button', { name: 'Delete item' });

    // Outside click disarms
    await user.click(btn);
    expect(btn.getAttribute('data-armed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(btn.getAttribute('data-armed')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();

    // Escape disarms
    await user.click(btn);
    expect(btn.getAttribute('data-armed')).toBe('true');
    await user.keyboard('{Escape}');
    expect(btn.getAttribute('data-armed')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();

    // Blur disarms
    await user.click(btn);
    expect(btn.getAttribute('data-armed')).toBe('true');
    fireEvent.blur(btn);
    expect(btn.getAttribute('data-armed')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();

    // 5 s timeout disarms
    vi.useFakeTimers();
    fireEvent.click(btn);
    expect(btn.getAttribute('data-armed')).toBe('true');
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(btn.getAttribute('data-armed')).toBe('true');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(btn.getAttribute('data-armed')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('blocks repeat clicks while busy and disarms on rejection', async () => {
    let rejectFn: (err: Error) => void = () => undefined;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectFn = reject;
        }),
    );
    const onError = vi.fn();

    const { user } = renderWithProviders(
      <ConfirmButton ariaLabel="Delete item" onConfirm={onConfirm} onError={onError}>
        Delete
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Delete item' }) as HTMLButtonElement;
    await user.click(btn);
    await user.click(btn);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');

    await user.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectFn(new Error('Boom'));
    });

    await waitFor(() => {
      expect(btn.disabled).toBe(false);
    });
    expect(btn.getAttribute('data-armed')).toBeNull();
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
  });

  it('supports iconOnly buttons with compact visual armed state and full accessible name', async () => {
    const onConfirm = vi.fn();
    const { user } = renderWithProviders(
      <ConfirmButton iconOnly ariaLabel="Delete item" onConfirm={onConfirm}>
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Delete item' });
    await user.click(btn);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBe(btn);
    expect(btn.getAttribute('title')).toBe('Are you sure?');

    await user.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('Title actions & OverflowMenu two-tap confirm', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('RowActions cancel-request arms on first tap, disarms on outside tap, and runs on second tap', async () => {
    const onCancel = vi.fn(async () => undefined);
    const target = requestRowActionTarget({
      integration: 'books',
      id: '5',
      title: 'Dune',
      canReport: false,
      issueTarget: null,
      canCancel: true,
      cancelling: false,
      onCancel,
      editing: false,
    });

    const { user } = renderWithProviders(
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        initialQuotas={[]}
        initialIssueProviders={[]}
        skipFetch
      >
        <div>
          <button type="button">Outside</button>
          <RowActions target={target} csrfToken="csrf-1" />
        </div>
      </TitleActionsProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(onCancel).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('OverflowMenu & TitleToolRow split menu keep menu open on first tap of confirm item and run on second tap', async () => {
    const onCancelRequest = vi.fn(async () => undefined);
    const detail: SeerrMediaDetail = {
      id: 603,
      mediaType: 'movie',
      mediaDbId: 42,
      title: 'The Matrix',
      tagline: null,
      overview: 'A computer hacker learns about the true nature of reality.',
      posterUrl: null,
      backdropUrl: null,
      releaseDate: '1999-03-31',
      runtime: 136,
      voteAverage: null,
      genres: [],
      status: 'pending',
      status4k: 'unknown',
      releaseStatus: null,
      seasons: [],
      trailerUrl: null,
      cast: [],
      recommendations: [],
    };
    const target = seerrMediaActionTarget(detail, {
      existingRequest: {
        id: 'seerr:11',
        sourceId: 'seerr',
        domain: 'media',
        mediaType: 'movie',
        externalId: '603',
        title: 'The Matrix',
        subtitle: null,
        imageUrl: null,
        status: 'pending',
        requestedBy: 'alice',
        canCancel: false,
        cancelRemovesRecordOnly: false,
        createdAt: '2026-01-01T00:00:00Z',
        group: null,
        book: null,
      },
      onViewRequest: vi.fn(),
      onCancelRequest,
    });

    const { user } = renderWithProviders(
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialQuotas={[]}
        initialIssueProviders={[]}
        skipFetch
      >
        <TitleToolRow target={target} csrfToken="csrf-1" />
      </TitleActionsProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'More request options' }));
    const menu = await screen.findByRole('menu', { name: 'More request options' });
    const cancelItem = within(menu).getByRole('menuitem', { name: 'Cancel request' });

    await user.click(cancelItem);
    expect(onCancelRequest).not.toHaveBeenCalled();
    expect(screen.getByRole('menu', { name: 'More request options' })).toBeTruthy();
    const armedItem = within(menu).getByRole('menuitem', { name: 'Are you sure?' });
    expect(armedItem.getAttribute('data-armed')).toBe('true');

    await user.click(armedItem);
    await waitFor(() => {
      expect(onCancelRequest).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByRole('menu', { name: 'More request options' })).toBeNull();
    });
  });

  it('OverflowMenu Escape disarms a confirm menu item without closing the menu', async () => {
    const onDelete = vi.fn();
    const { user } = renderWithProviders(
      <OverflowMenu
        label="Row options"
        items={[
          { key: 'view', label: 'View', onSelect: vi.fn() },
          {
            key: 'delete',
            label: 'Delete',
            icon: <XCircle className="h-3.5 w-3.5" />,
            variant: 'danger',
            confirm: true,
            onSelect: onDelete,
          },
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Row options' }));
    const menu = await screen.findByRole('menu', { name: 'Row options' });
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(within(menu).getByRole('menuitem', { name: 'Are you sure?' })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('menu', { name: 'Row options' })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeTruthy();
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe('Converted settings actions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('EreadersTab: Delete requires two taps and outside click disarms without calling onRemoveDevice', async () => {
    const onRemoveDevice = vi.fn(async () => true);
    const devices: EreaderDevice[] = [
      {
        id: 2,
        label: 'Kobo Clara',
        email: 'clara@kobo.example.com',
        isDefault: false,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ];

    const { user } = renderWithProviders(
      <div>
        <button type="button">Outside</button>
        <EreadersTab
          devices={devices}
          smtpConfigured
          saving={false}
          onAddDevice={vi.fn(async () => true)}
          onRemoveDevice={onRemoveDevice}
        />
      </div>,
    );

    await user.click(screen.getByRole('button', { name: 'Delete Kobo Clara' }));
    expect(onRemoveDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(onRemoveDevice).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete Kobo Clara' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete Kobo Clara' }));
    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    expect(onRemoveDevice).toHaveBeenCalledWith(2);
  });

  it('AuthenticatorResetSection: shows inline warning and resets only on second tap', async () => {
    const { calls } = stubFetch({
      'GET /api/admin/users/totp': {
        users: [{ userId: 4, username: 'dana', role: 'user' }],
      },
      'POST /api/admin/users/4/totp/reset': { ok: true },
    });

    const { user } = renderWithProviders(<AuthenticatorResetSection csrfToken="csrf-1" />);

    const resetBtn = await screen.findByRole('button', { name: 'Reset authenticator for dana' });
    expect(
      screen.getByText('This signs the person out and they must set up their authenticator again.'),
    ).toBeTruthy();

    await user.click(resetBtn);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Are you sure?' }));
    await waitFor(() => {
      expect(screen.queryByText('dana')).toBeNull();
    });
    expect(
      calls.filter((c) => c.method === 'POST' && c.path === '/api/admin/users/4/totp/reset'),
    ).toHaveLength(1);
  });
});
