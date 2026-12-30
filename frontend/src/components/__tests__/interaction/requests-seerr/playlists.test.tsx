// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MusicMixErrorCode, MusicMixResult, MusicMixTrack } from '@homelobby/shared';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import { AddPlaylistModal } from '../../../views/requests/AddPlaylistModal';
import {
  MixErrorCallout,
  MixPreviewPanel,
  MixResultPanel,
  MixTrackList,
} from '../../../views/requests/MixPanels';
import { PlaylistTrackList } from '../../../views/requests/PlaylistTrackList';
import {
  PlexPlaylistsGroup,
  PlexPlaylistsGroupView,
} from '../../../views/requests/PlexPlaylistsGroup';
import type { PlaylistTrackEntry } from '../../../views/requests/playlistSelection';

const TRACKS: MusicMixTrack[] = [
  { artist: 'Air', title: 'La Femme', album: null, origin: 'library', status: 'available' },
  { artist: 'Daft Punk', title: 'Veridis Quo', album: null, origin: 'discovery', status: 'missing' },
];

const MIX_RESULT: MusicMixResult = {
  mixId: 'mx1',
  generatedAt: '2026-04-01T00:00:00Z',
  total: 2,
  available: 1,
  missing: 1,
  acquisitionsQueued: 1,
  quotaRemaining: null,
  synced: true,
  syncError: 'Plex sync skipped',
  tracks: TRACKS,
};

function trackEntry(key: string, title: string, requestable: boolean): PlaylistTrackEntry {
  return {
    key,
    track: {
      title,
      artist: 'Air',
      album: 'Moon Safari',
      position: 1,
      availability: requestable ? 'missing' : 'available',
      requestState: null,
      requestable,
    },
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AddPlaylistModal', () => {
  it('stays hidden when closed, validates empty input, and submits trimmed URL with optional service', async () => {
    const onSubmit = vi.fn(async () => true);
    const onClose = vi.fn();

    const { user, rerender } = renderWithProviders(
      <AddPlaylistModal open={false} submitting={false} onSubmit={onSubmit} onClose={onClose} />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<AddPlaylistModal open submitting={false} onSubmit={onSubmit} onClose={onClose} />);
    const dialog = await screen.findByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Add playlist' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Please enter a playlist URL or ID.');
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Playlist URL or ID'), '  pl-123  ');
    await user.selectOptions(within(dialog).getByLabelText('Music service'), 'youtube_music');
    await user.selectOptions(within(dialog).getByLabelText('Music service'), '');
    await user.selectOptions(within(dialog).getByLabelText('Music service'), 'deezer');
    await user.click(within(dialog).getByRole('button', { name: 'Add playlist' }));

    expect(onSubmit).toHaveBeenCalledWith({ urlOrId: 'pl-123', service: 'deezer' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the modal open on rejected submit and closes on Cancel', async () => {
    const onSubmit = vi.fn(async () => false);
    const onClose = vi.fn();

    const { user } = renderWithProviders(
      <AddPlaylistModal open submitting={false} onSubmit={onSubmit} onClose={onClose} />,
    );
    const dialog = await screen.findByRole('dialog');

    await user.type(within(dialog).getByLabelText('Playlist URL or ID'), 'bad-id');
    await user.click(within(dialog).getByRole('button', { name: 'Add playlist' }));

    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Unable to add playlist. Check the URL/ID and try again.',
    );
    expect(onClose).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('MixPanels', () => {
  it('renders error callouts across codes and triggers Set up favourite artists', async () => {
    const onOpenAccount = vi.fn();
    const { user, rerender } = renderWithProviders(
      <MixErrorCallout code="insufficient_history" onOpenAccount={onOpenAccount} />,
    );
    await user.click(screen.getByRole('button', { name: 'Set up favourite artists' }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);

    const codes: Array<[MusicMixErrorCode | null, string]> = [
      ['cooldown', 'generated recently'],
      ['already_running', 'already being generated'],
      ['mix_limit', 'maximum of 10 mixes'],
      ['invalid', 'Check the mix settings'],
      ['music_unlinked', 'linked Plex account'],
      [null, "Couldn't reach TrackSeerr"],
    ];
    for (const [code, snippet] of codes) {
      rerender(<MixErrorCallout code={code} />);
      expect(screen.getByRole('alert').textContent).toContain(snippet);
    }
  });

  it('renders preview tracks, empty state, and result panel with Check result action', async () => {
    const onCheckResult = vi.fn();
    const { user, rerender } = renderWithProviders(
      <>
        <MixPreviewPanel tracks={[]} />
        <MixResultPanel result={null} generating onCheckResult={onCheckResult} />
      </>,
    );

    expect(screen.getByText('No tracks.')).toBeTruthy();
    expect(screen.getByText('Not generated yet.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Check result' }));
    expect(onCheckResult).toHaveBeenCalledTimes(1);

    rerender(
      <>
        <MixTrackList tracks={TRACKS} />
        <MixResultPanel result={MIX_RESULT} generating checking onCheckResult={onCheckResult} />
      </>,
    );

    expect(screen.getAllByText('Air — La Femme').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('1 of 2 in library · 1 missing · 1 requested')).toBeTruthy();
    expect(screen.getByText('Synced to Plex')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Plex sync skipped');
    expect((screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('PlaylistTrackList', () => {
  it('triggers Select all, per-track checkbox, Request one, Request selected, and Request missing', async () => {
    const entries = [
      trackEntry('k1', 'La Femme', true),
      trackEntry('k2', 'Sexy Boy', true),
      trackEntry('k3', 'All I Need', false),
    ];
    const onToggle = vi.fn();
    const onToggleAll = vi.fn();
    const onRequestOne = vi.fn();
    const onRequestSelected = vi.fn();
    const onRequestMissing = vi.fn();

    const { user, rerender } = renderWithProviders(
      <PlaylistTrackList
        playlistId="pl1"
        entries={entries}
        totals={{ total: 3, missing: 2 }}
        selectedKeys={new Set(['k1'])}
        requestingId={null}
        batchBusy={false}
        onToggle={onToggle}
        onToggleAll={onToggleAll}
        onRequestOne={onRequestOne}
        onRequestSelected={onRequestSelected}
        onRequestMissing={onRequestMissing}
      />,
    );

    expect(screen.getByText('1 of 3 in library · 2 missing')).toBeTruthy();
    expect(screen.getByText('1 selected')).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(onToggleAll).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('checkbox', { name: 'Select Sexy Boy' }));
    expect(onToggle).toHaveBeenCalledWith('k2');

    await user.click(screen.getByRole('button', { name: 'Request La Femme' }));
    expect(onRequestOne).toHaveBeenCalledWith(entries[0]);

    await user.click(screen.getByRole('button', { name: 'Request selected (1)' }));
    expect(onRequestSelected).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Request missing (2)' }));
    expect(onRequestMissing).toHaveBeenCalledTimes(1);

    // Over batch limit (> 50 selected) disables Request selected and shows warning
    const tooMany = new Set(Array.from({ length: 51 }, (_, i) => `k${i}`));
    rerender(
      <PlaylistTrackList
        playlistId="pl1"
        entries={entries}
        totals={{ total: 3, missing: 2 }}
        selectedKeys={tooMany}
        requestingId={null}
        batchBusy={false}
        onToggle={onToggle}
        onToggleAll={onToggleAll}
        onRequestOne={onRequestOne}
        onRequestSelected={onRequestSelected}
        onRequestMissing={onRequestMissing}
      />,
    );
    expect(screen.getByText('Up to 50 at a time')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Request selected (51)' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('PlexPlaylistsGroup', () => {
  it('loads Plex playlists and toggles track inspection on click', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/music/plex-playlists': {
        configured: true,
        playlists: [
          {
            ratingKey: '99',
            title: 'Plex mix',
            kind: 'regular',
            trackCount: 1,
            durationMs: 125000,
            thumbUrl: null,
            updatedAt: null,
          },
        ],
      },
      'GET /api/requests/music/plex-playlists/99/items': {
        items: [{ id: 'i1', title: 'Sexy Boy', artist: 'Air', album: 'Moon Safari', durationMs: 125000 }],
      },
    });

    const { user } = renderWithProviders(<PlexPlaylistsGroup active />);
    await screen.findByText('From your Plex (1)');

    const toggle = screen.getByRole('button', { name: 'Show tracks' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await user.click(toggle);
    expect(await screen.findByText('Sexy Boy')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide tracks' }).getAttribute('aria-expanded')).toBe('true');
    expect(calls.some((c) => c.path === '/api/requests/music/plex-playlists/99/items')).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Hide tracks' }));
    expect(screen.queryByText('Sexy Boy')).toBeNull();
  });

  it('renders empty items, error banner, and null when no Plex playlists exist', async () => {
    const onSelect = vi.fn();
    const { user, rerender } = renderWithProviders(
      <PlexPlaylistsGroupView
        playlists={[
          {
            ratingKey: '10',
            title: '',
            kind: 'regular',
            trackCount: 0,
            durationMs: 0,
            thumbUrl: null,
            updatedAt: null,
          },
        ]}
        selectedKey="10"
        items={[]}
        itemsLoading={false}
        error="Plex offline"
        onSelect={onSelect}
      />,
    );

    expect(screen.getByRole('status').textContent).toBe('Plex offline');
    expect(screen.getByText('Untitled playlist')).toBeTruthy();
    expect(screen.getByText('No tracks in this playlist.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Hide tracks' }));
    expect(onSelect).toHaveBeenCalledWith('10');

    rerender(
      <PlexPlaylistsGroupView
        playlists={[]}
        selectedKey={null}
        items={[]}
        itemsLoading={false}
        error={null}
        onSelect={onSelect}
      />,
    );
    expect(screen.queryByRole('region', { name: 'Your Plex playlists' })).toBeNull();
  });
});
