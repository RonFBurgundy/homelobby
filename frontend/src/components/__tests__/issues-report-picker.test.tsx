import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { IssueProviderInfo } from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { TitleActionsProvider } from '../../actions';
import { RequestListRow } from '../views/MyRequestsView';
import { IssuesView, issueTitleTarget } from '../views/IssuesView';
import { ToastProvider } from '../ui';
import { ReportTargetPicker, ReportTargetResults } from '../views/issues/ReportTargetPicker';
import { ReportIssueModal } from '../media/ReportIssueModal';
import { resolveMediaIssueProvider } from '../../actions/adapters/reportIssue.adapter';
import { issueTargetRefs } from '../views/issues/targetRefs';
import {
  availableIssueSearchers,
  createIssueTargetSearchRegistry,
  issueTargetSearchers,
  providerIdFor,
  type IssueTargetHit,
  type IssueTargetSearcher,
} from '../views/issues/targetSearch';
import {
  buildBookReport,
  buildMediaReport,
  descriptor,
  sameOriginPoster,
  toCreateRequest,
} from '../views/issues/issuesRegistry';
import { createIssue } from '../../services/issuesApi';
import type { UnifiedRequestItem } from '../../requests/types';

const CAPS = { create: true, threads: false, comment: false, setStatus: true, unread: false };

const MEDIA_PROVIDER: IssueProviderInfo = {
  id: 'ombi', label: 'Movies & TV', domain: 'media', capabilities: CAPS, issueTypes: [], detailFields: [], maxMessageLength: 500,
};
const BOOKS_PROVIDER: IssueProviderInfo = {
  id: 'books', label: 'Books', domain: 'books', capabilities: CAPS, issueTypes: [], detailFields: [], maxMessageLength: 2000,
  kindDomains: { book: 'books', audiobook: 'audiobooks', comic: 'comics' },
};

function wrap(node: JSX.Element, features: ReadonlySet<string>): string {
  return renderToStaticMarkup(
    <FeaturesProvider available={features}>
      <ToastProvider>{node}</ToastProvider>
    </FeaturesProvider>,
  );
}

describe('Issues page entry point', () => {
  it('shows Report an issue in the toolbar with the new copy', () => {
    const html = wrap(
      <IssuesView active={false} csrfToken="csrf-1" userId={1} />,
      new Set(['issues']),
    );
    expect(html).toContain('aria-label="Report an issue"');
    expect(html).toContain('Report an issue from any title&#x27;s window, from My Requests, or with Report an issue above.');
  });

  it('hides the entry point when issues are unavailable or the session has no token', () => {
    expect(wrap(<IssuesView active={false} csrfToken="csrf-1" userId={1} />, new Set())).not.toContain(
      'aria-label="Report an issue"',
    );
    expect(wrap(<IssuesView active={false} csrfToken={null} userId={1} />, new Set(['issues']))).not.toContain(
      'aria-label="Report an issue"',
    );
  });
});

describe('ReportTargetPicker', () => {
  it('has tabs only for domains whose issue providers and features are available', () => {
    const features = new Set(['movies_tv', 'books', 'comics']);
    expect(
      availableIssueSearchers(issueTargetSearchers, [MEDIA_PROVIDER, BOOKS_PROVIDER], (id) => features.has(id)).map(
        (s) => s.id,
      ),
    ).toEqual(['media', 'books', 'comics']);

    const html = wrap(
      <ReportTargetPicker open providers={[MEDIA_PROVIDER, BOOKS_PROVIDER]} onClose={vi.fn()} onPick={vi.fn()} />,
      features,
    );
    expect(html).toContain('Movies &amp; TV');
    expect(html).toContain('Books');
    expect(html).toContain('Comics');
    expect(html).not.toContain('Audiobooks');
    expect(html).not.toContain('Podcasts');
    expect(html).not.toContain('>Music<');
  });

  it('a fake extra domain registered in the registry shows up as a tab with no core edits', () => {
    const registry = createIssueTargetSearchRegistry();
    const fake: IssueTargetSearcher = {
      id: 'fakeflix',
      label: 'Fakeflix',
      providerDomain: 'fake',
      featureId: 'fakeflix',
      order: 1,
      search: async () => [],
    };
    registry.register(fake);
    const fakeProvider: IssueProviderInfo = { ...MEDIA_PROVIDER, id: 'fake-issues', domain: 'fake' };

    const withProvider = wrap(
      <ReportTargetPicker open providers={[fakeProvider]} onClose={vi.fn()} onPick={vi.fn()} registry={registry} />,
      new Set(['fakeflix']),
    );
    expect(withProvider).toContain('Fakeflix');
    const withoutProvider = wrap(
      <ReportTargetPicker open providers={[MEDIA_PROVIDER]} onClose={vi.fn()} onPick={vi.fn()} registry={registry} />,
      new Set(['fakeflix']),
    );
    expect(withoutProvider).not.toContain('Fakeflix');
    expect(withoutProvider).toContain('Nothing you have access to can take an issue report right now.');
    expect(() => registry.register(fake)).toThrow(/Duplicate/);
  });

  it('renders one row per search hit and keeps titles outside the library inert with the reason', () => {
    const hits: IssueTargetHit[] = [
      {
        key: 'a', title: 'Dune', subtitle: 'Frank Herbert', selectable: true,
        toDescriptor: async () => buildBookReport('book', '1', 'Dune', 'Frank Herbert'),
      },
      {
        key: 'b', title: 'Arrival', subtitle: 'Movie', selectable: false, unavailableReason: 'Not in the library yet',
        toDescriptor: async () => null,
      },
    ];
    const html = renderToStaticMarkup(<ReportTargetResults hits={hits} resolvingKey={null} onChoose={vi.fn()} />);
    expect(html.match(/aria-label="Report /g)).toHaveLength(2);
    expect(html).toContain('aria-label="Report Dune"');
    expect(html).toContain('Not in the library yet');
    expect(html).toMatch(/aria-label="Report Arrival"[^>]*disabled|disabled[^>]*aria-label="Report Arrival"/);
  });
});

describe('Issue target focusId', () => {
  it('carries focusId onto the ref the provider resolver returns', () => {
    expect(
      issueTargetRefs.resolve({ provider: 'trackseerr', target: { kind: 'album', id: 'a5', focusId: 't9' } }),
    ).toEqual({ provider: 'trackseerr', kind: 'album', id: 'a5', focusId: 't9' });
    expect(
      issueTargetRefs.resolve({ provider: 'trackseerr', target: { kind: 'album', id: 'a5' } }),
    ).toEqual({ provider: 'trackseerr', kind: 'album', id: 'a5' });
  });

  it('applies focusId for any registered provider, not just TrackSeerr', () => {
    const off = issueTargetRefs.register({
      providerId: 'fake-music',
      toDetailRef: (target) => ({ provider: 'fake', kind: target.kind, id: target.id }),
    });
    try {
      expect(
        issueTargetRefs.resolve({ provider: 'fake-music', target: { kind: 'disc', id: 'd1', focusId: 'x' } }),
      ).toEqual({ provider: 'fake', kind: 'disc', id: 'd1', focusId: 'x' });
    } finally {
      off();
    }
  });

  it('includes a parent in the descriptor only when both parts are set', () => {
    expect(descriptor('trackseerr', 'track', 't', 'T', null, undefined, null, { kind: 'album', id: 'a' }).target)
      .toMatchObject({ parent: { kind: 'album', id: 'a' } });
    expect(descriptor('trackseerr', 'track', 't', 'T', null, undefined, null, { kind: 'album', id: '' }).target)
      .not.toHaveProperty('parent');
    expect(descriptor('trackseerr', 'track', 't', 'T').target).not.toHaveProperty('parent');
  });
});

describe('Issue rows open their title window', () => {
  it('resolves a window per provider through the registry and leaves unknown providers unlinked', () => {
    const base = {
      id: '1', title: 'Odelay', issueType: 'other', status: 'open' as const, message: 'm', reportedBy: null,
      createdAt: '2026-01-01T00:00:00Z', updatedAt: null, commentCount: null, unread: null,
    };
    const music = { ...base, provider: 'trackseerr', target: { kind: 'album', id: 'alb-1' } };
    expect(issueTargetRefs.resolve(music)).toEqual({ provider: 'trackseerr', kind: 'album', id: 'alb-1' });
    expect(issueTitleTarget({ ...base, provider: 'trackseerr', target: { kind: 'album', id: 'alb-1' } })?.detailRef).toEqual({
      provider: 'trackseerr', kind: 'album', id: 'alb-1',
    });
    expect(issueTargetRefs.resolve({ provider: 'ombi', target: { kind: 'tv', id: '1396' } })).toEqual({
      provider: 'seerr', kind: 'tv', id: '1396',
    });
    expect(issueTargetRefs.resolve({ provider: 'seerr', target: { kind: 'tv', id: '196322' } })).toEqual({
      provider: 'seerr', kind: 'tv', id: '196322',
    });
    expect(issueTargetRefs.resolve({ provider: 'seerr', target: { kind: 'tv', id: 'abc' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'seerr', target: null })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'book', id: '3' } })).toEqual({
      provider: 'calibre-web', kind: 'book', id: '3',
    });
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'book', id: 'OL1W' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'book', id: '42' } })).not.toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'book', id: 'request:OL1W' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'audiobook', id: 'request:OL1W' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'audiobook', id: 'ab-7' } })).toEqual({
      provider: 'audiobookshelf', kind: 'audiobook', id: 'ab-7',
    });
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'comic', id: 'komga:ser-1' } })).toEqual({
      provider: 'comics', kind: 'series', id: 'komga:ser-1',
    });
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'podcast', id: 'abs:pod-9' } })).toEqual({
      provider: 'podcasts', kind: 'podcast', id: 'abs:pod-9',
    });
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'comic', id: 'malformed' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'comic', id: ':missing-source' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'comic', id: 'missing-id:' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'music_library_item', id: 'navidrome:99' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'music_library_item', id: 'album:navidrome:al1' } })).toEqual({
      provider: 'music-library', kind: 'album', id: 'navidrome:al1',
    });
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'music_library_item', id: 'artist:navidrome:ar1' } })).toEqual({
      provider: 'music-library', kind: 'artist', id: 'navidrome:ar1',
    });
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'music_library_item', id: 'track:navidrome:al1:tr1' } })).toEqual({
      provider: 'music-library', kind: 'album', id: 'navidrome:al1', focusId: 'tr1',
    });
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'music_library_item', id: 'album:navidrome' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: 'music_library_item', id: 'track:navidrome:al1' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'trackseerr', target: { kind: 'track', id: 'trk-1' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'trackseerr', target: { kind: 'request', id: 'req-1' } })).toEqual({
      provider: 'requests', kind: 'item', id: 'trackseerr:music:req-1',
    });
    expect(issueTargetRefs.resolve({ provider: 'plex', target: { kind: 'movie', id: '603' } })).toEqual({
      provider: 'seerr', kind: 'movie', id: '603',
    });
    expect(issueTargetRefs.resolve({ provider: 'plex', target: { kind: 'tv', id: '1396' } })).toEqual({
      provider: 'seerr', kind: 'tv', id: '1396',
    });
    expect(issueTargetRefs.resolve({ provider: 'plex', target: { kind: 'movie', id: 'abc' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'plex', target: { kind: 'album', id: '603' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'unknown', target: { kind: 'book', id: '3' } })).toBeNull();
    expect(issueTargetRefs.resolve({ provider: 'trackseerr', target: null })).toBeNull();
  });

  it('sameOriginPoster accepts /api/... paths and drops external or traversal URLs', () => {
    expect(sameOriginPoster('/api/music-library/navidrome/cover/x')).toBe('/api/music-library/navidrome/cover/x');
    expect(sameOriginPoster('https://example.com/cover.jpg')).toBeUndefined();
    expect(sameOriginPoster('//host/x')).toBeUndefined();
    expect(sameOriginPoster('/api/../x')).toBeUndefined();
    expect(sameOriginPoster('/api/%2e%2e/x')).toBeUndefined();
    expect(sameOriginPoster('/api/books/%2e%2e/cover')).toBeUndefined();
    expect(sameOriginPoster('/api/audiobooks/1/download')).toBeUndefined();
    expect(sameOriginPoster('/api/books/1/cover')).toBe('/api/books/1/cover');
    expect(sameOriginPoster('/api/requests/books/cover?path=covers%2Fa.jpg')).toBe(
      '/api/requests/books/cover?path=covers%2Fa.jpg',
    );
    expect(sameOriginPoster(null)).toBeUndefined();
  });

  it('carries posterUrl from a generic provider descriptor into the createIssue request body', async () => {
    const desc = descriptor('fakeprov', 'thing', 'x', 'T', null, undefined, '/api/books/1/cover');
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          provider: 'fakeprov',
          id: 'iss-1',
          title: 'T',
          issueType: 'other',
          status: 'open',
          message: 'Broken cover',
          reportedBy: 'alice',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
          commentCount: 0,
          unread: false,
          target: { kind: 'thing', id: 'x' },
        }),
        {
          status: 201,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    await createIssue(desc.provider, toCreateRequest(desc, 'other', 'Broken cover'), 'csrf-1', fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      target: {
        kind: 'thing',
        id: 'x',
        title: 'T',
        posterUrl: '/api/books/1/cover',
      },
      issueType: 'other',
      message: 'Broken cover',
    });
  });
});

describe('My Requests row through RowActions', () => {
  const item: UnifiedRequestItem = {
    key: 'music-1', adapterId: 'trackseerr', domain: 'music', domainLabel: 'Music', title: 'Odelay',
    subtitle: 'Beck', coverUrl: null, status: 'pending', createdAt: '2026-01-01T00:00:00Z', sortTime: 1,
    canCancel: true, onCancel: async () => undefined, issueTarget: buildBookReport('book', '1', 'Odelay'),
    groupId: null, groupKind: null, groupLabel: null,
    detailRef: { provider: 'trackseerr', kind: 'album', id: 'alb-1' },
  };

  it('a source without its own row target still gets View title, Report issue and Cancel from the registry', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['issues', 'music'])}>
        <ToastProvider>
          <TitleActionsProvider csrfToken="csrf-1" userId={1} isAdmin={false} navigate={vi.fn()} skipFetch>
            <RequestListRow item={item} canReport cancelling={false} csrfToken="csrf-1" />
          </TitleActionsProvider>
        </ToastProvider>
      </FeaturesProvider>,
    );
    expect(html).toContain('aria-label="View Odelay"');
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('aria-label="Cancel"');
    expect(html.indexOf('View Odelay')).toBeLessThan(html.indexOf('aria-label="Cancel"'));
    expect(html.indexOf('aria-label="Cancel"')).toBeLessThan(html.indexOf('Report issue'));
  });

  it('hides Report issue when the view says the viewer cannot report', () => {
    const html = wrap(<RequestListRow item={item} canReport={false} cancelling={false} />, new Set(['music']));
    expect(html).not.toContain('Report issue');
    expect(html).toContain('aria-label="Cancel"');
  });

  it('picks create-capable seerr over read-only plex so ReportIssueModal shows Season and Episode fields', () => {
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
      id: 'seerr',
      label: 'Movies & TV',
      domain: 'media',
      capabilities: CAPS,
      issueTypes: [{ id: 'video', label: 'Video' }],
      detailFields: [
        { key: 'problemSeason', label: 'Season', type: 'number', appliesTo: ['tv'], min: 0 },
        { key: 'problemEpisode', label: 'Episode', type: 'number', appliesTo: ['tv'], min: 0 },
      ],
      maxMessageLength: 2000,
    };
    const providers = [plexReadOnly, seerrWithFields];
    const picked = providerIdFor(providers, { providerDomain: 'media' }, 'seerr');
    expect(picked).toBe('seerr');
    expect(
      resolveMediaIssueProvider(
        { kind: 'tv', integration: 'seerr', id: '42', title: 'Severance', payload: null },
        { issueProviders: providers, mediaBackend: null },
      ),
    ).toBe('seerr');

    const tvDescriptor = buildMediaReport(picked, 42, 'Severance', 'tv');
    const html = wrap(
      <ReportIssueModal
        open
        descriptor={tvDescriptor}
        providers={providers}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
      new Set(['issues', 'movies_tv']),
    );
    expect(html).toContain('Season');
    expect(html).toContain('Episode');
  });
});
