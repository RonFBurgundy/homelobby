import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TasteMap, TasteMapArtist } from '@homelobby/shared';
import type { UseTasteMapReturn } from '../../hooks/useTasteMap';
import { ReportIssueModal } from '../media/ReportIssueModal';
import { TasteTuningModal } from '../music/TasteTuningModal';
import { TasteMapPanel } from '../music/tasteMap/TasteMapPanel';

describe('calm-modals static invariants', () => {
  it('ReportIssueModal reserves a min-h-[1.25rem] validation slot below the textarea with no action banner', () => {
    const html = renderToStaticMarkup(
      <ReportIssueModal
        open
        descriptor={{
          provider: 'seerr',
          target: { kind: 'movie', id: '1', title: 'Dune' },
        }}
        providers={[
          {
            id: 'seerr',
            label: 'Seerr',
            domain: 'media',
            capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
            issueTypes: [{ id: 'video', label: 'Video' }],
            detailFields: [],
            maxMessageLength: 500,
          },
        ]}
        csrfToken="csrf"
        onClose={vi.fn()}
      />,
    );
    expect(html).toContain('min-h-[1.25rem]');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('role="status"');
  });

  it('TasteTuningModal renders without a top alert banner on initial open', () => {
    const html = renderToStaticMarkup(
      <TasteTuningModal open csrfToken="csrf" userId={1} onClose={vi.fn()} />,
    );
    expect(html).toContain('Tune your picks');
    expect(html).not.toContain('role="alert"');
  });

  it('TasteMapPanel floats the keyboard artist list as an absolute overlay and omits inline notice text', () => {
    const artist: TasteMapArtist = {
      key: 'a:1',
      name: 'Radiohead',
      genre: 'rock',
      x: 0.5,
      y: 0.5,
      weight: 1,
      owned: true,
      liked: false,
      reason: null,
      discoveryId: '1',
      libraryArtistId: null,
    };
    const data: TasteMap = {
      window: '365d',
      builtAt: '2026-01-01T00:00:00Z',
      status: 'ready',
      name: '',
      deezerId: '',
      imageUrl: '',
      genres: [{ name: 'rock', x: 0.5, y: 0.5, weight: 1, radius: 100, liked: false }],
      artists: [artist],
      links: [],
    };
    const taste: UseTasteMapReturn = {
      window: '365d',
      setWindow: vi.fn(),
      data,
      isLoading: false,
      isBuilding: false,
      error: null,
      selection: null,
      setSelection: vi.fn(),
      selectedArtist: null,
      selectedGenre: null,
      hiddenArtists: new Set(),
      hiddenGenres: new Set(),
      sendFeedback: vi.fn(async () => undefined),
      notice: { tone: 'ok', message: 'Noted' },
      reload: vi.fn(),
    };
    const html = renderToStaticMarkup(<TasteMapPanel taste={taste} onOpenArtist={vi.fn()} />);
    expect(html).toContain('aria-label="Artists on the map"');
    expect(html).toContain('focus-within:absolute');
    expect(html).not.toContain('Noted');
  });
});
