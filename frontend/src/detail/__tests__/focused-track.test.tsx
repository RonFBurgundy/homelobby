import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MusicLibraryAlbum, MusicLibraryTrack } from '@homelobby/shared';
import { ToastProvider } from '../../components/ui';
import { MusicLibraryAlbumModal } from '../../components/views/musicLibrary/MusicLibraryParts';
import { musicLibraryAlbumIdRef } from '../index';

const ALBUM: MusicLibraryAlbum = {
  sourceId: 'navidrome',
  id: 'al1',
  title: 'Discovery',
  artist: 'Daft Punk',
  artistId: 'ar1',
  year: 2001,
  genres: [],
  trackCount: 2,
  durationSeconds: 530,
  musicBrainzId: null,
  coverUrl: null,
};

const TRACKS: MusicLibraryTrack[] = [
  { id: 'tr1', title: 'One More Time', trackNumber: 1, discNumber: 1, durationSeconds: 320, artist: null },
  { id: 'tr2', title: 'Aerodynamic', trackNumber: 2, discNumber: 1, durationSeconds: 210, artist: null },
];

function renderModal(focusTrackId?: string): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <MusicLibraryAlbumModal
        album={ALBUM}
        tracks={TRACKS}
        loading={false}
        error={null}
        onClose={() => undefined}
        {...(focusTrackId !== undefined ? { focusTrackId } : {})}
      />
    </ToastProvider>,
  );
}

function rowFor(html: string, title: string): string {
  const rows = html.split('<li').slice(1);
  const row = rows.find((r) => r.includes(title));
  if (row === undefined) throw new Error(`no row for ${title}`);
  return row;
}

describe('reported track highlight', () => {
  it('marks only the focused track with aria-current and a Reported chip', () => {
    const html = renderModal('tr2');
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html.match(/Reported/g)).toHaveLength(1);
    const focused = rowFor(html, 'Aerodynamic');
    expect(focused).toContain('aria-current="true"');
    expect(focused).toContain('Reported');
    expect(focused).toContain('ring-amber');
    const other = rowFor(html, 'One More Time');
    expect(other).not.toContain('aria-current');
    expect(other).not.toContain('Reported');
  });

  it('marks nothing without a focus id or when the id is not on the album', () => {
    expect(renderModal()).not.toContain('aria-current');
    expect(renderModal('gone')).not.toContain('aria-current');
    expect(renderModal('gone')).toContain('One More Time');
  });

  it('album id refs carry the focus id only when given', () => {
    expect(musicLibraryAlbumIdRef('navidrome', 'al1', 'tr2').focusId).toBe('tr2');
    expect(musicLibraryAlbumIdRef('navidrome', 'al1')).not.toHaveProperty('focusId');
  });
});
