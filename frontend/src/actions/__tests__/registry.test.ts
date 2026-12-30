import { EMPTY_TITLE_LINKS, EMPTY_WATCHLIST } from '../emptyApis';
import { Bookmark, ExternalLink, Flag, Plus, Trash2 } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookItem,
  RecentRequestItem,
  SeerrMediaDetail,
} from '@homelobby/shared';
import {
  audiobookActionTarget,
  bookActionTarget,
  createDefaultTitleActionRegistry,
  createTitleActionRegistry,
  musicDetailActionTarget,
  reportIssueAdapter,
  requestItemActionTarget,
  resolveReportIssueTarget,
  seerrMediaActionTarget,
  type TitleActionAdapter,
  type TitleActionAdapterModule,
  type TitleActionContext,
  type TitleActionItem,
  type TitleActionTarget,
} from '../index';
import { runTitleAction } from '../renderers';
import { SEERR_ISSUE_UNAVAILABLE_REASON } from '../../components/views/issues/issuesRegistry';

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
    mediaBackend: null,
    openDetail: vi.fn(),
    navigate: vi.fn(),
    toast: {
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
    },
    openReportIssue: vi.fn(),
    ...overrides,
  };
}

function makeItem(overrides: Partial<TitleActionItem>): TitleActionItem {
  return {
    id: 'save',
    label: 'Save',
    icon: Bookmark,
    availability: { state: 'enabled' },
    surfaces: ['window', 'row-tools'],
    priority: 10,
    ...overrides,
  };
}

const fakeTarget: TitleActionTarget = {
  integration: 'fakeflix',
  kind: 'reel',
  id: 'reel-42',
  title: 'Laserdisc Classic',
  payload: { id: 'reel-42' },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createTitleActionRegistry', () => {
  it('validates adapter ids and supports idempotent unregister', () => {
    const registry = createTitleActionRegistry();
    expect(() =>
      registry.register({
        id: 'Bad Id!',
        matches: () => true,
        resolve: () => [],
      }),
    ).toThrow(/Invalid title action adapter id/);

    const unregister = registry.register({
      id: 'fakeflix-actions',
      matches: (t) => t.integration === 'fakeflix',
      resolve: () => [makeItem({ id: 'save', label: 'Save reel', priority: 10 })],
    });

    const ctx = makeContext();
    expect(registry.resolve(fakeTarget, 'window', ctx)).toHaveLength(1);
    unregister();
    unregister();
    expect(registry.resolve(fakeTarget, 'window', ctx)).toHaveLength(0);
  });

  it('sorts resolved items by priority ascending then id ascending', () => {
    const registry = createTitleActionRegistry();
    registry.register({
      id: 'ordering-adapter',
      matches: () => true,
      resolve: () => [
        makeItem({ id: 'save', label: 'Save', priority: 20 }),
        makeItem({ id: 'copy-link', label: 'Copy link', priority: 20 }),
        makeItem({ id: 'open-in-app', label: 'Open', icon: ExternalLink, priority: 5 }),
        makeItem({ id: 'cancel-request', label: 'Cancel', icon: Trash2, priority: 20 }),
      ],
    });

    const items = registry.resolve(fakeTarget, 'window', makeContext());
    expect(items.map((item) => item.id)).toEqual([
      'open-in-app',
      'cancel-request',
      'copy-link',
      'save',
    ]);
  });

  it('drops hidden items and filters strictly by requested surface', () => {
    const registry = createTitleActionRegistry();
    registry.register({
      id: 'filter-adapter',
      matches: () => true,
      resolve: () => [
        makeItem({
          id: 'save',
          availability: { state: 'hidden' },
          surfaces: ['window'],
          priority: 1,
        }),
        makeItem({
          id: 'open-in-app',
          icon: ExternalLink,
          availability: { state: 'enabled' },
          surfaces: ['row-tools'],
          priority: 2,
        }),
        makeItem({
          id: 'report-issue',
          icon: Flag,
          availability: { state: 'disabled', reason: 'Not in library yet' },
          surfaces: ['window'],
          priority: 3,
        }),
      ],
    });

    const windowItems = registry.resolve(fakeTarget, 'window', makeContext());
    expect(windowItems.map((item) => item.id)).toEqual(['report-issue']);
    expect(windowItems[0]?.availability).toEqual({
      state: 'disabled',
      reason: 'Not in library yet',
    });

    const rowItems = registry.resolve(fakeTarget, 'row-tools', makeContext());
    expect(rowItems.map((item) => item.id)).toEqual(['open-in-app']);
  });

  it('gates adapters by requiresAnyFeature using ctx.featureAvailable', () => {
    const registry = createTitleActionRegistry();
    registry.register({
      id: 'gated-adapter',
      requiresAnyFeature: ['movies_tv', 'music'],
      matches: () => true,
      resolve: () => [makeItem({ id: 'request', label: 'Request', icon: Plus, priority: 10 })],
    });
    registry.register({
      id: 'empty-gate-adapter',
      requiresAnyFeature: [],
      matches: () => true,
      resolve: () => [makeItem({ id: 'save', label: 'Never met', priority: 10 })],
    });

    const none = registry.resolve(
      fakeTarget,
      'window',
      makeContext({ featureAvailable: () => false }),
    );
    expect(none).toEqual([]);

    const withMusic = registry.resolve(
      fakeTarget,
      'window',
      makeContext({ featureAvailable: (id) => id === 'music' }),
    );
    expect(withMusic.map((item) => item.id)).toEqual(['request']);
  });

  it('de-duplicates by id keeping the first adapter and warns in dev mode', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const registry = createTitleActionRegistry();

    const first: TitleActionAdapter = {
      id: 'first-adapter',
      matches: () => true,
      resolve: () => [
        makeItem({ id: 'save', label: 'First Save', priority: 50 }),
        // Hidden item should NOT block a visible item from the second adapter
        makeItem({
          id: 'open-in-app',
          label: 'Hidden Open',
          icon: ExternalLink,
          availability: { state: 'hidden' },
          priority: 1,
        }),
      ],
    };
    const second: TitleActionAdapter = {
      id: 'second-adapter',
      matches: () => true,
      resolve: () => [
        makeItem({ id: 'save', label: 'Second Save', priority: 1 }),
        makeItem({ id: 'open-in-app', label: 'Second Open', icon: ExternalLink, priority: 5 }),
      ],
    };

    registry.register(first);
    registry.register(second);

    const items = registry.resolve(fakeTarget, 'window', makeContext());
    expect(items.map((item) => [item.id, item.label])).toEqual([
      ['open-in-app', 'Second Open'],
      ['save', 'First Save'],
    ]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain('Duplicate action "save"');
  });
});

describe('runTitleAction error handling', () => {
  it('routes synchronous throws and rejected promises to ctx.toast.error', async () => {
    const ctx = makeContext();

    runTitleAction(
      makeItem({
        id: 'save',
        label: 'Save',
        onRun: () => {
          throw new Error('Disk full');
        },
      }),
      ctx,
    );
    expect(ctx.toast.error).toHaveBeenCalledWith('Disk full');

    runTitleAction(
      makeItem({
        id: 'request',
        label: 'Request',
        onRun: async () => {
          throw new Error('Quota exceeded');
        },
      }),
      ctx,
    );
    await Promise.resolve();
    expect(ctx.toast.error).toHaveBeenCalledWith('Quota exceeded');
  });
});

describe('reportIssueAdapter', () => {
  const sampleBook: BookItem = {
    id: 7,
    title: 'Dune',
    authors: ['Frank Herbert'],
    published: '1965-08-01',
    summary: 'Arrakis.',
    categories: ['Sci-Fi'],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  };

  const sampleAudiobook: AudiobookItem = {
    id: 'ab-1',
    libraryId: 'lib-1',
    title: 'Project Hail Mary',
    subtitle: null,
    authors: ['Andy Weir'],
    narrators: ['Ray Porter'],
    seriesName: null,
    genres: ['Sci-Fi'],
    publishedYear: '2021',
    description: 'Space rescue.',
    durationSeconds: 3600,
    numChapters: 12,
    coverUrl: '/api/audiobooks/ab-1/cover',
    addedAt: '2026-01-10T00:00:00.000Z',
    downloadUrl: '/api/audiobooks/ab-1/download',
  };

  const sampleSeerrMovie: SeerrMediaDetail = {
    id: 603,
    mediaType: 'movie',
    mediaDbId: 42,
    title: 'The Matrix',
    tagline: null,
    overview: 'Neo wakes up.',
    posterUrl: null,
    backdropUrl: null,
    releaseDate: '1999-03-31',
    runtime: 136,
    voteAverage: 8.7,
    genres: ['Sci-Fi'],
    status: 'available',
    status4k: 'unknown',
    releaseStatus: 'Released',
    seasons: [],
    cast: [],
    recommendations: [],
    trailerUrl: null,
    collection: null,
  };

  const sampleRequest: RecentRequestItem = {
    id: 'seerr:1',
    sourceId: 'seerr',
    domain: 'media',
    mediaType: 'movie',
    externalId: '603',
    title: 'The Matrix',
    subtitle: '1999',
    imageUrl: null,
    status: 'available',
    requestedBy: 'alice',
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-01-01T00:00:00Z',
    group: null,
    book: null,
  };

  it('builds descriptors for book, audiobook, seerr, music, and request targets and opens report modal on run', () => {
    const ctx = makeContext();
    const registry = createTitleActionRegistry();
    registry.register(reportIssueAdapter);

    const bookItems = registry.resolve(bookActionTarget(sampleBook), 'window', ctx);
    expect(bookItems).toHaveLength(1);
    expect(bookItems[0]?.availability).toEqual({ state: 'enabled' });
    bookItems[0]?.onRun?.();
    expect(ctx.openReportIssue).toHaveBeenCalledWith({
      provider: 'books',
      target: { kind: 'book', id: '7', title: 'Dune', subtitle: 'Frank Herbert' },
    });

    expect(resolveReportIssueTarget(audiobookActionTarget(sampleAudiobook)).descriptor).toEqual({
      provider: 'books',
      target: {
        kind: 'audiobook',
        id: 'ab-1',
        title: 'Project Hail Mary',
        subtitle: 'Andy Weir',
        posterUrl: '/api/audiobooks/ab-1/cover',
      },
    });

    expect(resolveReportIssueTarget(seerrMediaActionTarget(sampleSeerrMovie)).descriptor).toEqual({
      provider: 'seerr',
      target: { kind: 'movie', id: '603', title: 'The Matrix' },
    });

    expect(
      resolveReportIssueTarget(seerrMediaActionTarget({ ...sampleSeerrMovie, mediaDbId: null })),
    ).toEqual({
      descriptor: null,
      unavailableReason: SEERR_ISSUE_UNAVAILABLE_REASON,
    });

    expect(
      resolveReportIssueTarget(
        musicDetailActionTarget({ kind: 'track', id: '', title: 'Missing Id', artist: 'Artist' }),
      ),
    ).toEqual({ descriptor: null });

    expect(resolveReportIssueTarget(requestItemActionTarget(sampleRequest)).descriptor).toEqual({
      provider: 'seerr',
      target: { kind: 'movie', id: '603', title: 'The Matrix' },
    });
  });

  it('hides report-issue when issues feature is off or csrfToken is null, and appears on window and row-tools', () => {
    const registry = createTitleActionRegistry();
    registry.register(reportIssueAdapter);
    const target = bookActionTarget(sampleBook);

    expect(
      registry.resolve(target, 'window', makeContext({ featureAvailable: () => false })),
    ).toHaveLength(0);
    expect(registry.resolve(target, 'window', makeContext({ csrfToken: null }))).toHaveLength(0);

    const ctx = makeContext();
    expect(registry.resolve(target, 'window', ctx)).toHaveLength(1);
    expect(registry.resolve(target, 'row-tools', ctx)).toHaveLength(1);
    expect(registry.resolve(target, 'modal-formats', ctx)).toHaveLength(0);
  });
});

describe('createDefaultTitleActionRegistry glob auto-registration', () => {
  it('registers built-in *.adapter.ts modules automatically via import.meta.glob', () => {
    const registry = createDefaultTitleActionRegistry();
    const ctx = makeContext({
      mediaBackend: {
        id: 'seerr',
        label: 'Seerr',
        capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
        viewer: { request4kMovie: true, request4kTv: true },
      },
    });
    const detail: SeerrMediaDetail = {
      id: 603,
      mediaType: 'movie',
      mediaDbId: 42,
      title: 'The Matrix',
      tagline: null,
      overview: 'Neo wakes up.',
      posterUrl: null,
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
    };
    const target = seerrMediaActionTarget(detail);

    // All window actions resolve through the single 'window' surface.
    expect(registry.resolve(target, 'window', ctx).map((a) => a.id)).toEqual([
      'request',
      'request-4k',
      'save',
      'trailer',
      'report-issue',
      'copy-link',
    ]);
  });

  it('picks up a new *.adapter.ts file discovered by import.meta.glob', () => {
    const fixtureModules = import.meta.glob<TitleActionAdapterModule>(
      './__fixtures__/*.adapter.ts',
      { eager: true },
    );
    expect(Object.keys(fixtureModules)).toContain('./__fixtures__/sample.adapter.ts');

    const registry = createDefaultTitleActionRegistry(fixtureModules);
    const items = registry.resolve(
      {
        integration: 'glob-fixture',
        kind: 'item',
        id: '1',
        title: 'Fixture',
        payload: null,
      },
      'window',
      makeContext(),
    );
    expect(items.map((item) => [item.id, item.label])).toEqual([['save', 'Fixture save']]);
  });
});
