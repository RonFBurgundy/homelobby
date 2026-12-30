import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  IssueSummary,
  IssueThreadResponse,
  MusicMix,
  RecentRequestItem,
  SeerrSeasonInfo,
  TrackseerrConcertShow,
} from '@homelobby/shared';
import { applyRefresh, type SourceState } from '../../requests/usePagedSource';
import { createRequestUiRegistry, type RequestUiAdapter } from '../../requests';
import { MyRequestsView } from '../views/MyRequestsView';
import { IssuesView, applyIssueStatusUpdate } from '../views/IssuesView';
import { IssueThreadBody, IssueThreadPanel } from '../views/issues/IssueThreadPanel';
import { RequestDetailModal, RequestDetailView } from '../views/requests/RequestDetailModal';
import { SeerrSeasonEditor, SeerrSeasonEditorView } from '../views/requests/SeerrSeasonEditor';
import { TrackseerrRequestsPanel } from '../views/requests/TrackseerrRequestsPanel';
import { TrackseerrMixesTab, removeMix, upsertMix } from '../views/requests/TrackseerrMixesTab';
import { TrackseerrConcertsTab, toggleConcertSaved } from '../views/requests/TrackseerrConcertsTab';
import { Clapperboard } from 'lucide-react';

describe('usePagedSource applyRefresh', () => {
  it('preserves loaded depth on silent refresh and updates rows over page 2+', () => {
    const prev: SourceState<{ id: number; label: string }> = {
      items: [
        { id: 1, label: 'a' },
        { id: 2, label: 'b' },
        { id: 3, label: 'c' },
      ],
      hasMore: true,
      pages: 2,
    };
    const next = applyRefresh(
      prev,
      { requests: [{ id: 1, label: 'a' }, { id: 3, label: 'c-updated' }], hasMore: false },
      true,
      2,
    );
    expect(next.pages).toBe(2);
    expect(next.hasMore).toBe(false);
    expect(next.items).toEqual([
      { id: 1, label: 'a' },
      { id: 3, label: 'c-updated' },
    ]);
  });

  it('merges without shrinking when silent refresh covers fewer pages than loaded', () => {
    const prev: SourceState<{ id: number }> = {
      items: [{ id: 1 }, { id: 2 }, { id: 3 }],
      hasMore: true,
      pages: 6,
    };
    const next = applyRefresh(prev, { requests: [{ id: 4 }, { id: 1 }], hasMore: false }, true, 5);
    expect(next.pages).toBe(6);
    expect(next.hasMore).toBe(true);
    expect(next.items.map((x) => x.id)).toEqual([4, 1, 2, 3]);
  });

  it('preserves existing items when refresh fails instead of wiping the list', () => {
    const prev: SourceState<{ id: number }> = {
      items: [{ id: 1 }, { id: 2 }],
      hasMore: true,
      pages: 2,
    };
    expect(applyRefresh(prev, null, true, 2)).toBe(prev);
    expect(applyRefresh(prev, null, false, 1)).toBe(prev);

    const empty: SourceState<{ id: number }> = { items: [], hasMore: false, pages: 1 };
    expect(applyRefresh(empty, null, false, 1)).toEqual({ items: [], hasMore: false, pages: 1 });
  });
});

describe('MyRequestsView and SeerrSeasonEditor calm UI', () => {
  it('uses TabStrip without wrapping, renders skeleton when loading, and omits top alert banners', () => {
    const loadingAdapter: RequestUiAdapter = {
      id: 'seerr',
      domain: 'media',
      label: 'Movies & TV',
      icon: Clapperboard,
      order: 1,
      useItems: () => ({
        items: [],
        loading: true,
        loadingMore: false,
        error: null,
        loadMoreError: null,
        hasMore: false,
        configured: true,
        loadMore: async () => undefined,
        refresh: async () => undefined,
      }),
    };
    const html = renderToStaticMarkup(
      <MyRequestsView
        active={false}
        csrfToken="csrf-1"
        userId={1}
        availableFeatures={new Set(['movies_tv'])}
        registry={createRequestUiRegistry().register(loadingAdapter)}
      />,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('overflow-x-auto');
    expect(html).not.toContain('flex-wrap items-center gap-1" role="tablist"');
    expect(html).toContain('aria-label="Loading your requests"');
    expect(html).toContain('min-h-[18rem]');
    expect(html).not.toContain('role="alert"');
  });

  it('renders SeerrSeasonEditor loading skeleton and reserved error slot below buttons', () => {
    const loadingHtml = renderToStaticMarkup(
      <SeerrSeasonEditor
        requestId={1}
        mediaId={2}
        current={[1]}
        csrfToken="csrf-1"
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(loadingHtml).toContain('aria-label="Loading seasons"');
    expect(loadingHtml).toContain('min-h-[9rem]');
    expect(loadingHtml).not.toContain('Loading seasons…');

    const seasons: SeerrSeasonInfo[] = [
      { seasonNumber: 1, name: 'Season 1', episodeCount: 10, airDate: null, status: 'unknown' },
    ];
    const errorHtml = renderToStaticMarkup(
      <SeerrSeasonEditorView
        seasons={seasons}
        current={[1]}
        selected={[1]}
        saving={false}
        error="Validation problem"
        onToggle={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(errorHtml).toContain('min-h-[1.25rem]');
    expect(errorHtml.indexOf('>Save<')).toBeLessThan(errorHtml.indexOf('role="alert"'));
  });
});

describe('IssuesView and IssueThreadPanel calm UI', () => {
  it('updates issue status in place via applyIssueStatusUpdate', () => {
    const issues: IssueSummary[] = [
      {
        provider: 'trackseerr',
        id: '1',
        title: 'First',
        issueType: 'wrong_audio',
        status: 'open',
        message: 'bad',
        reportedBy: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: null,
        commentCount: 0,
        unread: false,
        target: null,
      },
      {
        provider: 'books',
        id: '2',
        title: 'Second',
        issueType: 'corrupt_file',
        status: 'open',
        message: 'broken',
        reportedBy: null,
        createdAt: '2026-01-02T00:00:00Z',
        updatedAt: null,
        commentCount: null,
        unread: null,
        target: null,
      },
    ];
    const updated = applyIssueStatusUpdate(issues, 'trackseerr:1', 'resolved');
    expect(updated.map((i) => i.status)).toEqual(['resolved', 'open']);
    expect(applyIssueStatusUpdate(updated, 'trackseerr:1', 'open')[0]?.status).toBe('open');
  });

  it('uses TabStrip without wrapping and omits top success/error banners in IssuesView', () => {
    const html = renderToStaticMarkup(
      <IssuesView active={false} csrfToken="csrf-1" userId={1} isAdmin />,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('overflow-x-auto');
    expect(html).not.toContain('flex-wrap items-center gap-1" role="tablist"');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
  });

  it('renders IssueThreadPanel skeleton while loading and places errors below Send', () => {
    const loadingHtml = renderToStaticMarkup(
      <IssueThreadPanel
        provider="trackseerr"
        capabilities={{ create: true, threads: true, comment: true, setStatus: true, unread: true }}
        issueId="1"
        csrfToken="csrf-1"
      />,
    );
    expect(loadingHtml).toContain('aria-label="Loading conversation"');
    expect(loadingHtml).toContain('min-h-[10rem]');
    expect(loadingHtml).not.toContain('Loading conversation…');

    const thread: IssueThreadResponse = {
      issueId: '1',
      status: 'open',
      canClose: true,
      canReopen: false,
      comments: [],
    };
    const bodyHtml = renderToStaticMarkup(
      <IssueThreadBody
        thread={thread}
        draft="hi"
        posting={false}
        canSend
        error="Failed"
        onDraftChange={vi.fn()}
        onSend={vi.fn()}
        onStatusToggle={vi.fn()}
      />,
    );
    expect(bodyHtml.indexOf('aria-label="Send"')).toBeLessThan(bodyHtml.indexOf('role="alert"'));
  });
});

describe('RequestDetailModal calm UI', () => {
  const item: RecentRequestItem = {
    id: 'music-group:u1|playlist:p1',
    sourceId: 'trackseerr',
    domain: 'music',
    mediaType: 'track',
    externalId: 'playlist:p1',
    title: 'Mix',
    subtitle: '2 tracks',
    imageUrl: null,
    status: 'processing',
    requestedBy: 'alice',
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-01-01T00:00:00Z',
    group: { id: 'playlist:p1', kind: 'playlist', label: 'Mix', count: 2, availableCount: 1 },
    book: null,
  };

  it('keeps member list visible while reloading and renders skeleton on initial load', () => {
    const initialLoading = renderToStaticMarkup(
      <RequestDetailView
        item={item}
        list={null}
        loading
        error={null}
        feedback={null}
        requestingKey={null}
        canRequest
        focusLabel={null}
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={null}
        onRequestMember={vi.fn()}
      />,
    );
    expect(initialLoading).toContain('aria-label="Loading items"');
    expect(initialLoading).toContain('min-h-[10rem]');

    const reloadingWithList = renderToStaticMarkup(
      <RequestDetailView
        item={item}
        list={{
          summary: '1 of 2 ready',
          members: [
            {
              key: 't1',
              title: 'Track One',
              subtitle: null,
              tone: 'success',
              label: 'Ready',
              requestable: false,
              request: null,
            },
          ],
        }}
        loading
        error={null}
        feedback={null}
        requestingKey={null}
        canRequest
        focusLabel={null}
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={null}
        onRequestMember={vi.fn()}
      />,
    );
    expect(reloadingWithList).toContain('Track One');
    expect(reloadingWithList).not.toContain('aria-label="Loading items"');

    const modalHtml = renderToStaticMarkup(
      <RequestDetailModal
        item={item}
        source={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
      />,
    );
    expect(modalHtml).not.toContain('role="status"');
  });
});

describe('Trackseerr panels calm UI and in-place state helpers', () => {
  it('TrackseerrRequestsPanel renders no top feedback or alert banner initially', () => {
    const html = renderToStaticMarkup(
      <TrackseerrRequestsPanel active={false} csrfToken="csrf-1" userId={1} onOpenAccount={vi.fn()} />,
    );
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
  });

  it('TrackseerrMixesTab helpers update mixes in place and omit top action alerts', () => {
    const mixA: MusicMix = {
      id: 'm1',
      mixType: 'discover_weekly',
      name: 'Weekly',
      seedArtist: null,
      trackCount: 25,
      discoveryRatio: 0.5,
      seedWindowDays: 14,
      excludedGenres: [],
      autoAcquireMissing: false,
      maxWeeklyAcquisitions: 5,
      enabled: true,
      lastGeneratedAt: null,
    };
    const mixB: MusicMix = { ...mixA, id: 'm2', name: 'Blend', mixType: 'daily_blend' };

    expect(upsertMix([mixA], mixB).map((m) => m.id)).toEqual(['m2', 'm1']);
    expect(upsertMix([mixA, mixB], { ...mixA, name: 'Renamed' }).map((m) => m.name)).toEqual([
      'Renamed',
      'Blend',
    ]);
    expect(removeMix([mixA, mixB], 'm1').map((m) => m.id)).toEqual(['m2']);

    const html = renderToStaticMarkup(<TrackseerrMixesTab active={false} csrfToken="csrf-1" />);
    expect(html).not.toContain('role="alert"');
  });

  it('TrackseerrConcertsTab toggles saved concerts in place and avoids top location banner on first paint', () => {
    const show: TrackseerrConcertShow = {
      id: 'c1',
      name: 'Show One',
      artistName: 'Artist',
      localDate: null,
      startsAt: null,
      venueName: 'Club',
      city: 'Austin',
      region: null,
      countryCode: 'US',
      distanceKm: 5,
      ticketUrl: null,
      imageUrl: null,
      saved: false,
    };
    const savedRes = toggleConcertSaved([show], [], show, true);
    expect(savedRes.nearMe[0]?.saved).toBe(true);
    expect(savedRes.saved).toHaveLength(1);
    expect(savedRes.saved[0]?.saved).toBe(true);

    const unsavedRes = toggleConcertSaved(savedRes.nearMe, savedRes.saved, savedRes.nearMe[0]!, false);
    expect(unsavedRes.nearMe[0]?.saved).toBe(false);
    expect(unsavedRes.saved).toHaveLength(0);

    const html = renderToStaticMarkup(
      <TrackseerrConcertsTab active={false} csrfToken="csrf-1" userId={1} onOpenAccount={vi.fn()} />,
    );
    expect(html).not.toContain('Concert location not configured');
    expect(html).not.toContain('role="alert"');
  });
});
