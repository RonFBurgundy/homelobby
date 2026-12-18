import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { IssueProviderInfo, IssueSummary, IssueThreadResponse } from '@homelobby/shared';
import { IssueThreadBody } from '../views/issues/IssueThreadPanel';
import { IssueListRow } from '../views/IssuesView';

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
