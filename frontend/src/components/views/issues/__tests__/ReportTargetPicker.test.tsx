// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { IssueProviderInfo } from '@homelobby/shared';
import { FeaturesProvider } from '../../../../features';
import { screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import { IssuesView } from '../../IssuesView';
import { buildBookReport } from '../issuesRegistry';
import { ReportTargetPicker } from '../ReportTargetPicker';
import {
  createIssueTargetSearchRegistry,
  type IssueTargetHit,
  type IssueTargetSearcher,
  type IssueTargetSearchRegistry,
} from '../targetSearch';

const PROVIDERS: IssueProviderInfo[] = [
  {
    id: 'fake-issues',
    label: 'Fake',
    domain: 'fake',
    capabilities: { create: true, threads: false, comment: false, setStatus: false, unread: false },
    issueTypes: [],
    detailFields: [],
    maxMessageLength: 500,
  },
];
const FEATURES = new Set(['issues', 'fake']);
const SENTENCE = /Report an issue from any title.s window/;

function hit(key: string, title: string): IssueTargetHit {
  return { key, title, selectable: true, toDescriptor: async () => buildBookReport('book', key, title, null) };
}

function searcher(
  id: string,
  label: string,
  order: number,
  search: IssueTargetSearcher['search'],
): IssueTargetSearcher {
  return { id, label, order, providerDomain: 'fake', featureId: 'fake', search };
}

function registryOf(...searchers: IssueTargetSearcher[]): IssueTargetSearchRegistry {
  const registry = createIssueTargetSearchRegistry();
  for (const entry of searchers) registry.register(entry);
  return registry;
}

function renderPicker(registry: IssueTargetSearchRegistry, onPick = vi.fn()) {
  return renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <ReportTargetPicker open providers={PROVIDERS} onClose={vi.fn()} onPick={onPick} registry={registry} />
    </FeaturesProvider>,
  );
}

describe('ReportTargetPicker one search', () => {
  it('calls every searcher once, groups the results, narrows with pills and picks a hit', async () => {
    const films = vi.fn(async () => [hit('film', 'Dune (film)')]);
    const songs = vi.fn(async () => [hit('song', 'Dune Theme'), hit('song2', 'Dune Reprise')]);
    const nothing = vi.fn(async () => []);
    const onPick = vi.fn();
    const { user } = renderPicker(
      registryOf(
        searcher('music', 'Music', 2, songs),
        searcher('films', 'Films', 1, films),
        searcher('empty', 'Empty', 3, nothing),
      ),
      onPick,
    );

    expect(screen.getByText('Type a title to find it.')).toBeTruthy();
    await user.type(screen.getByLabelText('Search titles'), 'd');
    expect(screen.getByText('Type a title to find it.')).toBeTruthy();
    await user.type(screen.getByLabelText('Search titles'), 'une');

    expect(await screen.findByText(/3 matches for .dune./)).toBeTruthy();
    for (const search of [films, songs, nothing]) {
      expect(search).toHaveBeenCalledTimes(1);
      expect(search).toHaveBeenCalledWith('dune', expect.objectContaining({ providers: PROVIDERS }));
    }
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Films', 'Music']);
    expect(screen.queryByRole('button', { name: /Empty/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'All (3)' }).getAttribute('aria-pressed')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Music (2)' }));
    expect(screen.queryByRole('region', { name: 'Films' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Music (2)' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'All (3)' }));
    expect(screen.getByRole('region', { name: 'Films' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Report Dune Theme' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(onPick).toHaveBeenCalledWith(buildBookReport('book', 'song', 'Dune Theme', null));
  });

  it('keeps the other groups when one searcher fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user } = renderPicker(
      registryOf(
        searcher('broken', 'Broken', 1, async () => {
          throw new Error('down');
        }),
        searcher('films', 'Films', 2, async () => [hit('film', 'Dune')]),
      ),
    );
    await user.type(screen.getByLabelText('Search titles'), 'dune');
    expect(await screen.findByRole('button', { name: 'Report Dune' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Broken search is unavailable right now.');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('aborts the running search when the query changes and drops its results', async () => {
    const signals: AbortSignal[] = [];
    let finishFirst: (hits: readonly IssueTargetHit[]) => void = () => undefined;
    const search = vi.fn<IssueTargetSearcher['search']>(
      (query, ctx) => {
        signals.push(ctx.signal);
        if (query === 'du') return new Promise((resolve) => (finishFirst = resolve));
        return Promise.resolve([hit('new', 'New result')]);
      },
    );
    const { user } = renderPicker(registryOf(searcher('films', 'Films', 1, search)));

    await user.type(screen.getByLabelText('Search titles'), 'du');
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
    expect(signals[0]?.aborted).toBe(false);
    await user.type(screen.getByLabelText('Search titles'), 'n');
    expect(signals[0]?.aborted).toBe(true);
    finishFirst([hit('old', 'Old result')]);

    expect(await screen.findByText('New result')).toBeTruthy();
    expect(screen.queryByText('Old result')).toBeNull();
  });
});

describe('Issues page', () => {
  function renderIssues(items: readonly unknown[]) {
    stubFetch({ 'GET /api/issues': { items, providers: PROVIDERS } });
    return renderWithProviders(
      <FeaturesProvider available={new Set(['issues'])}>
        <IssuesView active csrfToken="csrf-1" userId={1} />
      </FeaturesProvider>,
    );
  }

  it('shows the how-to sentence only in the empty state and opens the picker', async () => {
    const { user } = renderIssues([]);
    const empty = (await screen.findByText('No issues reported')).parentElement!;
    expect(within(empty).getByText(SENTENCE)).toBeTruthy();
    const report = screen.getByRole('button', { name: 'Report an issue' });
    expect(report.className).toContain('h-8');
    await user.click(report);
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('has no info box when issues exist', async () => {
    renderIssues([
      {
        id: '1', provider: 'fake-issues', title: 'Broken Film', issueType: 'other', status: 'open',
        message: 'm', reportedBy: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: null,
        commentCount: null, unread: null, target: null,
      },
    ]);
    expect(await screen.findByText('Broken Film')).toBeTruthy();
    expect(screen.queryByText(SENTENCE)).toBeNull();
  });
});
