import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RequestListRow, type UnifiedRequestItem } from '../views/MyRequestsView';
import { bookDownloadView } from '../views/requests/bookDownload';

describe('bookDownloadView', () => {
  it('returns null without a download', () => {
    expect(bookDownloadView(null)).toBeNull();
  });

  it('maps downloading with percent', () => {
    expect(bookDownloadView({ status: 'downloading', progress: 41.6, statusMessage: null })).toMatchObject({
      label: 'Downloading',
      tone: 'info',
      percent: 42,
      metaText: '42%',
    });
  });

  it('maps queued and null progress to status words', () => {
    expect(bookDownloadView({ status: 'queued', progress: null, statusMessage: null })).toMatchObject({
      label: 'Queued',
      percent: null,
      metaText: 'Queued',
    });
    expect(bookDownloadView({ status: 'locating', progress: null, statusMessage: null })).toMatchObject({
      label: 'Downloading',
      metaText: 'Locating',
    });
  });

  it('maps error with its message and ignores complete', () => {
    expect(bookDownloadView({ status: 'error', progress: null, statusMessage: 'No mirror' })).toMatchObject({
      label: 'Download failed',
      tone: 'error',
      detail: 'No mirror',
    });
    expect(bookDownloadView({ status: 'complete', progress: 100, statusMessage: null })).toBeNull();
  });
});

describe('book row download progress', () => {
  it('renders an accessible progressbar at 42%', () => {
    const item: UnifiedRequestItem = {
      key: 'books-1',
      domain: 'books',
      domainLabel: 'Book',
      title: 'Dune',
      subtitle: 'Frank Herbert',
      coverUrl: null,
      status: 'processing',
      createdAt: '2026-01-01T00:00:00Z',
      sortTime: 0,
      canCancel: false,
      onCancel: async () => undefined,
      issueTarget: null,
      groupId: null,
      groupKind: null,
      groupLabel: null,
      download: bookDownloadView({ status: 'downloading', progress: 42, statusMessage: null }),
    };
    const html = renderToStaticMarkup(
      <ul>
        <RequestListRow item={item} canReport={false} cancelling={false} onReport={() => undefined} />
      </ul>,
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="42"');
    expect(html).toContain('aria-label="Download progress"');
    expect(html).toContain('42%');
    expect(html).toContain('Downloading');
  });
});
