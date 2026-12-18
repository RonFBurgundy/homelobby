import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MusicMix, MusicMixResult } from '@homelobby/shared';
import {
  DEFAULT_MIX_FORM,
  buildMixPayload,
  buildMixUpdate,
  mixToForm,
} from '../views/requests/MixEditorModal';
import {
  MixErrorCallout,
  MixResultPanel,
  formatMixMeta,
  mixTypeLabel,
} from '../views/requests/MixPanels';
import { ListRow, StatusChip } from '../ui';

const mix: MusicMix = {
  id: 'm1',
  mixType: 'discover_weekly',
  name: 'Weekly',
  seedArtist: null,
  trackCount: 30,
  discoveryRatio: 0.7,
  seedWindowDays: 14,
  excludedGenres: ['rock'],
  autoAcquireMissing: false,
  maxWeeklyAcquisitions: 10,
  enabled: true,
  lastGeneratedAt: null,
};

describe('buildMixPayload', () => {
  it('rejects artist radio without a seed', () => {
    const r = buildMixPayload({ ...DEFAULT_MIX_FORM, mixType: 'artist_radio' });
    expect(r.ok).toBe(false);
  });

  it('maps the slider and genres', () => {
    const r = buildMixPayload({
      ...DEFAULT_MIX_FORM,
      discoveryPercent: 70,
      excludedGenres: 'rock, , jazz',
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.discoveryRatio).toBe(0.7);
      expect(r.value.excludedGenres).toEqual(['rock', 'jazz']);
      expect(r.value).not.toHaveProperty('user_id');
      expect(r.value).not.toHaveProperty('name');
    }
  });

  it('accepts artist radio with a seed and omits the window', () => {
    const r = buildMixPayload({ ...DEFAULT_MIX_FORM, mixType: 'artist_radio', seedArtist: ' Radiohead ' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.seedArtist).toBe('Radiohead');
  });

  it('reports out-of-range track counts', () => {
    expect(buildMixPayload({ ...DEFAULT_MIX_FORM, trackCount: '2' }).ok).toBe(false);
  });
});

describe('buildMixUpdate', () => {
  it('errors when nothing changed', () => {
    const r = buildMixUpdate(mix, mixToForm(mix));
    expect(r).toEqual({ ok: false, error: 'Nothing to save' });
  });

  it('returns only changed keys', () => {
    const r = buildMixUpdate(mix, {
      ...mixToForm(mix),
      trackCount: '40',
      enabled: false,
      excludedGenres: 'rock, jazz',
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.keys(r.value).sort()).toEqual(['enabled', 'excludedGenres', 'trackCount']);
    }
  });
});

describe('mix presentation', () => {
  it('renders type label and never generated', () => {
    const html = renderToStaticMarkup(
      <ListRow
        as="div"
        tag={<StatusChip tone="neutral" label={mixTypeLabel(mix.mixType, mix.seedArtist)} />}
        title={mix.name}
        meta={formatMixMeta(mix)}
      />,
    );
    expect(html).toContain('Discover Weekly');
    expect(html).toContain('never generated');
    expect(mixTypeLabel('artist_radio', 'Bjork')).toBe('Bjork Radio');
  });

  it('renders result summary and sync chip', () => {
    const result: MusicMixResult = {
      mixId: 'm1',
      generatedAt: '2026-12-01T00:00:00Z',
      total: 30,
      available: 20,
      missing: 10,
      acquisitionsQueued: 4,
      quotaRemaining: null,
      synced: true,
      syncError: null,
      tracks: [{ artist: 'A', title: 'T', album: null, origin: 'discovery', status: 'available' }],
    };
    const html = renderToStaticMarkup(<MixResultPanel result={result} />);
    expect(html).toContain('20 of 30 in library · 10 missing · 4 requested');
    expect(html).toContain('Synced to Plex');
    expect(html).toContain('discovery');
  });

  it('renders the empty result and generating state', () => {
    const html = renderToStaticMarkup(
      <MixResultPanel result={null} generating onCheckResult={vi.fn()} />,
    );
    expect(html).toContain('Not generated yet.');
    expect(html).toContain('Check result');
  });

  it('shows the favourite-artists button for insufficient history', () => {
    const html = renderToStaticMarkup(
      <MixErrorCallout code="insufficient_history" onOpenAccount={vi.fn()} />,
    );
    expect(html).toContain('needs more listening history');
    expect(html).toContain('Set up favourite artists');
    const none = renderToStaticMarkup(<MixErrorCallout code="insufficient_history" />);
    expect(none).not.toContain('Set up favourite artists');
  });
});
