import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS, type PodcastEpisode, type PodcastSummary } from '@homelobby/shared';
import { PodcastsView } from '../views';
import { EpisodeList, PodcastDetailModal, PodcastGrid } from '../views/podcasts/PodcastParts';
import {
  formatEpisodeDate,
  formatEpisodeDuration,
  formatEpisodeSize,
} from '../views/podcasts/podcastFormat';
import { fetchPodcastDetail, fetchPodcasts } from '../../services';
import { createDefaultPageRegistry, isTabVisible, visibleNavItems } from '../../pages';

const podcast: PodcastSummary = {
  sourceId: 'audiobookshelf',
  id: 'li_1',
  title: 'The Show',
  author: 'Host',
  description: 'About <b>this</b> show',
  episodeCount: 2,
  coverUrl: '/api/podcasts/audiobookshelf/li_1/cover',
};

const episodes: PodcastEpisode[] = [
  {
    id: 'e2',
    title: 'Newest <i>one</i>',
    description: 'Plain text with <script>alert(1)</script>',
    publishedAt: '2024-03-05T10:00:00.000Z',
    durationSeconds: 3725,
    sizeBytes: 5 * 1024 * 1024,
    season: '2',
    episode: '7',
    downloadUrl: '/api/podcasts/audiobookshelf/li_1/episodes/e2/download',
  },
  {
    id: 'e1',
    title: 'Oldest',
    description: null,
    publishedAt: null,
    durationSeconds: null,
    sizeBytes: null,
    season: null,
    episode: null,
    downloadUrl: '/api/podcasts/audiobookshelf/li_1/episodes/e1/download',
  },
];

describe('podcast formatting', () => {
  it('formats dates, sizes and durations and hides missing values', () => {
    expect(formatEpisodeDate('2024-03-05T10:00:00.000Z')).toBe('Mar 5, 2024');
    expect(formatEpisodeDate(null)).toBeNull();
    expect(formatEpisodeDate('garbage')).toBeNull();
    expect(formatEpisodeSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatEpisodeSize(2048)).toBe('2 KB');
    expect(formatEpisodeSize(null)).toBeNull();
    expect(formatEpisodeDuration(3725)).toBe('1h 2m');
    expect(formatEpisodeDuration(0)).toBeNull();
  });
});

describe('podcast components', () => {
  it('renders the podcast grid with title, author, episode count and cover', () => {
    const html = renderToStaticMarkup(
      <PodcastGrid podcasts={[podcast]} gridClass="grid" onOpen={vi.fn()} />,
    );
    expect(html).toContain('The Show');
    expect(html).toContain('Host');
    expect(html).toContain('2 episodes');
    expect(html).toContain('/api/podcasts/audiobookshelf/li_1/cover');
  });

  it('renders episodes in order with download links and escapes text', () => {
    const html = renderToStaticMarkup(<EpisodeList episodes={episodes} />);
    expect(html.indexOf('Newest')).toBeLessThan(html.indexOf('Oldest'));
    expect(html).toContain('href="/api/podcasts/audiobookshelf/li_1/episodes/e2/download"');
    expect(html).toContain('download=""');
    expect(html).toContain('aria-label="Download Oldest"');
    expect(html).toContain('S2 E7');
    expect(html).toContain('Mar 5, 2024');
    expect(html).toContain('5.0 MB');
    expect(html).toContain('1h 2m');
    // Description markup is text, never injected as elements.
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<i>one</i>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('renders the detail modal with a load-more control while more episodes exist', () => {
    const base = {
      podcast,
      episodes,
      totalEpisodes: 40,
      loading: false,
      error: null,
      onLoadMore: vi.fn(),
      onClose: vi.fn(),
    };
    const more = renderToStaticMarkup(<PodcastDetailModal {...base} hasMore />);
    expect(more).toContain('role="dialog"');
    expect(more).toContain('40 episodes, newest first');
    expect(more).toContain('Load more episodes');
    const done = renderToStaticMarkup(<PodcastDetailModal {...base} hasMore={false} />);
    expect(done).not.toContain('Load more episodes');
    const failed = renderToStaticMarkup(
      <PodcastDetailModal {...base} episodes={[]} hasMore={false} error="Unable to load episodes." />,
    );
    expect(failed).toContain('role="alert"');
  });

  it('renders the page view shell with search and refresh', () => {
    const html = renderToStaticMarkup(<PodcastsView />);
    expect(html).toContain('Search podcasts...');
    expect(html).toContain('aria-label="Refresh podcasts"');
  });
});

describe('podcasts page registration', () => {
  it('is hidden unless the podcasts feature is available', () => {
    const registry = createDefaultPageRegistry();
    const media = [FEATURE_IDS.audiobooks, FEATURE_IDS.podcasts];
    const off = visibleNavItems(registry.list(), new Set([FEATURE_IDS.audiobooks]), media, 'user');
    const on = visibleNavItems(
      registry.list(),
      new Set([FEATURE_IDS.audiobooks, FEATURE_IDS.podcasts]),
      media,
      'user',
    );
    expect(off.map((p) => p.id)).not.toContain('podcasts');
    expect(on.map((p) => p.id)).toContain('podcasts');
    expect(on.findIndex((p) => p.id === 'audiobooks')).toBeLessThan(on.findIndex((p) => p.id === 'podcasts'));
    expect(isTabVisible('podcasts', off, registry)).toBe(false);
    expect(isTabVisible('podcasts', on, registry)).toBe(true);
    expect(registry.get('podcasts')?.requiresAnyFeature).toEqual([FEATURE_IDS.podcasts]);
  });
});

describe('podcast api client', () => {
  const listBody = { configured: true, items: [podcast], hasMore: false };
  const detailBody = { podcast, episodes, totalEpisodes: 2, hasMore: false };
  const ok = (body: unknown): typeof fetch =>
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

  it('builds list and detail URLs and validates the response', async () => {
    const listFetch = ok(listBody);
    const list = await fetchPodcasts({ q: ' hello world ', page: 2, limit: 24 }, listFetch);
    expect(list.items[0]?.title).toBe('The Show');
    expect(vi.mocked(listFetch).mock.calls[0]?.[0]).toBe('/api/podcasts?q=hello+world&page=2&limit=24');

    const detailFetch = ok(detailBody);
    const detail = await fetchPodcastDetail('audiobookshelf', 'li_1', { offset: 25, limit: 25 }, detailFetch);
    expect(detail.episodes).toHaveLength(2);
    expect(vi.mocked(detailFetch).mock.calls[0]?.[0]).toBe(
      '/api/podcasts/audiobookshelf/li_1?offset=25&limit=25',
    );
  });

  it('rejects a malformed payload', async () => {
    await expect(fetchPodcasts({}, ok({ configured: true }))).rejects.toThrow();
  });
});
