import { describe, expect, it } from 'vitest';
import type { IssueProviderInfo, IssueSummary, RecentRequestItem } from '@homelobby/shared';
import {
  ALL_DOMAINS,
  buildArtistReport,
  buildBookReport,
  buildDetails,
  buildFilterChips,
  buildMusicReport,
  buildRequestIssueReport,
  buildSeerrReport,
  buildMusicDetailReport,
  descriptor,
  canOpenThread,
  detailFieldsFor,
  messageLimitFor,
  DEFAULT_MESSAGE_LIMIT,
  SEERR_ISSUE_UNAVAILABLE_REASON,
  canToggleStatusInList,
  capabilitiesFor,
  filterIssues,
  issueKey,
  toCreateRequest,
} from '../views/issues/issuesRegistry';

function provider(id: string, domain: string, label: string, over: Partial<IssueProviderInfo['capabilities']> = {}): IssueProviderInfo {
  return {
    id,
    label,
    domain,
    capabilities: { create: true, threads: false, comment: false, setStatus: false, unread: false, ...over },
    issueTypes: [{ id: 'other', label: 'Other' }],
    detailFields: [],
    maxMessageLength: 2000,
  };
}

function issue(over: Partial<IssueSummary>): IssueSummary {
  return {
    provider: 'seerr',
    id: '1',
    title: 'T',
    issueType: 'video',
    status: 'open',
    message: 'm',
    reportedBy: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: null,
    commentCount: null,
    unread: null,
    target: null,
    ...over,
  };
}

const providers: readonly IssueProviderInfo[] = [
  provider('seerr', 'media', 'Movies & TV', { threads: true, comment: true, setStatus: true }),
  provider('trackseerr', 'music', 'Music', { threads: true, comment: true, setStatus: true, unread: true }),
  provider('books', 'books', 'Books & Audio', { setStatus: true }),
];

describe('buildFilterChips', () => {
  it('generates All plus one chip per domain', () => {
    expect(buildFilterChips(providers).map((c) => c.id)).toEqual([ALL_DOMAINS, 'media', 'music', 'books']);
  });

  it('shows a new fakeflix provider with no code change, and dedupes shared domains', () => {
    const withFake = [
      ...providers,
      provider('fakeflix', 'streaming', 'Fakeflix'),
      provider('fakeflix2', 'streaming', 'Fakeflix Two'),
    ];
    const chips = buildFilterChips(withFake);
    expect(chips.filter((c) => c.id === 'streaming')).toEqual([{ id: 'streaming', label: 'Fakeflix' }]);
  });
});

describe('filterIssues', () => {
  const withFake = [...providers, provider('fakeflix', 'streaming', 'Fakeflix')];
  const items = [issue({ provider: 'seerr' }), issue({ provider: 'fakeflix', id: 'f1' }), issue({ provider: 'gone', id: 'x' })];

  it('filters by provider domain', () => {
    expect(filterIssues(items, withFake, 'streaming').map((i) => i.provider)).toEqual(['fakeflix']);
    expect(filterIssues(items, withFake, ALL_DOMAINS)).toHaveLength(3);
  });
});

describe('capability gating', () => {
  const seerr = capabilitiesFor(providers, 'seerr');
  const books = capabilitiesFor(providers, 'books');

  it('opens threads only for thread-capable providers with an id', () => {
    expect(canOpenThread(issue({ id: '5' }), seerr)).toBe(true);
    expect(canOpenThread(issue({ id: '' }), seerr)).toBe(false);
    expect(canOpenThread(issue({ id: '5' }), books)).toBe(false);
  });

  it('offers list status toggle only to admins on status-only providers', () => {
    expect(canToggleStatusInList(issue({ id: '2' }), books, true)).toBe(true);
    expect(canToggleStatusInList(issue({ id: '2' }), books, false)).toBe(false);
    expect(canToggleStatusInList(issue({ id: '2' }), seerr, true)).toBe(false);
    expect(canToggleStatusInList(issue({ id: '' }), books, true)).toBe(false);
  });

  it('treats unknown providers as capability-less', () => {
    expect(capabilitiesFor(providers, 'nope').threads).toBe(false);
  });
});

describe('issueKey', () => {
  it('keys empty-id issues by provider and createdAt', () => {
    const a = issue({ id: '', createdAt: '2026-01-01T00:00:00Z' });
    const b = issue({ id: '', createdAt: '2026-01-02T00:00:00Z' });
    expect(issueKey(a)).not.toBe(issueKey(b));
    expect(issueKey(a)).toContain('seerr');
    expect(issueKey(issue({ id: '9' }))).toBe('seerr:9');
  });
});

describe('report descriptors', () => {
  it('builds book and audiobook targets with the author as subtitle', () => {
    expect(buildBookReport('audiobook', 'ab-1', 'Dune', 'Herbert')).toEqual({
      provider: 'books',
      target: { kind: 'audiobook', id: 'ab-1', title: 'Dune', subtitle: 'Herbert' },
    });
    expect(buildBookReport('book', '2', 'Dune', null).target).not.toHaveProperty('subtitle');
  });

  it('builds music targets and falls back to the title when the artist is missing', () => {
    expect(buildMusicReport('request', 'r1', 'Discovery', 'Daft Punk')).toEqual({
      provider: 'trackseerr',
      target: { kind: 'request', id: 'r1', title: 'Discovery', subtitle: 'Daft Punk' },
    });
    expect(buildMusicReport('album', 'a1', 'Solo', '  ').target.subtitle).toBe('Solo');
  });

  it('builds a Seerr target keyed by media type and a create request', () => {
    const d = buildSeerrReport(42, 'Movie');
    expect(d).toEqual({ provider: 'seerr', target: { kind: 'movie', id: '42', title: 'Movie' } });
    expect(buildSeerrReport(42, 'Movie', 'movie', [{ seasonNumber: 1, episodeCount: 8 }]).structure).toBeUndefined();
    const tv = buildSeerrReport(7, 'Show', 'tv', [{ seasonNumber: 1, episodeCount: 9 }]);
    expect(tv.target.kind).toBe('tv');
    expect(tv.structure).toEqual({ seasons: [{ number: 1, episodeCount: 9 }] });
    expect(toCreateRequest(d, 'video', 'broken')).toEqual({
      target: d.target,
      issueType: 'video',
      message: 'broken',
    });
    expect(toCreateRequest(d, 'video', 'broken', { problemSeason: 1 }).details).toEqual({ problemSeason: 1 });
  });

  it('builds an unlinked artist target and picks the right descriptor for a music detail', () => {
    expect(buildArtistReport('art-1', 'Radiohead')).toEqual({
      provider: 'trackseerr',
      target: { kind: 'artist', id: 'art-1', title: 'Radiohead', subtitle: 'Radiohead' },
    });
    expect(buildMusicDetailReport({ kind: 'artist', id: 'art-1', title: 'Radiohead' })?.target.kind).toBe('artist');
    expect(buildMusicDetailReport({ kind: 'album', id: 'a1', title: 'OK', artist: 'Radiohead' })?.target.kind).toBe(
      'album',
    );
    expect(buildMusicDetailReport({ kind: 'track', id: 't1', title: 'Creep', artist: 'Radiohead' })).toEqual({
      provider: 'trackseerr',
      target: { kind: 'track', id: 't1', title: 'Creep', subtitle: 'Radiohead' },
    });
    expect(buildMusicDetailReport({ kind: 'track', id: '  ', title: 'Creep' })).toBeNull();
    expect(buildMusicDetailReport({ kind: 'playlist', id: 'p', title: 'x' })).toBeNull();
  });

  it('builds request issue targets by domain and disables Seerr when media is not in Seerr', () => {
    const baseReq: RecentRequestItem = {
      id: 'book:1',
      sourceId: 'books',
      domain: 'books',
      mediaType: 'book',
      externalId: 'ol-1',
      title: 'Dune',
      subtitle: 'Frank Herbert',
      imageUrl: null,
      status: 'pending',
      requestedBy: 'alice',
      canCancel: false,
      cancelRemovesRecordOnly: false,
      createdAt: '2026-01-01T00:00:00Z',
      group: null,
      book: { requestId: 1, kind: 'ebook', authors: ['Frank Herbert'], publishYear: 1965, isbn: null },
    };
    expect(buildRequestIssueReport(baseReq)).toEqual({
      descriptor: {
        provider: 'books',
        target: { kind: 'book', id: 'request:ol-1', title: 'Dune', subtitle: 'Frank Herbert' },
      },
    });
    expect(
      buildRequestIssueReport({
        ...baseReq,
        mediaType: 'audiobook',
        externalId: null,
        book: { requestId: 9, kind: 'audiobook', authors: [], publishYear: null, isbn: null },
      }),
    ).toEqual({
      descriptor: {
        provider: 'books',
        target: { kind: 'audiobook', id: 'request:9', title: 'Dune', subtitle: 'Frank Herbert' },
      },
    });
    expect(
      buildRequestIssueReport({
        ...baseReq,
        id: 'music:req-5',
        sourceId: 'trackseerr',
        domain: 'music',
        mediaType: 'album',
        externalId: 'mbid-discovery',
        title: 'Discovery',
        subtitle: 'Daft Punk',
        book: null,
      }),
    ).toEqual({
      descriptor: {
        provider: 'trackseerr',
        target: { kind: 'request', id: 'req-5', title: 'Discovery', subtitle: 'Daft Punk' },
      },
    });
    expect(
      buildRequestIssueReport({
        ...baseReq,
        id: 'seerr:12',
        sourceId: 'seerr',
        domain: 'media',
        mediaType: 'tv',
        externalId: '603',
        title: 'Dark',
        subtitle: '2017',
        book: null,
      }),
    ).toEqual({
      descriptor: {
        provider: 'seerr',
        target: { kind: 'tv', id: '603', title: 'Dark' },
      },
    });
    expect(
      buildRequestIssueReport({
        ...baseReq,
        id: 'seerr:13',
        sourceId: 'seerr',
        domain: 'media',
        mediaType: 'movie',
        externalId: null,
        title: 'Unknown Movie',
        subtitle: null,
        book: null,
      }),
    ).toEqual({
      descriptor: null,
      unavailableReason: SEERR_ISSUE_UNAVAILABLE_REASON,
    });
    expect(
      buildRequestIssueReport({
        ...baseReq,
        id: 'fake:1',
        sourceId: 'fakeflix',
        domain: 'fakeflix',
        mediaType: 'movie',
        externalId: '1',
        book: null,
      }),
    ).toEqual({ descriptor: null });
  });
});

describe('provider detail fields', () => {
  const seerr: IssueProviderInfo = {
    ...provider('seerr', 'media', 'Movies & TV'),
    detailFields: [
      { key: 'problemSeason', label: 'Season', type: 'number', appliesTo: ['tv'], min: 0 },
      { key: 'problemEpisode', label: 'Episode', type: 'number', appliesTo: ['tv'], min: 0 },
    ],
  };
  const fakeflix: IssueProviderInfo = {
    ...provider('fakeflix', 'streaming', 'Fakeflix'),
    detailFields: [{ key: 'device', label: 'Device', type: 'text' }],
  };

  it('returns fields only for matching target kinds; no appliesTo means every kind', () => {
    expect(detailFieldsFor(seerr, 'tv').map((f) => f.key)).toEqual(['problemSeason', 'problemEpisode']);
    expect(detailFieldsFor(seerr, 'movie')).toEqual([]);
    expect(detailFieldsFor(fakeflix, 'anything').map((f) => f.key)).toEqual(['device']);
    expect(detailFieldsFor(undefined, 'tv')).toEqual([]);
  });

  it('builds details from form values, dropping blanks and invalid numbers', () => {
    const fields = detailFieldsFor(seerr, 'tv');
    expect(buildDetails(fields, { problemSeason: '2', problemEpisode: '' })).toEqual({ problemSeason: 2 });
    expect(buildDetails(fields, { problemSeason: '-1', problemEpisode: '1.5' })).toBeUndefined();
    expect(buildDetails(detailFieldsFor(fakeflix, 'x'), { device: '  Roku ' })).toEqual({ device: 'Roku' });
    const pickerFields: IssueProviderInfo = {
      ...provider('seerr', 'media', 'Movies & TV'),
      detailFields: [
        { key: 'problemSeason', label: 'Season', type: 'season', appliesTo: ['tv'], min: 0 },
        { key: 'problemEpisode', label: 'Episode', type: 'episode', appliesTo: ['tv'], dependsOn: 'problemSeason', min: 0 },
      ],
    };
    expect(buildDetails(detailFieldsFor(pickerFields, 'tv'), { problemSeason: '2', problemEpisode: '4' })).toEqual({
      problemSeason: 2,
      problemEpisode: 4,
    });
  });
});

describe('messageLimitFor', () => {
  it("uses the provider's limit, including a custom fakeflix one, and a default before load", () => {
    const seerr: IssueProviderInfo = { ...provider('seerr', 'media', 'Movies & TV'), maxMessageLength: 500 };
    const fakeflix: IssueProviderInfo = { ...provider('fakeflix', 'streaming', 'Fakeflix'), maxMessageLength: 120 };
    expect(messageLimitFor(seerr)).toBe(500);
    expect(messageLimitFor(fakeflix)).toBe(120);
    expect(messageLimitFor(undefined)).toBe(DEFAULT_MESSAGE_LIMIT);
  });
});

describe('descriptor length clamps', () => {
  it('trims then clamps title to 300 and subtitle to 200 characters', () => {
    const { target } = descriptor('books', 'music_library_item', 'x', `  ${'t'.repeat(400)}`, 's'.repeat(400));
    expect(target.title).toBe('t'.repeat(300));
    expect(target.subtitle).toBe('s'.repeat(200));
  });
});
