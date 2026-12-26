import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MusicDetailResponse } from '@homelobby/shared';
import { ToastProvider } from '../../components/ui';
import { MusicDetailModal } from '../../components/views/requests/MusicDetailModal';

const DETAIL: MusicDetailResponse = {
  kind: 'album',
  id: 'alb-1',
  title: 'Discovery',
  artist: 'Daft Punk',
  coverUrl: null,
  releaseDate: '2001-03-12',
  status: null,
  tracks: [
    { id: 'trk-1', title: 'One More Time', trackNumber: 1, durationSeconds: 320, status: null },
    { id: 'trk-2', title: 'Aerodynamic', trackNumber: 2, durationSeconds: 207, status: null },
  ],
  albums: [],
};

function render(focusTrackId?: string): string {
  return renderToStaticMarkup(
    <ToastProvider>
      <MusicDetailModal
        open
        detail={DETAIL}
        loading={false}
        error={null}
        requestingId={null}
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onRequestDiscoveryItem={vi.fn()}
        onRequestCustom={vi.fn()}
        {...(focusTrackId !== undefined ? { focusTrackId } : {})}
      />
    </ToastProvider>,
  );
}

function rowFor(html: string, title: string): string {
  const row = html.split('<li').slice(1).find((r) => r.includes(title));
  if (row === undefined) throw new Error(`no row for ${title}`);
  return row;
}

describe('TrackSeerr album reported-track highlight', () => {
  it('marks only the focused track with aria-current and a Reported chip', () => {
    const html = render('trk-2');
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    const focused = rowFor(html, 'Aerodynamic');
    expect(focused).toContain('aria-current="true"');
    expect(focused).toContain('Reported');
    expect(focused).toContain('ring-amber');
    expect(rowFor(html, 'One More Time')).not.toContain('aria-current');
  });

  it('highlights nothing without a focus id or for an unknown track', () => {
    expect(render()).not.toContain('aria-current');
    expect(render('missing')).not.toContain('Reported');
  });
});
