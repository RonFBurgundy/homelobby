import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { createIssue, fetchIssues, fetchIssueThread, postIssueComment, setIssueStatus } from '../issuesApi';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const comment = {
  id: 'c1',
  body: 'hello',
  authorName: null,
  isStaff: false,
  mine: true,
  createdAt: '2026-01-01T00:00:00Z',
};
const thread = { issueId: 'a/b', status: 'open', comments: [comment], canReopen: false, canClose: true };
const summary = {
  provider: 'fakeflix',
  id: '',
  title: 'T',
  issueType: 'video',
  status: 'open',
  message: 'm',
  reportedBy: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: null,
  commentCount: null,
  unread: null,
  target: null,
};

describe('issuesApi', () => {
  it('fetches the unified list', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ items: [summary], providers: [] }));
    const res = await fetchIssues(fetchImpl);
    expect(res.items).toHaveLength(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/issues');
  });

  it('creates an issue on a provider slug', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(summary, 201));
    const payload = { target: { kind: 'media', id: '4', title: 'T' }, issueType: 'video', message: 'm' };
    const res = await createIssue('fakeflix', payload, 'tok', fetchImpl);
    expect(res.id).toBe('');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/issues/fakeflix');
    expect(init?.headers).toMatchObject({ 'X-CSRF-Token': 'tok' });
    expect(init?.body).toBe(JSON.stringify(payload));
  });

  it('fetches a thread with an encoded id', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(thread));
    await fetchIssueThread('trackseerr', 'a/b', fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/issues/trackseerr/a%2Fb/thread');
    expect(init?.method).toBe('GET');
  });

  it('posts a comment with CSRF header and JSON body', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(comment, 201));
    const res = await postIssueComment('seerr', '42', 'hello', 'tok', fetchImpl);
    expect(res.id).toBe('c1');
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/issues/seerr/42/comments');
    expect(init?.body).toBe(JSON.stringify({ body: 'hello' }));
  });

  it('sets status', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ ...thread, status: 'resolved' }));
    const res = await setIssueStatus('books', 'x y', 'resolved', 'tok', fetchImpl);
    expect(res.status).toBe('resolved');
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/issues/books/x%20y/status');
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ status: 'resolved' }));
  });

  it('rejects with ApiError on non-2xx and on invalid payloads', async () => {
    const f429 = vi.fn<typeof fetch>().mockResolvedValue(json({ error: 'Comment limit reached' }, 429));
    await expect(postIssueComment('seerr', '1', 'x', 't', f429)).rejects.toMatchObject({ status: 429 });
    await expect(postIssueComment('seerr', '1', 'x', 't', f429)).rejects.toBeInstanceOf(ApiError);
    const bad = vi.fn<typeof fetch>().mockResolvedValue(json({ nope: true }));
    await expect(fetchIssueThread('seerr', '1', bad)).rejects.toThrow();
  });
});
