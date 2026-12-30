import { EMPTY_TITLE_LINKS, EMPTY_WATCHLIST } from '../emptyApis';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  IssueProviderInfo,
  MediaBackendInfo,
  QuotaGroup,
  RecentRequestItem,
  SeerrMediaDetail,
  SeerrRequestRecord,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { ToastProvider } from '../../components/ui';
import { SeerrMediaDetailModal } from '../../components/views/requests/SeerrMediaDetailModal';
import { RequestDetailModal } from '../../components/views/requests/RequestDetailModal';
import { RequestListRow } from '../../components/views/MyRequestsView';
import { SEERR_ISSUE_UNAVAILABLE_REASON } from '../../components/views/issues/issuesRegistry';
import { fetchMediaBackendInfo } from '../../services/seerrApi';
import {
  RowActions,
  TitleActionsProvider,
  TitleToolRow,
  buildWindowToolRows,
  createDefaultTitleActionRegistry,
  mediaAdapter,
  mediaRequestRowActionTarget,
  requestItemActionTarget,
  resolveReportIssueTarget,
  seerrMediaActionTarget,
  type TitleActionContext,
} from '../index';

const SEERR_BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: {
    editSeasons: true,
    request4k: true,
    cancelOwn: true,
  },
  viewer: {
    request4kMovie: true,
    request4kTv: true,
  },
};

const OMBI_BACKEND: MediaBackendInfo = {
  id: 'ombi',
  label: 'Ombi',
  capabilities: {
    editSeasons: false,
    request4k: false,
    cancelOwn: true,
  },
  viewer: {
    request4kMovie: false,
    request4kTv: false,
  },
};

const OMBI_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'ombi',
  label: 'Movies & TV',
  domain: 'media',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  maxMessageLength: 500,
  detailFields: [],
  issueTypes: [
    { id: 'video', label: 'Video' },
    { id: 'audio', label: 'Audio' },
  ],
};

const SEERR_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'seerr',
  label: 'Movies & TV',
  domain: 'media',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  maxMessageLength: 500,
  detailFields: [],
  issueTypes: [
    { id: 'video', label: 'Video' },
    { id: 'audio', label: 'Audio' },
  ],
};

const MOVIE_DETAIL: SeerrMediaDetail = {
  id: 603,
  mediaType: 'movie',
  mediaDbId: 42,
  title: 'The Matrix',
  tagline: 'Welcome to the Real World',
  overview: 'A computer hacker learns about the true nature of reality.',
  posterUrl: 'https://image.tmdb.org/t/p/w342/matrix.jpg',
  backdropUrl: null,
  releaseDate: '1999-03-31',
  runtime: 136,
  voteAverage: 8.7,
  genres: ['Sci-Fi'],
  status: 'unknown',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
  trailerUrl: 'https://www.youtube.com/watch?v=vKQi3bBA1y8',
  cast: [],
  recommendations: [
    {
      id: 604,
      mediaType: 'movie',
      title: 'The Matrix Reloaded',
      overview: 'Sequel',
      posterUrl: 'https://image.tmdb.org/t/p/w342/reloaded.jpg',
      backdropUrl: null,
      releaseDate: '2003-05-15',
      voteAverage: 7.0,
      status: 'available',
    },
  ],
};

const TV_DETAIL: SeerrMediaDetail = {
  id: 95396,
  mediaType: 'tv',
  mediaDbId: 88,
  title: 'Severance',
  tagline: null,
  overview: 'Work-life balance taken literally.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '2022-02-18',
  runtime: null,
  voteAverage: 8.4,
  genres: ['Drama'],
  status: 'pending',
  status4k: 'unknown',
  releaseStatus: 'Returning Series',
  seasons: [
    { seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: '2022-02-18', status: 'pending' },
    { seasonNumber: 2, name: 'Season 2', episodeCount: 10, airDate: '2025-01-17', status: 'unknown' },
  ],
};

/** Every season already requested, so nothing is left to "Request…". */
const ALL_PENDING_TV_DETAIL: SeerrMediaDetail = {
  ...TV_DETAIL,
  seasons: TV_DETAIL.seasons.map((s) => ({ ...s, status: 'pending' })),
};

const PENDING_TV_REQUEST_ITEM: RecentRequestItem = {
  id: 'seerr:77',
  sourceId: 'seerr',
  domain: 'media',
  mediaType: 'tv',
  externalId: '95396',
  title: 'Severance',
  subtitle: '2022',
  imageUrl: null,
  status: 'pending',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  group: null,
  book: null,
};

const PENDING_TV_RECORD: SeerrRequestRecord = {
  id: 77,
  mediaType: 'tv',
  mediaId: 95396,
  title: 'Severance',
  posterUrl: null,
  releaseDate: '2022-02-18',
  status: 'pending',
  mediaStatus: 'pending',
  is4k: false,
  seasons: [1],
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const SAMPLE_QUOTAS: readonly QuotaGroup[] = [
  {
    integration: 'seerr',
    label: 'Movies & TV',
    source: 'native',
    icon: 'film',
    buckets: [
      {
        kind: 'movie',
        label: 'Movies Quota',
        bucket: { limit: 5, days: 7, used: 2, remaining: 3, restricted: false },
      },
    ],
  },
  {
    integration: 'ombi',
    label: 'Movies & TV (Ombi)',
    source: 'native',
    icon: 'film',
    buckets: [
      {
        kind: 'movie',
        label: 'Movies Quota',
        bucket: { limit: 10, days: null, used: 4, remaining: 6, restricted: false },
      },
    ],
  },
];

function makeContext(overrides: Partial<TitleActionContext> = {}): TitleActionContext {
  return {
    csrfToken: 'csrf-token',
    userId: 1,
    isAdmin: false,
    featureAvailable: () => true,
    saved: {
      items: [],
      isSaved: () => false,
      isBusy: () => false,
      toggle: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
    },
    ereaders: {
      smtpConfigured: false,
      devices: [],
      send: vi.fn(async () => {
        throw new Error('unused');
      }),
    },
    quotas: {
      groups: [],
      get: () => null,
      refresh: vi.fn(async () => undefined),
    },
    issueProviders: [],
    titleLinks: EMPTY_TITLE_LINKS,
    watchlist: EMPTY_WATCHLIST,
    mediaBackend: SEERR_BACKEND,
    openDetail: vi.fn(),
    navigate: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    openReportIssue: vi.fn(),
    ...overrides,
  };
}

function renderWithActions(
  node: JSX.Element,
  options: {
    readonly mediaBackend?: MediaBackendInfo | null;
    readonly issueProviders?: readonly IssueProviderInfo[];
    readonly quotas?: readonly QuotaGroup[];
    readonly features?: ReadonlySet<string>;
    readonly csrfToken?: string | null;
    readonly username?: string | null;
  } = {},
): string {
  const features = options.features ?? new Set(['movies_tv', 'issues']);
  return renderToStaticMarkup(
    <FeaturesProvider available={features}>
      <ToastProvider>
        <TitleActionsProvider
          csrfToken={options.csrfToken === undefined ? 'csrf-1' : options.csrfToken}
          userId={1}
          {...(options.username !== undefined ? { username: options.username } : {})}
          isAdmin={false}
          navigate={vi.fn()}
          mediaBackend={options.mediaBackend === undefined ? SEERR_BACKEND : options.mediaBackend}
          initialIssueProviders={options.issueProviders ?? [SEERR_ISSUE_PROVIDER]}
          initialQuotas={options.quotas ?? SAMPLE_QUOTAS}
          skipFetch
        >
          {node}
        </TitleActionsProvider>
      </ToastProvider>
    </FeaturesProvider>,
  );
}

describe('mediaAdapter capabilities (Seerr vs Ombi)', () => {
  it('collapses pending own TV request into Requested split button with View request, Edit seasons, Request in 4K, Cancel request on Seerr', () => {
    const ctx = makeContext({ mediaBackend: SEERR_BACKEND, username: 'alice' });
    const target = seerrMediaActionTarget(
      { ...ALL_PENDING_TV_DETAIL, trailerUrl: 'https://www.youtube.com/watch?v=abc' },
      {
        existingRequest: { ...PENDING_TV_REQUEST_ITEM, canCancel: true, requestedByViewer: true },
        onViewRequest: vi.fn(),
        onCancelRequest: vi.fn(),
        onEditSeasons: vi.fn(),
        onSubmitRequest: vi.fn(async () => ({ ok: true as const, requestId: 1, status: 'pending' as const, canCancel: true, cancelRemovesRecordOnly: false })),
      },
    );

    const items = mediaAdapter.resolve(target, ctx);
    expect(items.map((i) => i.id)).toEqual([
      'trailer',
      'request',
      'view-request',
      'edit-seasons',
      'request-4k',
      'cancel-request',
      'save',
    ]);
    const model = buildWindowToolRows(items, ctx);
    expect(model.request?.primary.label).toBe('Requested');
    expect(model.request?.primary.active).toBe(true);
    expect(model.request?.menuItems.map((m) => m.label)).toEqual([
      'View request',
      'Edit seasons',
      'Request in 4K',
      'Cancel request',
    ]);
    expect(model.tools.map((t) => t.id)).toEqual(['save', 'trailer']);
  });

  it('omits request-4k and edit-seasons on Ombi while keeping Requested split menu (View request, Cancel request) and watchlist', () => {
    const ctx = makeContext({ mediaBackend: OMBI_BACKEND, username: 'alice' });
    const target = seerrMediaActionTarget(
      { ...ALL_PENDING_TV_DETAIL, mediaDbId: undefined },
      {
        existingRequest: { ...PENDING_TV_REQUEST_ITEM, id: 'ombi:15', sourceId: 'ombi', canCancel: true, requestedByViewer: true },
        onViewRequest: vi.fn(),
        onCancelRequest: vi.fn(),
        onEditSeasons: vi.fn(),
        onSubmitRequest: vi.fn(async () => ({ ok: true as const, requestId: 15, status: 'pending' as const, canCancel: true, cancelRemovesRecordOnly: false })),
      },
    );

    const items = mediaAdapter.resolve(target, ctx);
    expect(items.map((i) => i.id)).toEqual(['request', 'view-request', 'cancel-request', 'save']);
    const model = buildWindowToolRows(items, ctx);
    expect(model.request?.primary.label).toBe('Requested');
    expect(model.request?.menuItems.map((m) => m.label)).toEqual([
      'View request',
      'Cancel request',
    ]);
    expect(items.find((i) => i.id === 'request-4k')).toBeUndefined();
    expect(items.find((i) => i.id === 'edit-seasons')).toBeUndefined();
    expect(items.find((i) => i.id === 'save')).toBeDefined();

    // Non-pending Ombi request carries ombi quota
    const freshTarget = seerrMediaActionTarget({ ...MOVIE_DETAIL, mediaDbId: undefined });
    expect(mediaAdapter.resolve(freshTarget, ctx).find((i) => i.id === 'request')?.quota).toEqual({
      integration: 'ombi',
      kind: 'movie',
    });
  });

  it('keeps Request… for unrequested seasons alongside edit and cancel on an own pending request', () => {
    const ctx = makeContext({ mediaBackend: SEERR_BACKEND, username: 'alice' });
    const target = seerrMediaActionTarget(TV_DETAIL, {
      existingRequest: { ...PENDING_TV_REQUEST_ITEM, canCancel: true, requestedByViewer: true },
      onChooseSeasons: vi.fn(),
      onCancelRequest: vi.fn(),
      onEditSeasons: vi.fn(),
    });
    const model = buildWindowToolRows(mediaAdapter.resolve(target, ctx), ctx);
    expect(model.request?.primary.label).toBe('Request\u2026');
    expect(model.request?.menuItems.map((m) => m.label)).toEqual(['Edit seasons', 'Cancel request']);
  });

  it('renders TV request as a single Request… button with no split menu or Request all seasons', () => {
    const ctx = makeContext({ mediaBackend: SEERR_BACKEND });
    const onChooseSeasons = vi.fn();
    const target = seerrMediaActionTarget(
      { ...TV_DETAIL, status: 'unknown' },
      { onChooseSeasons },
    );
    const items = mediaAdapter.resolve(target, ctx);
    const model = buildWindowToolRows(items, ctx);
    expect(model.request?.primary.label).toBe('Request\u2026');
    expect(model.request?.menuItems).toHaveLength(0);
    expect(items.some((i) => i.label.includes('Request all seasons'))).toBe(false);
    expect(items.find((i) => i.id === 'request-4k')).toBeUndefined();
    model.request?.primary.onRun?.();
    expect(onChooseSeasons).toHaveBeenCalledTimes(1);

    // Fully available TV with 4K possible still opens picker via Request… (no split menu)
    const tv4kTarget = seerrMediaActionTarget(
      {
        ...TV_DETAIL,
        status: 'available',
        status4k: 'unknown',
        seasons: TV_DETAIL.seasons.map((s) => ({ ...s, status: 'available' })),
      },
      { onChooseSeasons },
    );
    const tv4kModel = buildWindowToolRows(mediaAdapter.resolve(tv4kTarget, ctx), ctx);
    expect(tv4kModel.request?.primary.label).toBe('Request\u2026');
    expect(tv4kModel.request?.menuItems).toHaveLength(0);

    // Fully available TV without 4K has no request button
    const tvFullTarget = seerrMediaActionTarget({
      ...TV_DETAIL,
      status: 'available',
      status4k: 'available',
      seasons: TV_DETAIL.seasons.map((s) => ({ ...s, status: 'available' })),
    });
    expect(buildWindowToolRows(mediaAdapter.resolve(tvFullTarget, ctx), ctx).request).toBeNull();
  });

  it('renders Request in 4K as default when available + 4K possible, and NO request button when fully available without 4K', () => {
    const seerrCtx = makeContext({ mediaBackend: SEERR_BACKEND });
    const availableWith4k = seerrMediaActionTarget({
      ...MOVIE_DETAIL,
      status: 'available',
      status4k: 'unknown',
    });
    const model4k = buildWindowToolRows(mediaAdapter.resolve(availableWith4k, seerrCtx), seerrCtx);
    expect(model4k.request?.primary.label).toBe('Request in 4K');
    expect(model4k.request?.menuItems).toHaveLength(0);

    const fullyAvailableSeerr = seerrMediaActionTarget({
      ...MOVIE_DETAIL,
      status: 'available',
      status4k: 'available',
    });
    expect(buildWindowToolRows(mediaAdapter.resolve(fullyAvailableSeerr, seerrCtx), seerrCtx).request).toBeNull();

    const ombiCtx = makeContext({ mediaBackend: OMBI_BACKEND });
    const availableOmbi = seerrMediaActionTarget({
      ...MOVIE_DETAIL,
      status: 'available',
      status4k: 'unknown',
    });
    expect(buildWindowToolRows(mediaAdapter.resolve(availableOmbi, ombiCtx), ombiCtx).request).toBeNull();

    const availableHtml = renderWithActions(
      <TitleToolRow target={availableOmbi} />,
      { mediaBackend: OMBI_BACKEND, issueProviders: [OMBI_ISSUE_PROVIDER] },
    );
    expect(availableHtml).not.toContain('data-tool-row="primary"');
    expect(availableHtml).not.toContain('data-split-button="request"');
  });

  it('hides View request, Edit seasons, and Cancel request when existingRequest belongs to another user', () => {
    const otherUsersRequest: RecentRequestItem = {
      ...PENDING_TV_REQUEST_ITEM,
      requestedBy: 'bob',
    };
    const aliceCtx = makeContext({ mediaBackend: SEERR_BACKEND, username: 'alice' });
    const target = seerrMediaActionTarget(TV_DETAIL, {
      existingRequest: otherUsersRequest,
      onViewRequest: vi.fn(),
      onCancelRequest: vi.fn(),
      onEditSeasons: vi.fn(),
    });
    const items = mediaAdapter.resolve(target, aliceCtx);
    expect(items.find((i) => i.id === 'view-request')).toBeUndefined();
    expect(items.find((i) => i.id === 'cancel-request')).toBeUndefined();
    expect(items.find((i) => i.id === 'edit-seasons')).toBeUndefined();

    // Same for RequestDetailModal target
    const reqItems = mediaAdapter.resolve(
      requestItemActionTarget(otherUsersRequest, { onViewRequest: vi.fn() }),
      aliceCtx,
    );
    expect(reqItems).toEqual([]);

    // Present for viewer's own request (case-insensitive)
    const ownItems = mediaAdapter.resolve(
      requestItemActionTarget({ ...PENDING_TV_REQUEST_ITEM, requestedBy: 'Alice' }, { onViewRequest: vi.fn() }),
      aliceCtx,
    );
    expect(ownItems.map((i) => i.id)).toContain('view-request');
  });

  it('offers cancel-request from the server canCancel alone, not from backend capabilities', () => {
    const noCancelBackend: MediaBackendInfo = {
      id: 'custom-media',
      label: 'Custom',
      capabilities: { editSeasons: false, request4k: false, cancelOwn: false },
      viewer: { request4kMovie: false, request4kTv: false },
    };
    const ctx = makeContext({ mediaBackend: noCancelBackend });
    for (const canCancel of [true, false]) {
      const target = seerrMediaActionTarget(TV_DETAIL, {
        existingRequest: { ...PENDING_TV_REQUEST_ITEM, canCancel },
        onCancelRequest: vi.fn(),
      });
      expect(mediaAdapter.resolve(target, ctx).some((i) => i.id === 'cancel-request')).toBe(canCancel);

      const rowTarget = mediaRequestRowActionTarget({
        record: { ...PENDING_TV_RECORD, canCancel },
        onCancel: vi.fn(),
      });
      expect(mediaAdapter.resolve(rowTarget, ctx).some((i) => i.id === 'cancel-request')).toBe(canCancel);
    }
  });

  it('renders quota badge alongside Request split button in TitleToolRow (caret menu only when 4K supported)', () => {
    const seerrHtml = renderWithActions(
      <TitleToolRow target={seerrMediaActionTarget(MOVIE_DETAIL)} />,
      { mediaBackend: SEERR_BACKEND },
    );
    expect(seerrHtml).toContain('3/5 left');
    expect(seerrHtml).toContain('aria-label="Request movie"');
    expect(seerrHtml).toContain('>Request<');
    expect(seerrHtml).toContain('aria-label="More request options"');
    expect(seerrHtml).toContain('aria-haspopup="menu"');

    const ombiHtml = renderWithActions(
      <TitleToolRow target={seerrMediaActionTarget({ ...MOVIE_DETAIL, mediaDbId: undefined })} />,
      { mediaBackend: OMBI_BACKEND, issueProviders: [OMBI_ISSUE_PROVIDER] },
    );
    expect(ombiHtml).toContain('6/10 left');
    expect(ombiHtml).toContain('aria-label="Request movie"');
    expect(ombiHtml).not.toContain('aria-haspopup="menu"');
  });
});

describe('reportIssueAdapter with Ombi vs Seerr active', () => {
  it('uses Ombi provider and TMDB detail.id when Ombi is active even when mediaDbId is absent', () => {
    const ombiDetail: SeerrMediaDetail = {
      ...TV_DETAIL,
      mediaDbId: undefined,
    };
    const resolved = resolveReportIssueTarget(seerrMediaActionTarget(ombiDetail), {
      issueProviders: [OMBI_ISSUE_PROVIDER],
      mediaBackend: OMBI_BACKEND,
    });
    expect(resolved.descriptor).toEqual({
      provider: 'ombi',
      target: { kind: 'tv', id: '95396', title: 'Severance' },
    });
    expect(resolved.descriptor?.structure).toBeUndefined();

    // Also works via ctx.mediaBackend fallback when issueProviders has not loaded yet
    const viaBackend = resolveReportIssueTarget(seerrMediaActionTarget(ombiDetail), {
      issueProviders: [],
      mediaBackend: OMBI_BACKEND,
    });
    expect(viaBackend.descriptor?.provider).toBe('ombi');
    expect(viaBackend.descriptor?.target.id).toBe('95396');
  });

  it('keeps Seerr disabled without mediaDbId and uses Seerr provider with seasons when mediaDbId is set', () => {
    const missingDbId = resolveReportIssueTarget(
      seerrMediaActionTarget({ ...TV_DETAIL, mediaDbId: null }),
      { issueProviders: [SEERR_ISSUE_PROVIDER], mediaBackend: SEERR_BACKEND },
    );
    expect(missingDbId).toEqual({
      descriptor: null,
      unavailableReason: SEERR_ISSUE_UNAVAILABLE_REASON,
    });

    const withDbId = resolveReportIssueTarget(seerrMediaActionTarget(TV_DETAIL), {
      issueProviders: [SEERR_ISSUE_PROVIDER],
      mediaBackend: SEERR_BACKEND,
    });
    expect(withDbId.descriptor).toEqual({
      provider: 'seerr',
      target: { kind: 'tv', id: '95396', title: 'Severance' },
      structure: {
        seasons: [
          { number: 1, episodeCount: 9 },
          { number: 2, episodeCount: 10 },
        ],
      },
    });
  });

  it('reports on pending and processing media request rows using the active issue provider', () => {
    const rowTarget = mediaRequestRowActionTarget({
      record: PENDING_TV_RECORD,
    });
    const seerrResolved = resolveReportIssueTarget(rowTarget, {
      issueProviders: [SEERR_ISSUE_PROVIDER],
      mediaBackend: SEERR_BACKEND,
    });
    expect(seerrResolved.descriptor).toEqual({
      provider: 'seerr',
      target: { kind: 'tv', id: '95396', title: 'Severance' },
      structure: { seasons: [{ number: 1 }] },
    });

    const ombiResolved = resolveReportIssueTarget(rowTarget, {
      issueProviders: [OMBI_ISSUE_PROVIDER],
      mediaBackend: OMBI_BACKEND,
    });
    expect(ombiResolved.descriptor).toEqual({
      provider: 'ombi',
      target: { kind: 'tv', id: '95396', title: 'Severance' },
    });
  });
});

describe('SeerrMediaDetailModal and RequestDetailModal shared action bars', () => {
  it('SeerrMediaDetailModal renders two-row TitleToolRow with Request split button, icon tools, and MediaPosterCard recommendations', () => {
    const html = renderWithActions(
      <SeerrMediaDetailModal
        open
        detail={MOVIE_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
        onSelectRecommendation={vi.fn()}
        onViewRequest={vi.fn()}
      />,
      { mediaBackend: SEERR_BACKEND, username: 'alice' },
    );

    expect(html).toContain('data-action-surface="window"');
    expect(html).toContain('data-tool-row="primary"');
    expect(html).toContain('data-tool-row="tools"');
    expect(html).not.toContain('name="seerr-request-4k"');
    expect(html).toContain('aria-label="Watch trailer"');
    expect(html).toContain('aria-label="Request movie"');
    expect(html).toContain('aria-label="More request options"');
    expect(html).toContain('3/5 left');
    // Recommendations rail uses MediaPosterCard (StatusChip + StatusLed for Available)
    expect(html).toContain('The Matrix Reloaded');
    expect(html).toContain('aria-label="Available"');
  });

  it('SeerrMediaDetailModal hides 4K split menu and enables Report issue on Ombi without mediaDbId', () => {
    const html = renderWithActions(
      <SeerrMediaDetailModal
        open
        detail={{ ...MOVIE_DETAIL, mediaDbId: undefined }}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      { mediaBackend: OMBI_BACKEND, issueProviders: [OMBI_ISSUE_PROVIDER] },
    );

    expect(html).toContain('data-action-surface="window"');
    expect(html).toContain('aria-label="Request movie"');
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('lucide-triangle-alert');
    expect(html).not.toContain(SEERR_ISSUE_UNAVAILABLE_REASON);
  });

  it('RequestDetailModal renders Requested split button for pending own media requests and omits it for someone else', () => {
    const ownHtml = renderWithActions(
      <RequestDetailModal
        item={PENDING_TV_REQUEST_ITEM}
        source={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
      />,
      { mediaBackend: SEERR_BACKEND, username: 'alice' },
    );
    expect(ownHtml).toContain('data-action-surface="window"');
    expect(ownHtml).toContain('aria-label="Requested"');
    expect(ownHtml).toContain('aria-label="More request options"');

    const otherHtml = renderWithActions(
      <RequestDetailModal
        item={{ ...PENDING_TV_REQUEST_ITEM, requestedBy: 'bob' }}
        source={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
      />,
      { mediaBackend: SEERR_BACKEND, username: 'alice' },
    );
    expect(otherHtml).not.toContain('data-tool-row="primary"');
    expect(otherHtml).not.toContain('View request');
    expect(otherHtml).not.toContain('Cancel request');
  });
});

describe('Media request rows via RowActions', () => {
  it('renders View title, Edit seasons (Seerr only), Report issue (pending), and Cancel via RowActions', () => {
    const onToggleEdit = vi.fn();
    const onOpenDetail = vi.fn();
    const rowTarget = mediaRequestRowActionTarget({
      record: { ...PENDING_TV_RECORD, requestedByViewer: true },
      canCancel: true,
      onCancel: vi.fn(),
      onToggleEdit,
      onOpenDetail,
    });

    const seerrHtml = renderWithActions(<RowActions target={rowTarget} csrfToken="csrf-1" />, {
      mediaBackend: SEERR_BACKEND,
      issueProviders: [SEERR_ISSUE_PROVIDER],
    });
    expect(seerrHtml).toContain('aria-label="View title"');
    expect(seerrHtml).toContain('aria-label="Edit seasons"');
    expect(seerrHtml).toContain('aria-label="Report issue"');
    expect(seerrHtml).toContain('aria-label="Cancel"');

    const ombiHtml = renderWithActions(<RowActions target={rowTarget} csrfToken="csrf-1" />, {
      mediaBackend: OMBI_BACKEND,
      issueProviders: [OMBI_ISSUE_PROVIDER],
    });
    expect(ombiHtml).toContain('aria-label="View title"');
    expect(ombiHtml).not.toContain('Edit seasons');
    expect(ombiHtml).toContain('aria-label="Report issue"');
    expect(ombiHtml).toContain('aria-label="Cancel"');

    // View title invokes onOpenDetail with the media detail ref
    const registry = createDefaultTitleActionRegistry();
    const resolved = registry.resolve(rowTarget, 'row-tools', makeContext({ mediaBackend: OMBI_BACKEND }));
    const viewTitle = resolved.find((a) => a.id === 'open-detail');
    viewTitle?.onRun?.();
    expect(onOpenDetail).toHaveBeenCalledWith({ provider: 'seerr', kind: 'tv', id: '95396' });
  });

  it('RequestListRow delegates to RowActions when buildRowActionTarget is supplied', () => {
    const html = renderWithActions(
      <RequestListRow
        item={{
          key: 'media-77',
          adapterId: 'seerr',
          domain: 'media',
          domainLabel: 'TV Series',
          title: 'Severance',
          subtitle: '2022',
          coverUrl: null,
          status: 'pending',
          createdAt: '2026-01-01T00:00:00Z',
          sortTime: 1,
          canCancel: true,
          seasonEdit: { requestId: 77, mediaId: 95396, seasons: [1] },
          onCancel: async () => undefined,
          issueTarget: null,
          groupId: null,
          groupKind: null,
          groupLabel: null,
          buildRowActionTarget: (controls) =>
            mediaRequestRowActionTarget({
              record: PENDING_TV_RECORD,
              canCancel: true,
              cancelling: controls.cancelling,
              editing: controls.editing,
              onCancel: async () => undefined,
              ...(controls.onToggleEdit ? { onToggleEdit: controls.onToggleEdit } : {}),
              ...(controls.onOpenDetail ? { onOpenDetail: controls.onOpenDetail } : {}),
            }),
        }}
        canReport
        cancelling={false}
        csrfToken="csrf-1"
        onToggleEdit={vi.fn()}
        onOpenDetail={vi.fn()}
      />,
      { mediaBackend: OMBI_BACKEND, issueProviders: [OMBI_ISSUE_PROVIDER] },
    );
    expect(html).toContain('aria-label="View title"');
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('aria-label="Cancel"');
    expect(html).not.toContain('Edit seasons');
  });

  it('fetchMediaBackendInfo parses GET /api/requests/media/backend with MediaBackendInfoSchema', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(OMBI_BACKEND), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const info = await fetchMediaBackendInfo(fetchMock);
    expect(info).toEqual(OMBI_BACKEND);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/requests/media/backend');
  });

  it('hides all 4K options when viewer 4K flags are false, and shows no request button on available movies', () => {
    const no4kBackend: MediaBackendInfo = {
      ...SEERR_BACKEND,
      viewer: { request4kMovie: false, request4kTv: false },
    };
    const ctx = makeContext({ mediaBackend: no4kBackend });

    const unrequestedMovieItems = mediaAdapter.resolve(seerrMediaActionTarget(MOVIE_DETAIL), ctx);
    expect(unrequestedMovieItems.map((i) => i.id)).toContain('request');
    expect(unrequestedMovieItems.map((i) => i.id)).not.toContain('request-4k');

    const availableMovieItems = mediaAdapter.resolve(
      seerrMediaActionTarget({ ...MOVIE_DETAIL, status: 'available', status4k: 'unknown' }),
      ctx,
    );
    expect(availableMovieItems.map((i) => i.id)).not.toContain('request');
    expect(availableMovieItems.map((i) => i.id)).not.toContain('request-4k');

    const availableTvItems = mediaAdapter.resolve(
      seerrMediaActionTarget({
        ...TV_DETAIL,
        status: 'available',
        status4k: 'unknown',
        seasons: [
          { seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: '2022-02-18', status: 'available' },
        ],
      }),
      ctx,
    );
    expect(availableTvItems.map((i) => i.id)).not.toContain('request');
    expect(availableTvItems.map((i) => i.id)).not.toContain('request-4k');
  });

  it('respects movie-only vs TV-only viewer 4K flags on the matching surface', () => {
    const movieOnlyBackend: MediaBackendInfo = {
      ...SEERR_BACKEND,
      viewer: { request4kMovie: true, request4kTv: false },
    };
    const tvOnlyBackend: MediaBackendInfo = {
      ...SEERR_BACKEND,
      viewer: { request4kMovie: false, request4kTv: true },
    };
    const availableMovie: SeerrMediaDetail = { ...MOVIE_DETAIL, status: 'available', status4k: 'unknown' };
    const availableTv: SeerrMediaDetail = {
      ...TV_DETAIL,
      status: 'available',
      status4k: 'unknown',
      seasons: [
        { seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: '2022-02-18', status: 'available' },
      ],
    };

    // Movie-only: movie gets Request in 4K; available TV gets no Request…
    expect(
      mediaAdapter.resolve(seerrMediaActionTarget(availableMovie), makeContext({ mediaBackend: movieOnlyBackend })).map((i) => i.id),
    ).toContain('request-4k');
    expect(
      mediaAdapter.resolve(seerrMediaActionTarget(availableTv), makeContext({ mediaBackend: movieOnlyBackend })).map((i) => i.id),
    ).not.toContain('request');

    // TV-only: available movie gets no request; available TV gets Request… for 4K seasons
    expect(
      mediaAdapter.resolve(seerrMediaActionTarget(availableMovie), makeContext({ mediaBackend: tvOnlyBackend })).map((i) => i.id),
    ).not.toContain('request-4k');
    expect(
      mediaAdapter.resolve(seerrMediaActionTarget(availableTv), makeContext({ mediaBackend: tvOnlyBackend })).map((i) => i.id),
    ).toContain('request');
  });
});

describe('requestItemActionTarget for media vs non-media items', () => {
  it('resolves View in Requests via TitlePrimaryBar for non-media items without duplicate warnings', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const nonMediaItem: RecentRequestItem = {
      ...PENDING_TV_REQUEST_ITEM,
      id: 'music:r1',
      sourceId: 'trackseerr',
      domain: 'music',
      mediaType: 'album',
    };
    const registry = createDefaultTitleActionRegistry();
    const items = registry.resolve(
      requestItemActionTarget(nonMediaItem, { onViewRequest: vi.fn() }),
      'window',
      makeContext(),
    );
    expect(items.map((a) => a.id)).toEqual(['view-request', 'report-issue', 'copy-link']);
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('shows View request to admins on someone else’s request, while non-admins do not see it', () => {
    const registry = createDefaultTitleActionRegistry();
    const otherUsersRequest: RecentRequestItem = {
      ...PENDING_TV_REQUEST_ITEM,
      requestedBy: 'bob',
    };
    const adminItems = registry.resolve(
      requestItemActionTarget(otherUsersRequest, { onViewRequest: vi.fn() }),
      'window',
      makeContext({ username: 'alice', isAdmin: true }),
    );
    expect(adminItems.map((a) => a.id)).toContain('view-request');
    expect(adminItems.map((a) => a.id)).not.toContain('cancel-request');

    const userItems = registry.resolve(
      requestItemActionTarget(otherUsersRequest, { onViewRequest: vi.fn() }),
      'window',
      makeContext({ username: 'alice', isAdmin: false }),
    );
    expect(userItems.map((a) => a.id)).not.toContain('view-request');
  });

  it('shows View request on media detail for admins on someone else’s request, and hides for non-admins', () => {
    const registry = createDefaultTitleActionRegistry();
    const otherUsersRequest: RecentRequestItem = {
      ...PENDING_TV_REQUEST_ITEM,
      requestedBy: 'bob',
    };
    const target = seerrMediaActionTarget(
      { ...TV_DETAIL, status: 'pending' },
      { existingRequest: otherUsersRequest, onViewRequest: vi.fn() },
    );

    const adminItems = registry.resolve(
      target,
      'window',
      makeContext({ username: 'alice', isAdmin: true }),
    );
    expect(adminItems.some((a) => a.id === 'view-request')).toBe(true);

    const userItems = registry.resolve(
      target,
      'window',
      makeContext({ username: 'alice', isAdmin: false }),
    );
    expect(userItems.some((a) => a.id === 'view-request')).toBe(false);
  });
});
