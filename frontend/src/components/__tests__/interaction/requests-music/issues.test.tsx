// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IssueProviderInfo, IssueSummary } from '@homelobby/shared';
import { FeaturesProvider } from '../../../../features';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { IssuesView } from '../../../views/IssuesView';

const CAPS = { create: true, threads: true, comment: true, setStatus: true, unread: false };

const PROVIDERS: IssueProviderInfo[] = [
  {
    id: 'seerr',
    label: 'Movies & TV',
    domain: 'media',
    capabilities: CAPS,
    issueTypes: [{ id: 'video', label: 'Video' }],
    detailFields: [],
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

function issue(over: Partial<IssueSummary>): IssueSummary {
  return {
    provider: 'seerr',
    id: '1',
    title: 'The Matrix',
    issueType: 'video',
    status: 'open',
    message: 'Green tint',
    reportedBy: 'sam',
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: null,
    commentCount: 1,
    unread: false,
    target: null,
    ...over,
  };
}

const ISSUES = [
  issue({}),
  issue({ provider: 'trackseerr', id: '2', title: 'Discovery', message: 'Skips' }),
];

const THREAD = {
  issueId: '1',
  status: 'open',
  comments: [
    {
      id: 'c1',
      body: 'Looking into it.',
      authorName: 'Admin',
      isStaff: true,
      mine: false,
      createdAt: '2026-01-03T00:00:00Z',
    },
  ],
  canReopen: false,
  canClose: true,
};

function routes(extra: FetchRoutes = {}): FetchRoutes {
  return {
    'GET /api/issues': { items: ISSUES, providers: PROVIDERS },
    'GET /api/issues/seerr/1/thread': THREAD,
    ...extra,
  };
}

function renderIssues() {
  return renderWithProviders(
    <FeaturesProvider available={new Set(['issues', 'movies_tv', 'music'])}>
      <IssuesView active csrfToken="csrf-1" userId={7} isAdmin />
    </FeaturesProvider>,
  );
}

function row(title: string): HTMLElement {
  const el = screen.getByText(title).closest('li');
  if (el === null) throw new Error(`No row for ${title}`);
  return el;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('IssuesView', () => {
  it('filter tabs narrow the list by domain', async () => {
    stubFetch(routes());
    const { user } = renderIssues();
    await screen.findByText('The Matrix');

    await user.click(screen.getByRole('tab', { name: 'Music' }));
    expect(screen.getByText('Discovery')).toBeTruthy();
    expect(screen.queryByText('The Matrix')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'All' }));
    expect(screen.getByText('The Matrix')).toBeTruthy();
  });

  it('opens a thread, posts a reply and shows it', async () => {
    const { calls } = stubFetch(
      routes({
        'POST /api/issues/seerr/1/comments': {
          id: 'c2',
          body: 'Still happening',
          authorName: 'sam',
          isStaff: false,
          mine: true,
          createdAt: '2026-01-04T00:00:00Z',
        },
      }),
    );
    const { user } = renderIssues();
    await screen.findByText('The Matrix');

    await user.click(within(row('The Matrix')).getByRole('button', { name: 'Conversation (1)' }));
    expect(await screen.findByText('Looking into it.')).toBeTruthy();

    const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText('Reply'), '  Still happening ');
    await user.click(send);

    await waitFor(() => expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe(''));
    expect(await screen.findByText('Still happening')).toBeTruthy();
    expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe('');
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.path).toBe('/api/issues/seerr/1/comments');
    expect(JSON.parse(String(post?.init?.body))).toEqual({ body: 'Still happening' });
  });

  it('a failed reply keeps the draft and says so', async () => {
    stubFetch(
      routes({
        'POST /api/issues/seerr/1/comments': () => {
          throw new Error('boom');
        },
      }),
    );
    const { user } = renderIssues();
    await screen.findByText('The Matrix');
    await user.click(within(row('The Matrix')).getByRole('button', { name: 'Conversation (1)' }));
    await user.type(await screen.findByLabelText('Reply'), 'Hello');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText("Couldn't send your reply. Try again.")).toBeTruthy();
    expect((screen.getByLabelText('Reply') as HTMLTextAreaElement).value).toBe('Hello');
  });

  it('Close issue inside the thread updates the row status', async () => {
    const { calls } = stubFetch(
      routes({
        'POST /api/issues/seerr/1/status': {
          ...THREAD,
          status: 'resolved',
          canClose: false,
          canReopen: true,
        },
      }),
    );
    const { user } = renderIssues();
    await screen.findByText('The Matrix');
    await user.click(within(row('The Matrix')).getByRole('button', { name: 'Conversation (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Close issue' }));

    expect(await screen.findByText('Issue closed.')).toBeTruthy();
    expect(within(row('The Matrix')).getByText('Resolved')).toBeTruthy();
    const post = calls.find((c) => c.method === 'POST');
    expect(JSON.parse(String(post?.init?.body))).toEqual({ status: 'resolved' });
  });

  it('Resolve on the row posts the new status for a provider without threads', async () => {
    const { calls } = stubFetch(
      routes({
        'GET /api/issues': {
          items: ISSUES,
          providers: PROVIDERS.map((p) => ({ ...p, capabilities: { ...CAPS, threads: false } })),
        },
        'POST /api/issues/seerr/1/status': { ...THREAD, status: 'resolved' },
      }),
    );
    const { user } = renderIssues();
    await screen.findByText('The Matrix');
    await user.click(within(row('The Matrix')).getByRole('button', { name: 'Resolve' }));

    expect(await screen.findByText('Issue marked as resolved.')).toBeTruthy();
    expect(within(row('The Matrix')).getByRole('button', { name: 'Reopen' })).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('Report an issue: pick a title, fill the form, submit', async () => {
    const { calls } = stubFetch(
      routes({
        'GET /api/requests/media': {
          configured: true,
          feed: 'trending',
          query: 'matrix',
          page: 1,
          totalPages: 1,
          results: [
            {
              id: 603,
              mediaType: 'movie',
              title: 'Matrix Reloaded',
              overview: '',
              releaseDate: '2003-05-15',
              posterUrl: null,
              voteAverage: null,
              status: 'available',
            },
          ],
        },
        'GET /api/requests/media/detail/movie/603': {
          id: 603,
          mediaType: 'movie',
          title: 'Matrix Reloaded',
          tagline: null,
          overview: '',
          releaseDate: '2003-05-15',
          runtime: null,
          voteAverage: null,
          posterUrl: null,
          backdropUrl: null,
          genres: [],
          status: 'available',
          status4k: 'unknown',
          releaseStatus: null,
          seasons: [],
          mediaDbId: 603,
        },
        'POST /api/issues/seerr': issue({ id: '9', title: 'Matrix Reloaded' }),
      }),
    );
    const { user } = renderIssues();
    await screen.findByText('The Matrix');

    await user.click(screen.getByRole('button', { name: 'Report an issue' }));
    await user.type(await screen.findByLabelText('Search Movies & TV'), 'matrix');
    await user.click(await screen.findByRole('button', { name: 'Report Matrix Reloaded' }));

    await user.type(await screen.findByLabelText('Issue details'), 'No sound at all');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.path).toBe('/api/issues/seerr');
    expect(JSON.parse(String(post?.init?.body))).toMatchObject({
      issueType: 'video',
      message: 'No sound at all',
      target: { id: '603', title: 'Matrix Reloaded' },
    });
    // The list reloads after the report is accepted.
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'GET' && c.path === '/api/issues')).toHaveLength(2),
    );
  });

  it('a failed load shows an error and Refresh recovers', async () => {
    let fail = true;
    stubFetch(
      routes({
        'GET /api/issues': () => {
          if (fail) throw new Error('down');
          return { items: ISSUES, providers: PROVIDERS };
        },
      }),
    );
    const { user } = renderIssues();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Unable to load reported issues right now.',
    );
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Refresh issues' }));
    expect(await screen.findByText('The Matrix')).toBeTruthy();
  });
});
