// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  IssueProviderCapabilities,
  IssueProviderInfo,
  IssueThreadResponse,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../../../features';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { ReportIssueButton } from '../../../media/ReportIssueButton';
import {
  IssueThreadBody,
  IssueThreadPanel,
} from '../../../views/issues/IssueThreadPanel';
import {
  ReportTargetPicker,
  ReportTargetResults,
} from '../../../views/issues/ReportTargetPicker';
import { buildMediaReport } from '../../../views/issues/issuesRegistry';
import { createIssueTargetSearchRegistry } from '../../../views/issues/targetSearch';

function getHeaders(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = init?.headers;
  if (!raw) return out;
  if (raw instanceof Headers) {
    raw.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
  } else if (Array.isArray(raw)) {
    for (const [k, v] of raw) out[k.toLowerCase()] = v;
  } else {
    for (const [k, v] of Object.entries(raw)) {
      if (v !== undefined) out[k.toLowerCase()] = String(v);
    }
  }
  return out;
}

const CAPS: IssueProviderCapabilities = {
  create: true,
  threads: true,
  comment: true,
  setStatus: true,
  unread: false,
};

const PROVIDERS: IssueProviderInfo[] = [
  {
    id: 'seerr',
    label: 'Movies & TV',
    domain: 'media',
    capabilities: CAPS,
    issueTypes: [
      { id: 'video', label: 'Video' },
      { id: 'audio', label: 'Audio' },
    ],
    detailFields: [
      { key: 'problemSeason', label: 'Season', type: 'season', appliesTo: ['tv'], min: 0 },
      {
        key: 'problemEpisode',
        label: 'Episode',
        type: 'episode',
        appliesTo: ['tv'],
        dependsOn: 'problemSeason',
        min: 0,
      },
    ],
    maxMessageLength: 500,
  },
  {
    id: 'trackseerr',
    label: 'Music',
    domain: 'music',
    capabilities: CAPS,
    issueTypes: [{ id: 'audio_quality', label: 'Audio quality' }],
    detailFields: [],
    maxMessageLength: 300,
  },
];

const OPEN_THREAD: IssueThreadResponse = {
  issueId: '1',
  status: 'open',
  comments: [
    {
      id: 'c1',
      body: 'Checking the encode.',
      authorName: 'Staff User',
      isStaff: true,
      mine: false,
      createdAt: '2026-01-03T00:00:00Z',
    },
  ],
  canClose: true,
  canReopen: false,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('IssueThreadPanel', () => {
  it('loads a thread, posts a comment with X-CSRF-Token, and closes/reopens the issue', async () => {
    const onStatusChange = vi.fn();
    const { calls } = stubFetch({
      'GET /api/issues/seerr/1/thread': OPEN_THREAD,
      'POST /api/issues/seerr/1/comments': {
        id: 'c2',
        body: 'Still distorted at 12:00',
        authorName: 'alice',
        isStaff: false,
        mine: true,
        createdAt: '2026-01-04T00:00:00Z',
      },
      'POST /api/issues/seerr/1/status': (init: RequestInit | undefined) => {
        const parsed = JSON.parse(String(init?.body)) as { status: 'open' | 'resolved' };
        return parsed.status === 'resolved'
          ? { ...OPEN_THREAD, status: 'resolved', canClose: false, canReopen: true }
          : { ...OPEN_THREAD, status: 'open', canClose: true, canReopen: false };
      },
    });

    const { user } = renderWithProviders(
      <IssueThreadPanel
        provider="seerr"
        capabilities={CAPS}
        issueId="1"
        csrfToken="csrf-issue-1"
        onStatusChange={onStatusChange}
      />,
    );

    expect(screen.getByLabelText('Loading conversation')).toBeTruthy();
    expect(await screen.findByText('Checking the encode.')).toBeTruthy();
    expect(screen.getByText('Staff')).toBeTruthy();

    const sendBtn = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);

    await user.type(screen.getByLabelText('Reply'), '   Still distorted at 12:00  ');
    expect(sendBtn.disabled).toBe(false);
    await user.click(sendBtn);

    await waitFor(() => expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe(''));
    expect(await screen.findByText('Still distorted at 12:00')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.getByText('Reply sent.')).toBeTruthy();
    expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe('');

    const commentPost = calls.find((c) => c.path === '/api/issues/seerr/1/comments')!;
    expect(commentPost.method).toBe('POST');
    expect(getHeaders(commentPost.init)['x-csrf-token']).toBe('csrf-issue-1');
    expect(JSON.parse(String(commentPost.init?.body))).toEqual({
      body: 'Still distorted at 12:00',
    });

    await user.click(screen.getByRole('button', { name: 'Close issue' }));
    expect(await screen.findByText('Issue closed.')).toBeTruthy();
    expect(onStatusChange).toHaveBeenCalledWith('resolved');

    const closePost = calls.find((c) => c.path === '/api/issues/seerr/1/status')!;
    expect(getHeaders(closePost.init)['x-csrf-token']).toBe('csrf-issue-1');
    expect(JSON.parse(String(closePost.init?.body))).toEqual({ status: 'resolved' });

    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(await screen.findByText('Issue reopened.')).toBeTruthy();
    expect(onStatusChange).toHaveBeenCalledWith('open');
  });

  it('handles 429 comment limit, status errors, load errors, and capability flags', async () => {
    stubFetch({
      'GET /api/issues/seerr/1/thread': { ...OPEN_THREAD, comments: [] },
      'POST /api/issues/seerr/1/comments': errorResponse(429, 'Too many comments'),
      'POST /api/issues/seerr/1/status': errorResponse(500, 'Upstream error'),
    });

    const { user, unmount } = renderWithProviders(
      <IssueThreadPanel provider="seerr" capabilities={CAPS} issueId="1" csrfToken="csrf-1" />,
    );

    expect(await screen.findByText('No replies yet.')).toBeTruthy();
    await user.type(screen.getByLabelText('Reply'), 'Ping');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('This issue has reached its comment limit.')).toBeTruthy();
    expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe('Ping');

    await user.click(screen.getByRole('button', { name: 'Close issue' }));
    expect(await screen.findByText("Couldn't update the issue status. Try again.")).toBeTruthy();
    unmount();

    // Load error
    stubFetch({
      'GET /api/issues/seerr/1/thread': errorResponse(502, 'Thread unavailable'),
    });
    renderWithProviders(
      <IssueThreadPanel provider="seerr" capabilities={CAPS} issueId="1" csrfToken="csrf-1" />,
    );
    expect((await screen.findByRole('alert')).textContent).toBe('Thread unavailable');

    // Restricted capabilities + IssueThreadBody inline error
    renderWithProviders(
      <IssueThreadBody
        thread={OPEN_THREAD}
        draft=""
        posting={false}
        canSend={false}
        canComment={false}
        canSetStatus={false}
        error="Thread locked"
        onDraftChange={vi.fn()}
        onSend={vi.fn()}
        onStatusToggle={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Reply')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close issue' })).toBeNull();
    expect(screen.getByText('Thread locked')).toBeTruthy();
  });
});

describe('ReportTargetPicker', () => {
  it('switches tabs, searches media, resolves TV season/episode descriptor, and picks it', async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const { calls } = stubFetch({
      'GET /api/requests/media?q=severance': {
        configured: true,
        feed: 'trending',
        query: 'severance',
        page: 1,
        totalPages: 1,
        results: [
          {
            id: 95396,
            mediaType: 'tv',
            title: 'Severance',
            overview: '',
            releaseDate: '2022-02-18',
            posterUrl: null,
            voteAverage: null,
            status: 'available',
          },
          {
            id: 999,
            mediaType: 'movie',
            title: 'Future Film',
            overview: '',
            releaseDate: '2027-01-01',
            posterUrl: null,
            voteAverage: null,
            status: 'unknown',
          },
        ],
      },
      'GET /api/requests/media/detail/tv/95396': {
        id: 95396,
        mediaType: 'tv',
        mediaDbId: 88,
        title: 'Severance',
        tagline: null,
        overview: '',
        releaseDate: '2022-02-18',
        runtime: null,
        voteAverage: null,
        posterUrl: null,
        backdropUrl: null,
        genres: [],
        status: 'available',
        status4k: 'unknown',
        releaseStatus: null,
        seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: null, status: 'available' }],
      },
    });

    const { user } = renderWithProviders(
      <FeaturesProvider available={new Set(['issues', 'movies_tv', 'music'])}>
        <ReportTargetPicker open providers={PROVIDERS} onClose={onClose} onPick={onPick} />
      </FeaturesProvider>,
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Type a title to find it.')).toBeTruthy();

    await user.click(within(dialog).getByRole('tab', { name: 'Music' }));
    expect(within(dialog).getByLabelText('Search Music')).toBeTruthy();
    await user.click(within(dialog).getByRole('tab', { name: 'Movies & TV' }));

    await user.type(within(dialog).getByLabelText('Search Movies & TV'), 'severance');
    expect(await within(dialog).findByText('Severance')).toBeTruthy();
    expect(within(dialog).getByText('Not in the library yet')).toBeTruthy();
    expect(
      (within(dialog).getByRole('button', { name: 'Report Future Film' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Report Severance' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(onPick).toHaveBeenCalledWith({
      provider: 'seerr',
      target: { kind: 'tv', id: '95396', title: 'Severance' },
      structure: { seasons: [{ number: 1, episodeCount: 9 }] },
    });
    expect(calls.some((c) => c.path === '/api/requests/media/detail/tv/95396')).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('handles empty searchers, empty results, search error, and descriptor errors', async () => {
    const emptyRegistry = createIssueTargetSearchRegistry();
    const { rerender } = renderWithProviders(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportTargetPicker
          open
          providers={PROVIDERS}
          onClose={vi.fn()}
          onPick={vi.fn()}
          registry={emptyRegistry}
        />
      </FeaturesProvider>,
    );
    expect(
      screen.getByText('Nothing you have access to can take an issue report right now.'),
    ).toBeTruthy();

    const customRegistry = createIssueTargetSearchRegistry();
    customRegistry.register({
      id: 'media',
      label: 'Movies & TV',
      providerDomain: 'media',
      featureId: 'movies_tv',
      order: 1,
      search: async (q) => {
        if (q === 'boom') throw new Error('Search down');
        if (q === 'none') return [];
        return [
          {
            key: 'null-hit',
            title: 'Null Target',
            selectable: true,
            toDescriptor: async () => null,
          },
          {
            key: 'err-hit',
            title: 'Err Target',
            selectable: true,
            toDescriptor: async () => {
              throw new Error('Detail failed');
            },
          },
        ];
      },
    });

    const { user } = renderWithProviders(
      <FeaturesProvider available={new Set(['issues', 'movies_tv'])}>
        <ReportTargetPicker
          open
          providers={PROVIDERS}
          onClose={vi.fn()}
          onPick={vi.fn()}
          registry={customRegistry}
        />
      </FeaturesProvider>,
    );

    const searchInput = screen.getAllByLabelText('Search Movies & TV')[0]!;
    await user.type(searchInput, 'none');
    expect(await screen.findByText('No matches.')).toBeTruthy();

    await user.clear(searchInput);
    await user.type(searchInput, 'boom');
    expect((await screen.findByRole('alert')).textContent).toBe('Search is unavailable right now.');

    await user.clear(searchInput);
    await user.type(searchInput, 'ok');
    await user.click(await screen.findByRole('button', { name: 'Report Null Target' }));
    expect(await screen.findByText('This title cannot be reported yet.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Report Err Target' }));
    expect(await screen.findByText('Detail failed')).toBeTruthy();

    rerender(
      <ReportTargetResults hits={[]} resolvingKey={null} onChoose={vi.fn()} />,
    );
  });
});

describe('ReportIssueButton', () => {
  it('hides when feature/csrf missing, disables when descriptor is null with reason, and submits a TV issue with season/episode', async () => {
    const onSubmitted = vi.fn();
    const { calls } = stubFetch({
      'GET /api/issues': { items: [], providers: PROVIDERS },
      'POST /api/issues/seerr': {
        provider: 'seerr',
        id: 'iss-9',
        title: 'Severance',
        issueType: 'audio',
        status: 'open',
        message: 'Audio drops in S1E2',
        reportedBy: 'alice',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: null,
        commentCount: 0,
        unread: false,
        target: { kind: 'tv', id: '88' },
      },
    });

    const tvDescriptor = buildMediaReport('seerr', 88, 'Severance', 'tv', [
      { seasonNumber: 1, episodeCount: 9 },
    ]);

    // Hidden when csrfToken is null
    const { user, rerender } = renderWithProviders(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton descriptor={tvDescriptor} csrfToken={null} />
      </FeaturesProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Report issue' })).toBeNull();

    // Hidden when descriptor is null without unavailableReason
    rerender(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton descriptor={null} csrfToken="csrf-btn-1" />
      </FeaturesProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Report issue' })).toBeNull();

    // Disabled with reason when descriptor is null and unavailableReason is set
    rerender(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton
          descriptor={null}
          csrfToken="csrf-btn-1"
          unavailableReason="Not in library yet"
        />
      </FeaturesProvider>,
    );
    const disabledBtn = screen.getByRole('button', { name: 'Report issue' }) as HTMLButtonElement;
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.getAttribute('title')).toBe('Not in library yet');

    // Enabled with descriptor: opens modal, picks season/episode, submits with X-CSRF-Token
    rerender(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton
          descriptor={tvDescriptor}
          csrfToken="csrf-btn-1"
          onSubmitted={onSubmitted}
        />
      </FeaturesProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Report issue' }));

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.querySelector('option[value="audio"]')).not.toBeNull());
    await user.selectOptions(within(dialog).getByLabelText('Issue type'), 'audio');
    await user.selectOptions(within(dialog).getByLabelText('Season'), '1');
    await user.selectOptions(within(dialog).getByLabelText('Episode'), '2');
    await user.type(within(dialog).getByLabelText('Issue details'), 'Audio drops in S1E2');
    await user.click(within(dialog).getByRole('button', { name: 'Submit issue' }));

    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/issues/seerr')).toBe(true),
    );
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/issues/seerr')!;
    expect(getHeaders(post.init)['x-csrf-token']).toBe('csrf-btn-1');
    expect(JSON.parse(String(post.init?.body))).toEqual({
      target: { kind: 'tv', id: '88', title: 'Severance' },
      issueType: 'audio',
      message: 'Audio drops in S1E2',
      details: { problemSeason: 1, problemEpisode: 2 },
    });
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
