// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteSettings } from '@homelobby/shared';
import { errorResponse, renderWithProviders, stubFetch, type FetchCall, type FetchRoutes } from '../../../../test/dom';
import { tasteHiddenStore } from '../../../music/tasteHiddenStore';
import { TasteGenresSection } from '../../../music/TasteGenresSection';

const settings = (likedGenres: string[], hiddenGenres: string[] = []): TasteSettings => ({
  likedGenres,
  hiddenGenres,
  moreArtists: [],
  hiddenArtists: [],
  suggestedGenres: [],
});

/** Echoes each save back, the way the server does. */
const echo = (init: RequestInit | undefined): TasteSettings => {
  const body = JSON.parse(String(init?.body)) as { liked: string[]; hidden: string[] };
  return settings(body.liked, body.hidden);
};

const routes = (extra: FetchRoutes = {}): FetchRoutes => ({
  'GET /api/taste/settings': settings(['jazz']),
  'GET /api/music/taste/genres/search': { genres: ['Shoegaze'] },
  'PUT /api/taste/genres': echo,
  ...extra,
});

const saves = (calls: FetchCall[]): unknown[] =>
  calls.filter((c) => c.method === 'PUT').map((c) => JSON.parse(String(c.init?.body)) as unknown);

const liked = () => within(screen.getByRole('region', { name: 'Liked genres' }));
const hidden = () => within(screen.getByRole('region', { name: 'Hidden genres' }));
const results = async () => within(await screen.findByRole('list', { name: 'Genre results' }));

async function open(routeMap: FetchRoutes) {
  const stub = stubFetch(routeMap);
  const onSaved = vi.fn();
  const view = renderWithProviders(<TasteGenresSection csrfToken="csrf-g" userId={7} onSaved={onSaved} />);
  return { ...stub, ...view, onSaved };
}

describe('TasteGenresSection with GenreSearch', () => {
  beforeEach(() => tasteHiddenStore.setOwner(null));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('searches, likes a result with one save, then removes it', async () => {
    const { user, calls, onSaved } = await open(routes());
    await user.type(await screen.findByRole('searchbox', { name: 'Search genres' }), 'shoe');
    await user.click(await (await results()).findByRole('button', { name: 'Shoegaze' }));

    expect(await liked().findByText('Shoegaze')).toBeTruthy();
    expect(calls.find((c) => c.path === '/api/music/taste/genres/search')?.url).toContain('q=shoe');
    expect(saves(calls)).toEqual([{ liked: ['jazz', 'Shoegaze'], hidden: [] }]);
    const put = calls.find((c) => c.method === 'PUT');
    expect(new Headers(put?.init?.headers).get('X-CSRF-Token')).toBe('csrf-g');
    expect(onSaved).toHaveBeenCalledTimes(1);

    await user.click(liked().getByRole('button', { name: 'Remove Shoegaze' }));
    await waitFor(() => expect(liked().queryByText('Shoegaze')).toBeNull());
    expect(saves(calls)[1]).toEqual({ liked: ['jazz'], hidden: [] });
  });

  it('hides a result and unhides it again', async () => {
    const { user, calls } = await open(routes());
    await user.type(await screen.findByRole('searchbox', { name: 'Search genres' }), 'shoe');
    await user.click(await (await results()).findByRole('button', { name: 'Hide Shoegaze' }));

    expect(await hidden().findByText('Shoegaze')).toBeTruthy();
    expect(saves(calls)).toEqual([{ liked: ['jazz'], hidden: ['Shoegaze'] }]);
    await waitFor(() => expect(tasteHiddenStore.getSnapshot().genres.has('shoegaze')).toBe(true));

    await user.click(hidden().getByRole('button', { name: 'Unhide Shoegaze' }));
    await waitFor(() => expect(hidden().queryByText('Shoegaze')).toBeNull());
    expect(saves(calls)[1]).toEqual({ liked: ['jazz'], hidden: [] });
    expect(tasteHiddenStore.getSnapshot().genres.has('shoegaze')).toBe(false);
  });

  it('rolls back and reports a failed save', async () => {
    const { user } = await open(routes({ 'PUT /api/taste/genres': () => errorResponse(503, 'Taste is down') }));
    await user.click(await screen.findByRole('button', { name: 'Remove jazz' }));
    expect(await screen.findByText('Taste is down')).toBeTruthy();
    expect(liked().getByText('jazz')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Remove jazz' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('offers a typed name that is not listed and says when the service drops it', async () => {
    const { user, calls } = await open(
      routes({
        'GET /api/music/taste/genres/search': { genres: [] },
        'PUT /api/taste/genres': settings(['jazz']),
      }),
    );
    await user.type(await screen.findByRole('searchbox', { name: 'Search genres' }), 'zzz');
    await user.click(await screen.findByRole('button', { name: 'Add "zzz"' }));
    expect(await screen.findByText('"zzz" is not a genre your taste service recognises.')).toBeTruthy();
    expect(saves(calls)).toEqual([{ liked: ['jazz', 'zzz'], hidden: [] }]);
    expect(liked().queryByText('zzz')).toBeNull();
  });

  it('is read-only with a reason when there is no taste source', async () => {
    await open(routes({ 'GET /api/taste/settings': () => errorResponse(404, 'Taste discovery is not set up') }));
    expect(await screen.findByText(/once a taste source is set up/)).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});
