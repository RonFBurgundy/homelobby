// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import { TrackseerrRequestsPanel } from '../../../views/requests/TrackseerrRequestsPanel';

const UNLINKED = "Your account isn't linked to TrackSeerr yet. Ask the server admin to add you.";

function summary(configured: boolean) {
  return {
    user: { id: 7, plexId: null, username: 'sam', email: null, thumb: null, role: 'user' },
    quotas: [],
    integrations: configured
      ? {
          trackseerr: {
            requiresUserAuth: false,
            accountLinked: false,
            username: 'sam',
            role: 'user',
            quota: null,
            autoApprove: null,
            scrobbles: null,
            location: null,
          },
        }
      : {},
  };
}

/** The server answers `configured: false` both for an unconfigured integration and an unlinked user. */
function stubPanel(accountSummary: unknown) {
  return stubFetch({
    'GET /api/requests/music/playlists': { configured: false, playlists: [], trackseerrUrl: null },
    'GET /api/account/summary': accountSummary,
  });
}

function renderPanel(isAdmin: boolean) {
  return renderWithProviders(
    <TrackseerrRequestsPanel active isAdmin={isAdmin} csrfToken="csrf-1" userId={7} />,
  );
}

describe('TrackSeerr panel unavailable message', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('tells an unlinked person to ask the admin, with no server settings', async () => {
    stubPanel(summary(true));
    renderPanel(false);

    expect(await screen.findByText(UNLINKED)).toBeTruthy();
    expect(screen.queryByText(/TRACKSEERR_URL/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add playlist' })).toBeNull();
  });

  it('gives an unlinked admin the same message when the integration is configured', async () => {
    stubPanel(summary(true));
    renderPanel(true);

    expect(await screen.findByText(UNLINKED)).toBeTruthy();
    expect(screen.queryByText(/TRACKSEERR_URL/)).toBeNull();
  });

  it('shows an admin the container settings when the integration is unconfigured', async () => {
    stubPanel(summary(false));
    renderPanel(true);

    expect(await screen.findByText(/Set TRACKSEERR_URL and TRACKSEERR_API_KEY/)).toBeTruthy();
    expect(screen.queryByText(UNLINKED)).toBeNull();
  });

  it('does not show a regular user the settings when the integration is unconfigured', async () => {
    stubPanel(summary(false));
    renderPanel(false);

    expect(await screen.findByText('Ask the server admin to set it up.')).toBeTruthy();
    expect(screen.queryByText(/TRACKSEERR_URL/)).toBeNull();
  });

  it('shows a neutral message when the account check fails', async () => {
    stubFetch({
      'GET /api/requests/music/playlists': { configured: false, playlists: [], trackseerrUrl: null },
      'GET /api/account/summary': () => {
        throw new Error('network down');
      },
    });
    renderPanel(true);

    expect(await screen.findByText('Music is unavailable for your account right now.')).toBeTruthy();
    expect(screen.queryByText(/TRACKSEERR_URL/)).toBeNull();
  });
});
