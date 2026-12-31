// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import { TrackseerrRequestsPanel } from '../../../views/requests/TrackseerrRequestsPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TrackSeerr panel limited to some sub-tabs', () => {
  it('offers only the sub-tabs it was given, and switches between them', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/music/playlists': { configured: true, playlists: [], trackseerrUrl: null },
      'GET /api/requests/music/mixes': { configured: true, mixes: [], maxMixes: 10 },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user } = renderWithProviders(
      <TrackseerrRequestsPanel active csrfToken="csrf" userId={7} tabs={['playlists', 'mixes']} />,
    );
    const nav = screen.getByRole('tablist', { name: 'TrackSeerr sections' });
    expect(within(nav).getAllByRole('tab').map((b) => b.textContent)).toEqual([
      'Playlists',
      'Mixes',
    ]);
    await user.click(within(nav).getByRole('tab', { name: 'Mixes' }));
    await vi.waitFor(() =>
      expect(calls.some((c) => c.path === '/api/requests/music/mixes')).toBe(true),
    );
  });

  it('draws no tab row when a single sub-tab is left', () => {
    stubFetch({});
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderWithProviders(
      <TrackseerrRequestsPanel active csrfToken="csrf" userId={7} tabs={['mixes']} />,
    );
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});
