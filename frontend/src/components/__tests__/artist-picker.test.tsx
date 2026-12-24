import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtistSuggestion } from '@homelobby/shared';
import {
  ArtistPickerBody,
  setPickRating,
  toFavoriteInputs,
  togglePick,
  type ArtistPick,
} from '../music';
import { ArtCard } from '../ui';

const suggestion: ArtistSuggestion = { name: 'Radiohead', deezerId: '399', imageUrl: 'https://i/r.jpg' };
const pick: ArtistPick = { name: 'Radiohead', deezerId: '399', imageUrl: 'https://i/r.jpg', rating: 3 };

describe('artist pick helpers', () => {
  it('togglePick adds then removes', () => {
    const added = togglePick([], suggestion);
    expect(added).toHaveLength(1);
    expect(added[0]?.rating).toBe(5);
    expect(togglePick(added, { ...suggestion, name: 'radiohead' })).toHaveLength(0);
  });

  it('togglePick does not exceed 50', () => {
    const full = Array.from({ length: 50 }, (_, i) => ({ ...pick, name: `A${i}` }));
    expect(togglePick(full, suggestion)).toHaveLength(50);
  });

  it('setPickRating clamps to 1-5', () => {
    expect(setPickRating([pick], 'Radiohead', 9)[0]?.rating).toBe(5);
    expect(setPickRating([pick], 'Radiohead', 0)[0]?.rating).toBe(1);
    expect(setPickRating([pick], 'Radiohead', 4)[0]?.rating).toBe(4);
  });

  it('toFavoriteInputs drops http images and caps at 50', () => {
    const out = toFavoriteInputs([{ ...pick, imageUrl: 'http://i/r.jpg' }]);
    expect(out[0]?.imageUrl).toBe('');
    const many = Array.from({ length: 60 }, (_, i) => ({ ...pick, name: `A${i}` }));
    expect(toFavoriteInputs(many)).toHaveLength(50);
  });
});

describe('artist picker rendering', () => {
  it('renders picker body with one picked artist', () => {
    const html = renderToStaticMarkup(
      <ArtistPickerBody
        picks={[pick]}
        shown={[suggestion]}
        query=""
        searching={false}
        loading={false}
        error={null}
        limitMessage={null}
        searchId="s1"
        ratingServers={[]}
        share={false}
        seedsChanged={false}
        onQueryChange={() => undefined}
        onToggle={() => undefined}
        onRemove={() => undefined}
        onShareChange={() => undefined}
        onRefreshSuggestions={() => undefined}
      />,
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-label="Radiohead"');
    expect(html).toContain('aria-label="Remove Radiohead"');
    expect(html).toContain('1 picked (3 or more works best)');
    expect(html).toContain('More like your picks');
    expect(html).toContain('for="s1"');
    expect(html).not.toContain('Also tell');
  });

  it('shows the share switch only when a rating server exists, and the refresh button only after the picks moved on', () => {
    const html = renderToStaticMarkup(
      <ArtistPickerBody
        picks={[pick]}
        shown={[]}
        query=""
        searching={false}
        loading={false}
        error={null}
        limitMessage="You can pick up to 50 artists. Remove one to add another."
        searchId="s2"
        ratingServers={[{ serverId: 'p', name: 'Plexamp', kind: 'plex', stars: true }]}
        share
        seedsChanged
        onQueryChange={() => undefined}
        onToggle={() => undefined}
        onRemove={() => undefined}
        onShareChange={() => undefined}
        onRefreshSuggestions={() => undefined}
      />,
    );
    expect(html).toContain('Also tell Plexamp you like these');
    expect(html).toContain('Refresh suggestions');
    expect(html).toContain('You can pick up to 50 artists');
  });

  it('ArtCard pressed sets aria-pressed', () => {
    const html = renderToStaticMarkup(
      <ArtCard aspect="square" imageUrl={null} imageAlt="" placeholderIcon={<svg />} title="T" onOpen={() => undefined} pressed />,
    );
    expect(html).toContain('aria-pressed="true"');
  });
});
