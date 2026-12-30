// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaBackendInfo, RecentRequestItem } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import type { DetailRef } from '../../../../detail';
import type { RequestDetailSource, RequestMemberList } from '../../../../detail/requestSources';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import {
  RequestDetailModal,
  RequestDetailView,
} from '../../../views/requests/RequestDetailModal';

function getHeaders(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = init?.headers;
  if (!raw) return out;
  if (raw instanceof Headers) {
    raw.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
  } else if (Array.isArray(raw)) {
    for (const [k, v] of raw) out[k.toLowerCase()] = v;
  } else {
    for (const [k, v] of Object.entries(raw)) {
      if (v !== undefined) out[k.toLowerCase()] = String(v);
    }
  }
  return out;
}

const SEERR_BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: false, cancelOwn: true },
  viewer: { request4kMovie: false, request4kTv: false },
};

const MEDIA_ITEM: RecentRequestItem = {
  id: 'seerr:11',
  sourceId: 'seerr',
  domain: 'media',
  mediaType: 'movie',
  externalId: '603',
  title: 'The Matrix',
  subtitle: '1999',
  imageUrl: null,
  status: 'pending',
  requestedBy: 'alice',
  canCancel: true,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-03-01T00:00:00Z',
  group: null,
  book: null,
};

const PLAYLIST_ITEM: RecentRequestItem = {
  id: 'music:g1',
  sourceId: 'trackseerr',
  domain: 'music',
  mediaType: 'track',
  externalId: 'pl1',
  title: 'Road trip',
  subtitle: 'Spotify playlist',
  imageUrl: 'https://example.com/art.jpg',
  status: 'partially_available',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-03-01T00:00:00Z',
  group: { id: 'g1', kind: 'playlist', label: 'Road trip', count: 2, availableCount: 1 },
  book: null,
};

function renderModal(props: {
  item: RecentRequestItem;
  source?: RequestDetailSource | null;
  csrfToken?: string | null;
  onClose?: () => void;
  onViewRequest?: () => void;
  onOpenFocus?: (source: RequestDetailSource) => void;
}) {
  return renderWithProviders(
    <TitleActionsProvider
      csrfToken={props.csrfToken ?? 'csrf-detail-1'}
      userId={7}
      username="alice"
      isAdmin={false}
      navigate={vi.fn()}
      openDetail={vi.fn<(ref: DetailRef) => void>()}
      mediaBackend={SEERR_BACKEND}
      initialIssueProviders={[]}
      initialQuotas={[]}
      skipFetch
    >
      <RequestDetailModal
        item={props.item}
        source={props.source ?? null}
        csrfToken={props.csrfToken === undefined ? 'csrf-detail-1' : props.csrfToken}
        onClose={props.onClose ?? vi.fn()}
        {...(props.onViewRequest ? { onViewRequest: props.onViewRequest } : {})}
        onOpenFocus={props.onOpenFocus ?? vi.fn()}
      />
    </TitleActionsProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RequestDetailModal', () => {
  it('renders single media request, opens view request, and closes via button and Escape', async () => {
    const onClose = vi.fn();
    const onViewRequest = vi.fn();
    const { user } = renderModal({ item: MEDIA_ITEM, onClose, onViewRequest });

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Movie')).toBeTruthy();
    expect(within(dialog).getByText('Pending')).toBeTruthy();
    expect(within(dialog).getByText('by alice')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'More request options' }));
    const menu = await screen.findByRole('menu', { name: 'More request options' });
    await user.click(within(menu).getByRole('menuitem', { name: 'View request' }));
    expect(onViewRequest).toHaveBeenCalledTimes(1);

    await user.click(within(dialog).getByRole('button', { name: 'Close request detail' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending media request only after two-tap confirmation with X-CSRF-Token', async () => {
    const onClose = vi.fn();
    const { calls } = stubFetch({
      'DELETE /api/requests/item/seerr/seerr%3A11': { ok: true },
    });

    const { user } = renderModal({ item: MEDIA_ITEM, onClose });
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'More request options' }));
    const menu = await screen.findByRole('menu', { name: 'More request options' });

    // First tap arms "Are you sure?" and sends nothing
    await user.click(within(menu).getByRole('menuitem', { name: 'Cancel request' }));
    expect(within(menu).getByRole('menuitem', { name: 'Are you sure?' })).toBeTruthy();
    expect(calls).toHaveLength(0);

    // Escape disarms without cancelling or closing the menu
    await user.keyboard('{Escape}');
    expect(within(menu).getByRole('menuitem', { name: 'Cancel request' })).toBeTruthy();
    expect(calls).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();

    // Second tap confirms and sends DELETE with CSRF header
    await user.click(within(menu).getByRole('menuitem', { name: 'Cancel request' }));
    await user.click(within(menu).getByRole('menuitem', { name: 'Are you sure?' }));

    expect(await screen.findByText('Request cancelled.')).toBeTruthy();
    const del = calls.find((c) => c.method === 'DELETE' && c.path === '/api/requests/item/seerr/seerr%3A11');
    expect(del).toBeTruthy();
    expect(getHeaders(del!.init)['x-csrf-token']).toBe('csrf-detail-1');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the modal open and Cancel usable when cancel fails', async () => {
    const onClose = vi.fn();
    stubFetch({
      'DELETE /api/requests/item/seerr/seerr%3A11': errorResponse(500, 'Seerr offline'),
    });

    const { user } = renderModal({ item: MEDIA_ITEM, onClose });
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'More request options' }));
    const menu = await screen.findByRole('menu', { name: 'More request options' });
    await user.click(within(menu).getByRole('menuitem', { name: 'Cancel request' }));
    await user.click(within(menu).getByRole('menuitem', { name: 'Are you sure?' }));

    expect(await screen.findByText('Seerr offline')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(within(menu).getByRole('menuitem', { name: 'Cancel request' })).toBeTruthy();
  });

  it('loads group members, opens focus target, and requests a member track', async () => {
    const onOpenFocus = vi.fn();
    const requestTrack = vi.fn(async (token: string) => {
      expect(token).toBe('csrf-detail-1');
      return { status: 'requested' as const };
    });
    const loadMembers = vi.fn(
      async (): Promise<RequestMemberList> => ({
        summary: '1 of 2 in library',
        members: [
          {
            key: 't1',
            title: 'La Femme',
            subtitle: 'Air',
            tone: 'success',
            label: 'Available',
            requestable: false,
            request: null,
          },
          {
            key: 't2',
            title: 'Sexy Boy',
            subtitle: 'Air',
            tone: 'off',
            label: 'Missing',
            requestable: true,
            request: requestTrack,
          },
        ],
      }),
    );

    const source: RequestDetailSource = {
      id: 'trackseerr-playlist',
      canHandle: () => true,
      loadMembers,
      focusFor: () => ({ domain: 'music', section: 'playlists', itemId: 'pl1' }),
      focusLabel: 'Open playlist',
    };

    const { user } = renderModal({ item: PLAYLIST_ITEM, source, onOpenFocus });

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Sexy Boy')).toBeTruthy();
    expect(within(dialog).getByText('1 of 2 available')).toBeTruthy();
    expect(within(dialog).getByText('1 of 2 in library')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Request' }));
    expect(requestTrack).toHaveBeenCalledWith('csrf-detail-1');
    expect(await screen.findByText('Request submitted.')).toBeTruthy();
    const row = within(dialog).getByText('Sexy Boy').closest('li')!;
    expect(within(row).getByText('Requested')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Request' })).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Open playlist' }));
    expect(onOpenFocus).toHaveBeenCalledWith(source);
  });

  it('reloads members on refresh result, reports member request failure, and renders load error / feedback', async () => {
    let callCount = 0;
    const requestRefresh = vi.fn(async () => ({
      status: 'refresh' as const,
      message: 'Already requested upstream',
    }));
    const requestFail = vi.fn(async () => {
      throw new Error('TrackSeerr down');
    });

    const source: RequestDetailSource = {
      id: 'trackseerr-playlist',
      canHandle: () => true,
      loadMembers: async () => {
        callCount += 1;
        return {
          summary: null,
          members: [
            {
              key: 't1',
              title: 'Alpha',
              subtitle: null,
              tone: 'off',
              label: 'Missing',
              requestable: true,
              request: callCount === 1 ? requestRefresh : requestFail,
            },
          ],
        };
      },
    };

    const { user, unmount } = renderModal({ item: PLAYLIST_ITEM, source });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Alpha');

    await user.click(within(dialog).getByRole('button', { name: 'Request' }));
    expect(await screen.findByText('Already requested upstream')).toBeTruthy();
    await waitFor(() => expect(callCount).toBe(2));

    await user.click(within(dialog).getByRole('button', { name: 'Request' }));
    expect(await screen.findByText('TrackSeerr down')).toBeTruthy();
    unmount();

    // Load failure state
    const failingSource: RequestDetailSource = {
      id: 'failing',
      canHandle: () => true,
      loadMembers: async () => {
        throw new Error('Unable to load playlist tracks');
      },
    };
    renderModal({ item: PLAYLIST_ITEM, source: failingSource });
    expect((await screen.findByRole('alert')).textContent).toBe('Unable to load playlist tracks');

    // Presentational feedback banner
    renderWithProviders(
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={7}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        mediaBackend={SEERR_BACKEND}
        initialIssueProviders={[]}
        initialQuotas={[]}
        skipFetch
      >
        <RequestDetailView
          item={MEDIA_ITEM}
          list={null}
          loading={false}
          error={null}
          feedback="Updated just now"
          requestingKey={null}
          canRequest
          focusLabel={null}
          onClose={vi.fn()}
          onOpenFocus={null}
          onRequestMember={vi.fn()}
        />
      </TitleActionsProvider>,
    );
    expect(screen.getByRole('status').textContent).toBe('Updated just now');
  });
});
