import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { IssueSummary } from '@homelobby/shared';
import type { DetailOpenExtras, DetailRef } from '../../detail';

type StateUpdater<T> = T | ((prev: T) => T);
type OpenDetail = (ref: DetailRef, extras?: DetailOpenExtras) => void;

const harness = vi.hoisted(() => ({
  active: false,
  states: [] as unknown[],
  stateIdx: 0,
  opener: null as unknown,
  seen: [] as { readonly name: string; readonly props: unknown }[],
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (next: StateUpdater<T>) => void] => {
      if (!harness.active) return actual.useState(initial);
      const i = harness.stateIdx;
      harness.stateIdx += 1;
      if (!(i in harness.states)) {
        harness.states[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (next: StateUpdater<T>): void => {
        const prev = harness.states[i] as T;
        harness.states[i] = typeof next === 'function' ? (next as (value: T) => T)(prev) : next;
      };
      return [harness.states[i] as T, setter];
    },
    useEffect: (fn: () => void | (() => void), deps?: ReadonlyArray<unknown>): void => {
      if (!harness.active) actual.useEffect(fn, deps);
    },
  };
});

// Records which components IssuesView mounts so the test can reach their props and assert on them.
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react/jsx-dev-runtime')>();
  return {
    ...actual,
    jsxDEV: ((type, ...rest) => {
      if (typeof type === 'function') {
        harness.seen.push({ name: type.name, props: rest[0] });
      }
      return actual.jsxDEV(type, ...rest);
    }) as typeof actual.jsxDEV,
  };
});

vi.mock('../index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../index')>();
  return { ...actual, useOpenTitleDetail: () => harness.opener };
});

import { FeaturesProvider } from '../../features';
import { ToastProvider } from '../../components/ui';
import { IssuesView } from '../../components/views/IssuesView';
import { TitleActionsProvider, useOpenTitleDetail } from '../TitleActionsProvider';
import { bookIdRef } from '../../detail';

const issue: IssueSummary = {
  provider: 'books',
  id: '1',
  title: 'Dune',
  issueType: 'other',
  status: 'open',
  message: 'm',
  reportedBy: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  commentCount: 0,
  unread: false,
  target: { kind: 'book', id: '3' },
  posterUrl: null,
};

interface RowProps {
  readonly onOpenTitle?: (issue: IssueSummary) => void;
}

function isRowProps(value: unknown): value is RowProps {
  return typeof value === 'object' && value !== null;
}

/** Renders IssuesView with one preset issue (state slot 1) and returns what was mounted. */
function renderIssuesView(opener: OpenDetail | null): {
  readonly states: unknown[];
  readonly rowProps: RowProps;
  readonly detailHosts: number;
} {
  harness.states = [];
  harness.states[1] = [issue];
  harness.stateIdx = 0;
  harness.opener = opener;
  harness.seen = [];
  harness.active = true;
  try {
    renderToStaticMarkup(<IssuesView active={false} csrfToken="csrf" userId={1} />);
  } finally {
    harness.active = false;
  }
  const row = harness.seen.find((entry) => entry.name === 'IssueListRow');
  if (row === undefined || !isRowProps(row.props)) throw new Error('IssueListRow was not rendered');
  return {
    states: harness.states,
    rowProps: row.props,
    detailHosts: harness.seen.filter((entry) => entry.name === 'DetailHost').length,
  };
}

describe('IssuesView title window host', () => {
  it('opens the title through the app-level opener and mounts no local DetailHost', () => {
    const spy = vi.fn<OpenDetail>();
    const { rowProps, detailHosts, states } = renderIssuesView(spy);
    expect(detailHosts).toBe(0);
    rowProps.onOpenTitle?.(issue);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(bookIdRef('3'));
    // The local useDetailHost stack state (slot 9) stays empty.
    expect(states[9]).toEqual([]);
  });

  it('falls back to a local DetailHost when rendered outside the provider', () => {
    const { rowProps, detailHosts, states } = renderIssuesView(null);
    expect(detailHosts).toBe(1);
    rowProps.onOpenTitle?.(issue);
    expect(states[9]).toEqual([{ ref: bookIdRef('3'), extras: {} }]);
  });
});

describe('useOpenTitleDetail', () => {
  function probe(wrap: (node: ReactElement) => ReactElement): OpenDetail | null {
    let captured: OpenDetail | null = null;
    function Probe(): null {
      captured = useOpenTitleDetail();
      return null;
    }
    renderToStaticMarkup(
      <FeaturesProvider available={new Set<string>()}>
        <ToastProvider>{wrap(<Probe />)}</ToastProvider>
      </FeaturesProvider>,
    );
    return captured;
  }

  it('is null outside TitleActionsProvider', () => {
    expect(probe((node) => node)).toBeNull();
  });

  it('is null inside the provider when no openDetail was passed', () => {
    const opener = probe((node) => (
      <TitleActionsProvider csrfToken="c" userId={1} isAdmin={false} navigate={vi.fn()} skipFetch>
        {node}
      </TitleActionsProvider>
    ));
    expect(opener).toBeNull();
  });

  it('returns the provider openDetail handler', () => {
    const spy = vi.fn<OpenDetail>();
    const opener = probe((node) => (
      <TitleActionsProvider csrfToken="c" userId={1} isAdmin={false} navigate={vi.fn()} openDetail={spy} skipFetch>
        {node}
      </TitleActionsProvider>
    ));
    expect(opener).not.toBeNull();
    opener?.(bookIdRef('5'));
    expect(spy).toHaveBeenCalledWith(bookIdRef('5'));
  });
});
