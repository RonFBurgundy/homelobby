import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IssueProviderInfo, SeerrMediaDetail } from '@homelobby/shared';

const services = vi.hoisted(() => ({
  fetchMediaDiscover: vi.fn(),
  fetchSeerrMediaDetail: vi.fn(),
}));

vi.mock('../../services', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services')>()),
  fetchMediaDiscover: services.fetchMediaDiscover,
  fetchSeerrMediaDetail: services.fetchSeerrMediaDetail,
}));

import { issueTargetSearchers, providerIdFor } from '../views/issues/targetSearch';

const CAPS = { create: true, threads: false, comment: false, setStatus: true, unread: false };
const provider = (id: string): IssueProviderInfo => ({
  id, label: 'Movies & TV', domain: 'media', capabilities: CAPS, issueTypes: [], detailFields: [], maxMessageLength: 500,
});

const item = (id: number, status: 'available' | 'unknown') => ({
  id, mediaType: 'movie' as const, title: `Title ${id}`, overview: '', releaseDate: '2001-01-01',
  posterUrl: null, voteAverage: null, status,
});

function detail(mediaDbId: number | null): SeerrMediaDetail {
  return {
    id: 1, mediaType: 'movie', mediaDbId, title: 'Title 1', tagline: null, overview: '', posterUrl: null,
    backdropUrl: null, releaseDate: null, runtime: null, voteAverage: null, genres: [], status: 'available',
    status4k: 'unknown', releaseStatus: null, seasons: [], trailerUrl: null,
  };
}

describe('media issue target searcher', () => {
  const media = issueTargetSearchers.list().find((s) => s.id === 'media');
  const ctx = (providers: readonly IssueProviderInfo[]) => ({ providers, signal: new AbortController().signal });

  beforeEach(() => {
    services.fetchMediaDiscover.mockReset();
    services.fetchSeerrMediaDetail.mockReset();
  });

  it('only lets titles in the library be picked and explains the rest', async () => {
    services.fetchMediaDiscover.mockResolvedValue({ configured: true, results: [item(1, 'available'), item(2, 'unknown')] });
    const hits = (await media?.search('title', ctx([provider('seerr')]))) ?? [];
    expect(hits.map((h) => [h.key, h.selectable, h.unavailableReason])).toEqual([
      ['movie:1', true, undefined],
      ['movie:2', false, 'Not in the library yet'],
    ]);
  });

  it('builds the descriptor for whichever media provider is active (Seerr media id, Ombi TMDB id)', async () => {
    services.fetchMediaDiscover.mockResolvedValue({ configured: true, results: [item(1, 'available')] });
    services.fetchSeerrMediaDetail.mockResolvedValue(detail(77));
    const [seerrHit] = (await media?.search('t', ctx([provider('seerr')]))) ?? [];
    expect((await seerrHit?.toDescriptor())?.provider).toBe('seerr');
    expect((await seerrHit?.toDescriptor())?.target.id).toBe('77');

    services.fetchSeerrMediaDetail.mockResolvedValue(detail(null));
    const [ombiHit] = (await media?.search('t', ctx([provider('ombi')]))) ?? [];
    const ombi = await ombiHit?.toDescriptor();
    expect(ombi?.provider).toBe('ombi');
    expect(ombi?.target.id).toBe('1');

    const [unlinked] = (await media?.search('t', ctx([provider('seerr')]))) ?? [];
    expect(await unlinked?.toDescriptor()).toBeNull();
  });

  it('returns nothing when the media service is not configured', async () => {
    services.fetchMediaDiscover.mockResolvedValue({ configured: false, results: [item(1, 'available')] });
    expect(await media?.search('t', ctx([provider('seerr')]))).toEqual([]);
    expect(providerIdFor([], { providerDomain: 'media' }, 'seerr')).toBe('seerr');
  });

  it('skips read-only providers in favour of create-capable ones for the same domain', async () => {
    const plexReadOnly: IssueProviderInfo = {
      id: 'plex',
      label: 'Plex',
      domain: 'media',
      capabilities: { ...CAPS, create: false },
      issueTypes: [],
      detailFields: [],
      maxMessageLength: 500,
    };
    const seerrWithFields: IssueProviderInfo = {
      ...provider('seerr'),
      detailFields: [
        { key: 'problemSeason', label: 'Season', type: 'number', appliesTo: ['tv'], min: 0 },
        { key: 'problemEpisode', label: 'Episode', type: 'number', appliesTo: ['tv'], min: 0 },
      ],
    };

    expect(providerIdFor([plexReadOnly, seerrWithFields], { providerDomain: 'media' }, 'seerr')).toBe('seerr');

    services.fetchMediaDiscover.mockResolvedValue({
      configured: true,
      results: [{ ...item(10, 'available'), mediaType: 'tv' as const }],
    });
    services.fetchSeerrMediaDetail.mockResolvedValue({ ...detail(88), mediaType: 'tv' });
    const [tvHit] = (await media?.search('show', ctx([plexReadOnly, seerrWithFields]))) ?? [];
    const desc = await tvHit?.toDescriptor();
    expect(desc?.provider).toBe('seerr');
    expect(desc?.target.kind).toBe('tv');
    expect(desc?.target.id).toBe('88');

    // Integration-agnostic: any non-creating provider listed first is skipped for a creating one.
    const fakeReadOnly: IssueProviderInfo = {
      id: 'fake-ro',
      label: 'Fake RO',
      domain: 'custom',
      capabilities: { ...CAPS, create: false },
      issueTypes: [],
      detailFields: [],
      maxMessageLength: 500,
    };
    const fakeWriter: IssueProviderInfo = {
      id: 'fake-rw',
      label: 'Fake RW',
      domain: 'custom',
      capabilities: { ...CAPS, create: true },
      issueTypes: [],
      detailFields: [],
      maxMessageLength: 500,
    };
    expect(providerIdFor([fakeReadOnly, fakeWriter], { providerDomain: 'custom' }, 'fallback')).toBe('fake-rw');
    expect(providerIdFor([fakeReadOnly], { providerDomain: 'custom' }, 'fallback')).toBe('fallback');
  });
});
