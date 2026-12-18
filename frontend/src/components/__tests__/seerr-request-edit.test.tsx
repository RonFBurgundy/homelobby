import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SeerrSeasonInfo } from '@homelobby/shared';
import { updateSeerrRequestSeasons } from '../../services';
import { SeerrSeasonEditorView, seasonEditState } from '../views/requests';

function season(n: number, status: SeerrSeasonInfo['status'], episodes = 10): SeerrSeasonInfo {
  return { seasonNumber: n, name: `Season ${n}`, episodeCount: episodes, airDate: null, status };
}

describe('seasonEditState', () => {
  const all = [{ seasonNumber: 1 }, { seasonNumber: 2 }, { seasonNumber: 3 }];

  it('is unchanged and not savable when selection equals current', () => {
    expect(seasonEditState(all, [1, 2], [2, 1])).toEqual({ canSave: false, added: [], removed: [] });
  });

  it('reports added and removed seasons', () => {
    expect(seasonEditState(all, [1, 2], [2, 3])).toEqual({
      canSave: true,
      added: [3],
      removed: [1],
    });
  });

  it('cannot save an empty selection', () => {
    expect(seasonEditState(all, [1], [])).toEqual({ canSave: false, added: [], removed: [1] });
  });

  it('ignores selected seasons the show does not have', () => {
    expect(seasonEditState(all, [1], [1, 9]).canSave).toBe(false);
  });
});

describe('SeerrSeasonEditorView', () => {
  const noop = (): void => undefined;

  it('renders a labelled checkbox per season and disables available ones', () => {
    const html = renderToStaticMarkup(
      <SeerrSeasonEditorView
        seasons={[season(1, 'available', 8), season(2, 'unknown', 10), season(3, 'unknown', 6)]}
        current={[1, 2]}
        selected={[1, 2]}
        saving={false}
        error={null}
        onToggle={noop}
        onSave={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('Season 1 \u00b7 8 episodes');
    expect(html).toContain('Season 2 \u00b7 10 episodes');
    expect(html).toContain('Season 3 \u00b7 6 episodes');
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html.match(/<label for=/g)).toHaveLength(3);
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2); // season 1 + Save
    expect(html).toContain('Available');
  });

  it('shows an inline alert on error', () => {
    const html = renderToStaticMarkup(
      <SeerrSeasonEditorView
        seasons={[season(1, 'unknown')]}
        current={[1]}
        selected={[1]}
        saving={false}
        error="Only pending requests can be changed"
        onToggle={noop}
        onSave={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Only pending requests can be changed');
  });
});

describe('updateSeerrRequestSeasons', () => {
  it('PUTs seasons with the CSRF header to the right URL', async () => {
    const record = {
      id: 7,
      mediaType: 'tv',
      mediaId: 1396,
      title: 'Breaking Bad',
      posterUrl: null,
      releaseDate: null,
      status: 'pending',
      mediaStatus: 'pending',
      is4k: false,
      seasons: [1, 2],
      requestedBy: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(record), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const result = await updateSeerrRequestSeasons(7, [1, 2], 'csrf-1', fetchMock);
    expect(result.seasons).toEqual([1, 2]);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/requests/7/seasons', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-1' },
      body: JSON.stringify({ seasons: [1, 2] }),
      credentials: 'same-origin',
    });
  });
});
