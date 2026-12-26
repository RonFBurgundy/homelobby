import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { IssueProviderInfo, IssueSummary, IssueThreadResponse } from '@homelobby/shared';

type StateUpdater<T> = T | ((prev: T) => T);

const hookHarness = vi.hoisted(() => ({
  active: false,
  states: [] as unknown[],
  stateIdx: 0,
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (next: StateUpdater<T>) => void] => {
      if (!hookHarness.active) {
        return actual.useState(initial);
      }
      const i = hookHarness.stateIdx;
      hookHarness.stateIdx += 1;
      if (!(i in hookHarness.states)) {
        hookHarness.states[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (next: StateUpdater<T>): void => {
        const prev = hookHarness.states[i] as T;
        hookHarness.states[i] =
          typeof next === 'function' ? (next as (value: T) => T)(prev) : next;
      };
      return [hookHarness.states[i] as T, setter];
    },
    useEffect: (fn: () => void | (() => void), deps?: ReadonlyArray<unknown>): void => {
      if (!hookHarness.active) {
        actual.useEffect(fn, deps);
      }
    },
  };
});

import { musicRef } from '../../detail';
import { IssueThreadBody } from '../views/issues/IssueThreadPanel';
import { issueTargetRefs } from '../views/issues/targetRefs';
import { IssueListRow, type IssueListRowProps } from '../views/IssuesView';

const thread: IssueThreadResponse = {
  issueId: '1',
  status: 'open',
  canClose: true,
  canReopen: false,
  comments: [
    { id: 'a', body: 'my own note', authorName: 'Alice', isStaff: false, mine: true, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'b', body: 'staff answer', authorName: null, isStaff: true, mine: false, createdAt: '2026-01-02T00:00:00Z' },
  ],
};

function render(t: IssueThreadResponse): string {
  return renderToStaticMarkup(
    <IssueThreadBody
      thread={t}
      draft=""
      posting={false}
      canSend={false}
      error={null}
      onDraftChange={vi.fn()}
      onSend={vi.fn()}
      onStatusToggle={vi.fn()}
    />,
  );
}

describe('IssueThreadBody', () => {
  it('renders own and staff comments with the staff chip and close control', () => {
    const html = render(thread);
    expect(html).toContain('You');
    expect(html).toContain('Staff');
    expect(html).toContain('my own note');
    expect(html).toContain('staff answer');
    expect(html).toContain('border-l-2');
    expect(html).toContain('aria-label="Close issue"');
    expect(html).not.toContain('aria-label="Reopen"');
    expect(html).toContain('for=');
  });

  it('shows Reopen and the empty state', () => {
    const html = render({ ...thread, comments: [], canClose: false, canReopen: true });
    expect(html).toContain('aria-label="Reopen"');
    expect(html).toContain('No replies yet.');
  });

  it('shows errors in an alert', () => {
    const html = renderToStaticMarkup(
      <IssueThreadBody
        thread={thread}
        draft="x"
        posting={false}
        canSend
        error="This issue has reached its comment limit."
        onDraftChange={vi.fn()}
        onSend={vi.fn()}
        onStatusToggle={vi.fn()}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('comment limit');
  });
});

const musicProvider: IssueProviderInfo = {
  id: 'trackseerr',
  label: 'Music',
  domain: 'music',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: true },
  issueTypes: [],
  detailFields: [],
  maxMessageLength: 2000,
};
const booksProvider: IssueProviderInfo = {
  id: 'books',
  label: 'Books & Audio',
  domain: 'books',
  capabilities: { create: true, threads: false, comment: false, setStatus: true, unread: false },
  issueTypes: [],
  detailFields: [],
  maxMessageLength: 2000,
};

function summary(over: Partial<IssueSummary>): IssueSummary {
  return {
    provider: 'trackseerr',
    id: '9',
    title: 'Track Title',
    issueType: 'wrong_audio',
    status: 'open',
    message: 'bad',
    reportedBy: null,
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: null,
    commentCount: 2,
    unread: true,
    target: null,
    ...over,
  };
}

function renderRow(issue: IssueSummary, provider: IssueProviderInfo | null, isAdmin = false): string {
  return renderToStaticMarkup(
    <IssueListRow
      issue={issue}
      provider={provider}
      isAdmin={isAdmin}
      canToggle
      isUpdating={false}
      onToggle={vi.fn()}
      expanded={false}
      onToggleThread={vi.fn()}
      csrfToken="t"
      onThreadStatusChange={vi.fn()}
    />,
  );
}

describe('IssueListRow thread affordances', () => {
  it('shows conversation button, unread chip and track title', () => {
    const html = renderRow(summary({}), musicProvider);
    expect(html).toContain('aria-label="Conversation (2)"');
    expect(html).toContain('New reply');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Track Title');
  });

  it('hides unread chip when unread is null and omits the thread link for an empty id', () => {
    const html = renderRow(summary({ id: '', unread: null }), musicProvider);
    expect(html).not.toContain('New reply');
    expect(html).not.toContain('Conversation');
    expect(html).toContain('Track Title');
  });

  it('shows an admin resolve control for status-only providers and no thread link', () => {
    const issue = summary({ provider: 'books', id: '3', unread: null, commentCount: null });
    const admin = renderRow(issue, booksProvider, true);
    expect(admin).toContain('aria-label="Resolve"');
    expect(admin).not.toContain('Conversation');
    expect(renderRow(issue, booksProvider, false)).not.toContain('aria-label="Resolve"');
  });
});

describe('IssueThreadBody capability gating', () => {
  it('hides reply and status controls when the provider lacks them', () => {
    const html = renderToStaticMarkup(
      <IssueThreadBody
        thread={thread}
        draft=""
        posting={false}
        canSend={false}
        canComment={false}
        canSetStatus={false}
        error={null}
        onDraftChange={vi.fn()}
        onSend={vi.fn()}
        onStatusToggle={vi.fn()}
      />,
    );
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('aria-label="Close issue"');
    expect(html).not.toContain('aria-label="Send"');
  });
});

interface ButtonElementProps {
  readonly type?: string;
  readonly 'aria-label'?: string;
  readonly onClick?: () => void;
  readonly children?: ReactNode;
}

function findButtonByAriaLabel(node: ReactNode, label: string): ReactElement<ButtonElementProps> | null {
  if (node === null || node === undefined || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByAriaLabel(child, label);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === 'object' && 'type' in node && 'props' in node) {
    const el = node as ReactElement<ButtonElementProps & Record<string, unknown>>;
    if (el.type === 'button' && el.props['aria-label'] === label) {
      return el;
    }
    for (const value of Object.values(el.props)) {
      if (value !== undefined && typeof value !== 'function' && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        const found = findButtonByAriaLabel(value as ReactNode, label);
        if (found) return found;
      }
    }
  }
  return null;
}

interface ImgElementProps {
  readonly src?: string;
  readonly alt?: string;
  readonly onError?: () => void;
}

function findElementByType<P>(node: ReactNode, tag: string): ReactElement<P> | null {
  if (node === null || node === undefined || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByType<P>(child, tag);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === 'object' && 'type' in node && 'props' in node) {
    const el = node as ReactElement<P & Record<string, unknown>>;
    if (el.type === tag) {
      return el;
    }
    for (const value of Object.values(el.props)) {
      if (value !== undefined && typeof value !== 'function' && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        const found = findElementByType<P>(value as ReactNode, tag);
        if (found) return found;
      }
    }
  }
  return null;
}

function renderRowWithHooks(props: IssueListRowProps, states: unknown[]): ReactElement {
  hookHarness.states = states;
  hookHarness.stateIdx = 0;
  hookHarness.active = true;
  try {
    return IssueListRow(props);
  } finally {
    hookHarness.active = false;
  }
}

describe('IssueListRow poster and open-title affordances', () => {
  it('renders an img with alt=title when posterUrl is present and the icon tile otherwise', () => {
    const withPoster = renderRow(
      summary({ posterUrl: '/api/music-library/navidrome/cover/al1' }),
      musicProvider,
    );
    expect(withPoster).toContain('<img');
    expect(withPoster).toContain('src="/api/music-library/navidrome/cover/al1"');
    expect(withPoster).toContain('alt="Track Title"');

    const withoutPoster = renderRow(summary({ posterUrl: null }), musicProvider);
    expect(withoutPoster).not.toContain('<img');
    expect(withoutPoster).toContain('<svg');
  });

  it('renders only allowed poster routes and TMDB images; everything else gets the icon tile', () => {
    for (const bad of [
      '/api/%2e%2e/x',
      '/api/audiobooks/1/download',
      '/api/books/1/../../auth/session',
      'https://img.example.com/poster.jpg',
      '//evil.example/x.png',
      'javascript:alert(1)',
    ]) {
      const html = renderRow(summary({ posterUrl: bad }), musicProvider);
      expect(html, bad).not.toContain('<img');
      expect(html, bad).toContain('<svg');
    }
    for (const good of ['https://image.tmdb.org/t/p/w342/a.jpg', '/api/books/1/cover']) {
      const html = renderRow(summary({ posterUrl: good }), musicProvider);
      expect(html, good).toContain('<img');
      expect(html, good).toContain(`src="${good}"`);
    }
  });

  it('swaps the poster img to the icon tile when onError fires', () => {
    const props: IssueListRowProps = {
      issue: summary({ posterUrl: '/api/books/1/cover' }),
      provider: musicProvider,
      isAdmin: false,
      canToggle: false,
      isUpdating: false,
      onToggle: vi.fn(),
      expanded: false,
      onToggleThread: vi.fn(),
      csrfToken: 't',
      onThreadStatusChange: vi.fn(),
    };
    const states: unknown[] = [];
    const initialTree = renderRowWithHooks(props, states);
    const img = findElementByType<ImgElementProps>(initialTree, 'img');
    expect(img).not.toBeNull();
    expect(img?.props.src).toBe('/api/books/1/cover');
    expect(typeof img?.props.onError).toBe('function');

    img?.props.onError?.();

    const fallbackTree = renderRowWithHooks(props, states);
    expect(findElementByType<ImgElementProps>(fallbackTree, 'img')).toBeNull();
    const fallbackHtml = renderToStaticMarkup(fallbackTree);
    expect(fallbackHtml).not.toContain('<img');
    expect(fallbackHtml).toContain('<svg');
  });

  it('calls onOpenTitle when clicking Open <title> for a registered provider', () => {
    const unregister = issueTargetRefs.register({
      providerId: 'fakeprov',
      toDetailRef: (target) => musicRef('album', target.id),
    });
    try {
      const issue = summary({
        provider: 'fakeprov',
        title: 'Fake Album',
        target: { kind: 'album', id: 'alb-99' },
      });
      const onOpenTitle = vi.fn();
      const props: IssueListRowProps = {
        issue,
        provider: null,
        isAdmin: false,
        canToggle: false,
        isUpdating: false,
        onToggle: vi.fn(),
        expanded: false,
        onToggleThread: vi.fn(),
        csrfToken: 't',
        onThreadStatusChange: vi.fn(),
        onOpenTitle,
      };
      const html = renderToStaticMarkup(<IssueListRow {...props} />);
      expect(html).toContain('aria-label="Open Fake Album"');

      const tree = renderRowWithHooks(props, []);
      const openButton = findButtonByAriaLabel(tree, 'Open Fake Album');
      expect(openButton).not.toBeNull();
      openButton?.props.onClick?.();
      expect(onOpenTitle).toHaveBeenCalledTimes(1);
      expect(onOpenTitle).toHaveBeenCalledWith(issue);
    } finally {
      unregister();
    }
  });

  it('does not render an Open button for a provider with no registered resolver', () => {
    const issue = summary({
      provider: 'unregistered_prov',
      title: 'Unresolvable Title',
      target: { kind: 'book', id: '123' },
    });
    const html = renderToStaticMarkup(
      <IssueListRow
        issue={issue}
        provider={null}
        isAdmin={false}
        canToggle={false}
        isUpdating={false}
        onToggle={vi.fn()}
        expanded={false}
        onToggleThread={vi.fn()}
        csrfToken="t"
        onThreadStatusChange={vi.fn()}
        onOpenTitle={vi.fn()}
      />,
    );
    expect(html).not.toContain('aria-label="Open');
    expect(html).not.toContain('<button');
  });
});
