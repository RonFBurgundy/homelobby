import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TrackseerrScrobbleConfig } from '@homelobby/shared';
import { MusicConcertsTab } from '../views/account/MusicConcertsTab';

function render(scrobbles: TrackseerrScrobbleConfig | null): string {
  return renderToStaticMarkup(
    <MusicConcertsTab
      userId={7}
      data={{
        requiresUserAuth: false,
        accountLinked: true,
        username: 'alice',
        role: 'user',
        quota: null,
        autoApprove: null,
        scrobbles,
        location: null,
      }}
      csrfToken={null}
      notify={vi.fn()}
      updateData={vi.fn()}
    />,
  );
}

describe('MusicConcertsTab scrobbling section', () => {
  it('shows connected usernames and an unlink control for Last.fm', () => {
    const html = render({
      scrobblingEnabled: true,
      lastfmConnected: true,
      lastfmUsername: 'alice-fm',
      listenbrainzConnected: true,
      listenbrainzUsername: 'alice-lb',
    });
    expect(html).toContain('Connected as alice-fm');
    expect(html).toContain('Connected as alice-lb');
    expect(html).toContain('Unlink');
    expect(html).not.toContain('Connect Last.fm in TrackSeerr');
  });

  it('points to TrackSeerr for Last.fm and offers a token input when nothing is connected', () => {
    const html = render({
      scrobblingEnabled: false,
      lastfmConnected: false,
      lastfmUsername: null,
      listenbrainzConnected: false,
      listenbrainzUsername: null,
    });
    expect(html).toContain('Connect Last.fm in TrackSeerr');
    expect(html).toContain('Paste ListenBrainz token');
    expect(html).toContain('Scrobbling off');
    expect(html).not.toContain('Unlink');
  });
});
