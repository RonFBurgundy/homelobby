import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BookItem, CollectionGapsResponse, StatusOverviewResponse, UserStatsResponse } from '@homelobby/shared';
import type { UseBooksResult } from '../../hooks';
import {
  BooksView,
  GuidesView,
  LoginView,
  MusicLibraryView,
  SeriesGapsList,
  StatsView,
  StatusView,
  UpgradesView,
} from '../views';

function sampleBook(): BookItem {
  return {
    id: 1,
    title: 'Dune',
    authors: ['Frank Herbert'],
    summary: '',
    published: '1965',
    categories: [],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  };
}

function sampleBooksState(over: Partial<UseBooksResult> = {}): UseBooksResult {
  return {
    books: [sampleBook()],
    hasMore: false,
    loading: false,
    loadingMore: false,
    error: null,
    mode: 'all',
    setMode: vi.fn(),
    query: '',
    setQuery: vi.fn(),
    configured: true,
    bookmarks: [],
    bookmarkedIds: new Set(),
    toggleBookmark: vi.fn(async () => undefined),
    removeBookmarkById: vi.fn(async () => undefined),
    downloads: [],
    ereaderDevices: [],
    ereaderMutating: false,
    smtpConfigured: false,
    sendingBookId: null,
    sendFeedback: null,
    clearSendFeedback: vi.fn(),
    sendToEreader: vi.fn(async () => undefined),
    addEreaderDevice: vi.fn(async () => undefined),
    removeEreaderDevice: vi.fn(async () => undefined),
    refresh: vi.fn(),
    loadMore: vi.fn(),
    refreshActivity: vi.fn(),
    ...over,
  };
}

describe('calm-library: library views and SeriesGapsList', () => {
  it('BooksView omits top sendFeedback and refresh error banners when books are loaded', () => {
    const html = renderToStaticMarkup(
      <BooksView
        state={sampleBooksState({
          sendFeedback: 'Sent to Kindle',
          error: 'Temporary refresh failure',
        })}
        availableFeatures={new Set()}
      />,
    );
    expect(html).not.toContain('Sent to Kindle');
    expect(html).not.toContain('Temporary refresh failure');
    expect(html).not.toContain('role="alert"');
  });

  it('BooksView still shows inline error on initial load failure when no content is loaded', () => {
    const html = renderToStaticMarkup(
      <BooksView
        state={sampleBooksState({
          books: [],
          error: 'Unable to reach library',
        })}
        availableFeatures={new Set()}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Unable to reach library');
  });

  it('MusicLibraryView uses TabStrip and places OnboardingBanner inside the scroll body', () => {
    const html = renderToStaticMarkup(<MusicLibraryView />);
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Music library view"');
    const toolbarIdx = html.indexOf('aria-label="Music library view"');
    const scrollerIdx = html.indexOf('overflow-y-auto');
    expect(toolbarIdx).toBeGreaterThan(-1);
    expect(scrollerIdx).toBeGreaterThan(toolbarIdx);
  });

  it('SeriesGapsList omits inline loadError and checking banners when series are already shown', () => {
    const data: CollectionGapsResponse = {
      generatedAt: null,
      pending: 1,
      sources: [{ id: 's1', label: 'Calibre', state: 'loading', reason: null }],
      series: [
        {
          sourceId: 's1',
          seriesId: 'ser1',
          seriesName: 'Dune',
          author: 'Frank Herbert',
          contentType: 'ebook',
          owned: [],
          missing: [
            {
              contentType: 'ebook',
              provider: 'openlibrary',
              providerId: 'ol1',
              title: 'Dune Messiah',
              position: 2,
              year: 1969,
              requested: false,
            },
          ],
        },
      ],
    };
    const html = renderToStaticMarkup(
      <SeriesGapsList
        format="ebook"
        data={data}
        loadError="Refresh failed"
        refreshing
        canRefresh
        canRequest
        requested={new Set()}
        busy={new Set()}
        requestErrors={{}}
        onRefresh={vi.fn()}
        onRequest={vi.fn()}
      />,
    );
    expect(html).toContain('Dune Messiah');
    expect(html).not.toContain('Refresh failed');
    expect(html).not.toContain('Checking your series.');
  });
});

describe('calm-library: StatusView, StatsView, UpgradesView, GuidesView, LoginView', () => {
  it('StatusView suppresses inline error banner when overview is already loaded', () => {
    const overview: StatusOverviewResponse = {
      updatedAt: new Date().toISOString(),
      uptimeProviders: [],
      incident: null,
      services: [],
      summary: {
        overall: 'online',
        onlineCount: 1,
        degradedCount: 0,
        offlineCount: 0,
        unknownCount: 0,
        totalCount: 1,
      },
    };
    const withData = renderToStaticMarkup(
      <StatusView overview={overview} loading={false} refreshing={false} error="Poll failed" onRefresh={vi.fn()} />,
    );
    expect(withData).not.toContain('Poll failed');

    const initial = renderToStaticMarkup(
      <StatusView overview={null} loading={false} refreshing={false} error="Initial failed" onRefresh={vi.fn()} />,
    );
    expect(initial).toContain('role="alert"');
    expect(initial).toContain('Initial failed');
  });

  it('StatsView suppresses inline error banner when stats are already loaded', () => {
    const stats: UserStatsResponse = {
      configured: false,
      reason: 'Not configured',
    };
    const baseProps = {
      loading: false,
      refreshing: false,
      onRefresh: vi.fn(async () => undefined),
      isAdmin: false,
      statsAvailable: true,
      viewing: 1,
      users: [],
      onViewingChange: vi.fn(),
      activity: {
        data: null,
        loading: false,
        error: null,
        refresh: vi.fn(async () => undefined),
      },
      filters: {},
      onFiltersChange: vi.fn(),
      target: null,
    };
    const withData = renderToStaticMarkup(
      <StatsView {...baseProps} stats={stats} error="Refresh failed" />,
    );
    expect(withData).not.toContain('Refresh failed');

    const initial = renderToStaticMarkup(
      <StatsView {...baseProps} stats={null} error="Initial failed" />,
    );
    expect(initial).toContain('role="alert"');
    expect(initial).toContain('Initial failed');
  });

  it('UpgradesView suppresses inline error banner when goals are already loaded', () => {
    const html = renderToStaticMarkup(
      <UpgradesView
        isAdmin={false}
        goals={[
          {
            id: 1,
            title: 'NVMe',
            description: 'Storage',
            targetCents: 10000,
            currentCents: 5000,
            status: 'funding',
            priority: 1,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
            completedAt: null,
          },
        ]}
        donationLinks={[]}
        adminGoals={[]}
        adminDonationLinks={[]}
        loading={false}
        mutating={false}
        error="Refresh error"
        onLoadAdminUpgrades={vi.fn(async () => undefined)}
        onCreateGoal={vi.fn()}
        onUpdateGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onCreateDonation={vi.fn()}
        onUpdateDonation={vi.fn()}
        onDeleteDonation={vi.fn()}
      />,
    );
    expect(html).not.toContain('Refresh error');
  });

  it('GuidesView renders TabStrip with Setup guides tablist', () => {
    const html = renderToStaticMarkup(
      <GuidesView config={null} loading={false} error={null} onOpenAccountSection={vi.fn()} />,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Setup guides"');
  });

  it('LoginView renders error below the submit form in a reserved slot and reserves provider loading height', () => {
    const errorHtml = renderToStaticMarkup(
      <LoginView
        status="unauthenticated"
        authUrl={null}
        error="Invalid username or password"
        providers={[{ id: 'local', label: 'Local', kind: 'credentials' }]}
        onSignIn={vi.fn()}
        onCredentials={vi.fn(async () => undefined)}
        onCancel={vi.fn()}
      />,
    );
    const formIdx = errorHtml.indexOf('<form');
    const alertIdx = errorHtml.indexOf('role="alert"');
    expect(formIdx).toBeGreaterThan(-1);
    expect(alertIdx).toBeGreaterThan(formIdx);
    expect(errorHtml).toContain('min-h-[2.25rem]');

    const loadingHtml = renderToStaticMarkup(
      <LoginView
        status="unauthenticated"
        authUrl={null}
        error={null}
        providers={[]}
        providersLoading
        onSignIn={vi.fn()}
        onCredentials={vi.fn(async () => undefined)}
        onCancel={vi.fn()}
      />,
    );
    expect(loadingHtml).toContain('min-h-[2.5rem]');
  });
});
