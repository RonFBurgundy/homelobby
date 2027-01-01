// @vitest-environment happy-dom
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminActivityUser,
  SetupOverviewResponse,
  UserSetupResponse,
} from '@homelobby/shared';

const hookHarness = vi.hoisted(() => ({
  active: false,
  slots: [] as unknown[],
  idx: 0,
  toastStub: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      if (!hookHarness.active) return actual.useState(initial);
      const i = hookHarness.idx++;
      if (!(i in hookHarness.slots)) {
        hookHarness.slots[i] =
          typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (next: T | ((prev: T) => T)): void => {
        const prev = hookHarness.slots[i] as T;
        hookHarness.slots[i] =
          typeof next === 'function' ? (next as (value: T) => T)(prev) : next;
      };
      return [hookHarness.slots[i] as T, setter];
    },
    useRef: <T,>(initial: T): { current: T } => {
      if (!hookHarness.active) return actual.useRef(initial);
      const i = hookHarness.idx++;
      if (!(i in hookHarness.slots)) {
        hookHarness.slots[i] = { current: initial };
      }
      return hookHarness.slots[i] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(
      fn: T,
      deps: ReadonlyArray<unknown>,
    ): T => {
      if (!hookHarness.active) return actual.useCallback(fn, deps);
      hookHarness.idx++;
      return fn;
    },
    useMemo: <T,>(fn: () => T, deps: ReadonlyArray<unknown>): T => {
      if (!hookHarness.active) return actual.useMemo(fn, deps);
      hookHarness.idx++;
      return fn();
    },
    useEffect: (fn: () => void | (() => void), deps?: ReadonlyArray<unknown>): void => {
      if (!hookHarness.active) actual.useEffect(fn, deps);
      hookHarness.idx++;
    },
    useContext: <T,>(ctx: React.Context<T>): T => {
      if (!hookHarness.active) return actual.useContext(ctx);
      hookHarness.idx++;
      return hookHarness.toastStub as unknown as T;
    },
  };
});

import { consumePendingOnboardingGuide } from '../../onboarding/flows';
import { renderWithProviders } from '../../test/dom';
import { resolveActivityScope } from '../../pages/builtin/stats';
import { fetchSetup, fetchSetupOverview } from '../../services/api';
import { SetupCard, SetupOverview } from '../stats';
import { StatsView, type StatsViewProps } from '../views';

function withHooks<T>(fn: () => T): T {
  hookHarness.active = true;
  hookHarness.slots = [];
  hookHarness.idx = 0;
  try {
    return fn();
  } finally {
    hookHarness.active = false;
  }
}

const ALICE: AdminActivityUser = {
  id: 1,
  username: 'alice',
  thumb: null,
  role: 'admin',
  lastLoginAt: '2026-12-29T10:00:00Z',
};

const BOB: AdminActivityUser = {
  id: 42,
  username: 'bob',
  thumb: null,
  role: 'user',
  lastLoginAt: '2026-12-29T09:00:00Z',
};

function sampleUserSetup(): UserSetupResponse {
  return {
    items: [
      {
        id: 'plex-link',
        sourceId: 'homelobby',
        serviceSlug: 'homelobby',
        label: 'Link Plex account',
        state: 'done',
        detail: 'bob@example.com',
        at: '2026-12-28T10:00:00Z',
        action: null,
      },
      {
        id: 'ereader-add',
        sourceId: 'books',
        serviceSlug: 'books',
        label: 'Add an e-reader',
        state: 'todo',
        detail: null,
        at: null,
        action: null,
      },
      {
        id: 'seerr-notify',
        sourceId: 'seerr',
        serviceSlug: 'seerr',
        label: 'Enable request notifications',
        state: 'dismissed',
        detail: 'Skipped by user',
        at: '2026-12-27T12:00:00Z',
        action: null,
      },
    ],
    sources: [
      { id: 'homelobby', ok: true },
      { id: 'books', ok: true },
      { id: 'seerr', ok: true },
    ],
  };
}

function sampleOverview(): SetupOverviewResponse {
  return {
    users: [
      {
        user: { id: 1, username: 'alice', thumb: null },
        done: 3,
        dismissed: 0,
        todo: 1,
        linkedServices: ['plex', 'seerr'],
      },
      {
        user: { id: 42, username: 'bob', thumb: null },
        done: 1,
        dismissed: 1,
        todo: 2,
        linkedServices: ['plex'],
      },
      {
        user: { id: 7, username: 'carol', thumb: null },
        done: 2,
        dismissed: 0,
        todo: 2,
        linkedServices: [],
      },
    ],
  };
}

function baseProps(over: Partial<StatsViewProps> = {}): StatsViewProps {
  return {
    stats: null,
    loading: false,
    refreshing: false,
    error: null,
    onRefresh: vi.fn(async () => undefined),
    isAdmin: false,
    statsAvailable: false,
    viewing: 42,
    users: [],
    onViewingChange: vi.fn(),
    activity: {
      data: null,
      loading: false,
      error: null,
      refresh: vi.fn(async () => undefined),
    },
    summary: {
      data: null,
      loading: false,
      error: null,
      refresh: vi.fn(async () => undefined),
    },
    setup: {
      setup: sampleUserSetup(),
      overview: null,
      loading: false,
      error: null,
      refresh: vi.fn(async () => undefined),
    },
    filters: {},
    onFiltersChange: vi.fn(),
    target: null,
    serviceNames: new Map([
      ['plex', 'Plex Media'],
      ['seerr', 'Seerr'],
      ['books', 'Books'],
    ]),
    ...over,
  };
}

function collectElements(
  node: ReactNode,
  predicate: (el: ReactElement) => boolean,
  out: ReactElement[] = [],
): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) {
      collectElements(child, predicate, out);
    }
    return out;
  }
  if (!isValidElement(node)) {
    return out;
  }
  if (predicate(node)) {
    out.push(node);
  }
  const props = node.props as { readonly children?: ReactNode };
  if (props.children !== undefined) {
    collectElements(props.children, predicate, out);
  }
  return out;
}

function makeFetchMock(body: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  ) as unknown as typeof fetch;
}

describe('Stats setup UI', () => {
  it('user sees their own setup grouped by state', () => {
    const html = renderToStaticMarkup(
      <StatsView
        {...baseProps({
          isAdmin: false,
          viewing: 42,
        })}
      />,
    );

    expect(html).toContain('Setup');
    expect(html).toContain('To do');
    expect(html).toContain('Done');
    expect(html).toContain('Dismissed');
    expect(html).toContain('Add an e-reader');
    expect(html).toContain('Link Plex account');
    expect(html).toContain('Home Lobby · bob@example.com');
    expect(html).toContain('Enable request notifications');
    expect(html).toContain('Seerr · Skipped by user');

    // Groups appear in To do -> Done -> Dismissed order
    const todoIdx = html.indexOf('Add an e-reader');
    const doneIdx = html.indexOf('Link Plex account');
    const dismissedIdx = html.indexOf('Enable request notifications');
    expect(todoIdx).toBeLessThan(doneIdx);
    expect(doneIdx).toBeLessThan(dismissedIdx);

    // Empty groups are hidden and empty state renders when no items exist
    const onlyDoneHtml = renderToStaticMarkup(
      <SetupCard
        data={{
          items: [
            {
              id: 'plex-link',
              sourceId: 'homelobby',
              serviceSlug: 'homelobby',
              label: 'Link Plex account',
              state: 'done',
              detail: null,
              at: null,
              action: null,
            },
          ],
          sources: [{ id: 'seerr', ok: false }],
        }}
        loading={false}
        error={null}
      />,
    );
    expect(onlyDoneHtml).toContain('Done');
    expect(onlyDoneHtml).not.toContain('To do');
    expect(onlyDoneHtml).not.toContain('Dismissed');
    expect(onlyDoneHtml).toContain('Some services did not respond; showing what loaded.');

    const emptyHtml = renderToStaticMarkup(
      <SetupCard
        data={{ items: [], sources: [{ id: 'homelobby', ok: true }] }}
        loading={false}
        error={null}
      />,
    );
    expect(emptyHtml).toContain('Nothing to set up yet.');
  });

  it('admin Everyone view shows Setup by person and clicking a user switches the view', () => {
    const onViewingChange = vi.fn();
    const overview = sampleOverview();

    const html = renderToStaticMarkup(
      <StatsView
        {...baseProps({
          isAdmin: true,
          viewing: 'server',
          users: [ALICE, BOB],
          onViewingChange,
          setup: {
            setup: null,
            overview,
            loading: false,
            error: null,
            refresh: vi.fn(async () => undefined),
          },
        })}
      />,
    );

    expect(html).toContain('Setup by person');
    expect(html).toContain('Plex Media');
    expect(html).toContain('Seerr');

    // Sorted by todo desc (bob=2, carol=2, alice=1), then username asc (bob before carol)
    const sectionStart = html.indexOf('Setup by person');
    expect(sectionStart).toBeGreaterThan(-1);
    const setupHtml = html.slice(sectionStart);
    const bobIdx = setupHtml.indexOf('>bob<');
    const carolIdx = setupHtml.indexOf('>carol<');
    const aliceIdx = setupHtml.indexOf('>alice<');
    expect(bobIdx).toBeGreaterThan(-1);
    expect(carolIdx).toBeGreaterThan(-1);
    expect(aliceIdx).toBeGreaterThan(-1);
    expect(bobIdx).toBeLessThan(carolIdx);
    expect(carolIdx).toBeLessThan(aliceIdx);

    const tree = withHooks(() =>
      SetupOverview({
        data: overview,
        loading: false,
        error: null,
        onViewingChange,
        serviceNames: new Map([
          ['plex', 'Plex Media'],
          ['seerr', 'Seerr'],
        ]),
      }),
    );
    const buttons = collectElements(
      tree,
      (el) => el.type === 'button' && el.props.children === 'bob',
    );
    expect(buttons).toHaveLength(1);
    (buttons[0]!.props as { readonly onClick: () => void }).onClick();
    expect(onViewingChange).toHaveBeenCalledWith(42);
  });

  it("admin picking a user requests that user's setup", async () => {
    const meScope = resolveActivityScope(false, 42, 42);
    const serverScope = resolveActivityScope(true, 'server', 1);
    const userScope = resolveActivityScope(true, 42, 1);

    expect(meScope).toEqual({ kind: 'me' });
    expect(serverScope).toEqual({ kind: 'server' });
    expect(userScope).toEqual({ kind: 'user', userId: 42 });

    const setupPayload = sampleUserSetup();
    const overviewPayload = sampleOverview();

    const meFetch = makeFetchMock(setupPayload);
    const meResult = await fetchSetup(meScope, meFetch);
    expect(meResult).toEqual(setupPayload);
    expect((meFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      '/api/activity/me/setup',
    );

    const userFetch = makeFetchMock(setupPayload);
    const userResult = await fetchSetup(userScope, userFetch);
    expect(userResult).toEqual(setupPayload);
    expect((userFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      '/api/admin/activity/setup?userId=42',
    );

    const overviewFetch = makeFetchMock(overviewPayload);
    const overviewResult = await fetchSetupOverview(overviewFetch);
    expect(overviewResult).toEqual(overviewPayload);
    expect((overviewFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      '/api/admin/activity/setup',
    );

    // Refresh button in StatsView also refreshes setup
    const setupRefresh = vi.fn(async () => undefined);
    const viewTree = withHooks(() =>
      StatsView(
        baseProps({
          isAdmin: true,
          viewing: 42,
          users: [ALICE, BOB],
          target: { userId: 42 },
          setup: {
            setup: setupPayload,
            overview: null,
            loading: false,
            error: null,
            refresh: setupRefresh,
          },
        }),
      ),
    );
    const refreshButtons = collectElements(
      viewTree,
      (el) =>
        el.type === 'button' &&
        typeof el.props.className === 'string' &&
        el.props.className.includes('tape-deck-btn'),
    );
    expect(refreshButtons).toHaveLength(1);
    // Refresh also reloads highlights through the global fetch; keep it off the network.
    vi.stubGlobal('fetch', makeFetchMock({ stats: [] }));
    (refreshButtons[0]!.props as { readonly onClick: () => void }).onClick();
    expect(setupRefresh).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('Stats setup item actions', () => {
  afterEach(() => {
    cleanup();
    consumePendingOnboardingGuide();
    window.location.hash = '';
  });

  function actionable(): UserSetupResponse {
    const base = { serviceSlug: 'homelobby', detail: null, at: null } as const;
    return {
      items: [
        {
          ...base,
          id: 'onboarding:guide',
          sourceId: 'onboarding',
          label: 'Comic readers',
          state: 'dismissed',
          action: { type: 'guide', guide: 'comic-readers' },
        },
        {
          ...base,
          id: 'local:ereader',
          sourceId: 'homelobby',
          label: 'E-reader added',
          state: 'done',
          action: { type: 'page', target: 'account:ereaders' },
        },
        {
          ...base,
          id: 'link:seerr',
          sourceId: 'linked-accounts',
          label: 'Account linked',
          state: 'done',
          action: null,
        },
        {
          ...base,
          id: 'onboarding:flow',
          sourceId: 'onboarding',
          label: 'Unregistered flow',
          state: 'todo',
          action: { type: 'flow', flow: 'nobody-registered-this' },
        },
      ],
      sources: [],
    };
  }

  it('opens the guide, navigates to the setting, and offers nothing it cannot run', async () => {
    const onNavigate = vi.fn();
    const { user } = renderWithProviders(
      <SetupCard data={actionable()} loading={false} error={null} onNavigate={onNavigate} />,
    );

    expect(screen.getAllByRole('button')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Open guide: Comic readers' }));
    expect(consumePendingOnboardingGuide()).toBe('comic-readers');
    expect(window.location.hash).toContain('guides');
    expect(onNavigate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Open settings: E-reader added' }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('account:ereaders');
  });
});
