import { describe, expect, it } from 'vitest';
import {
  BookRequestRecordSchema,
  MusicRequestRecordSchema,
  RecentRequestItemSchema,
  SeerrRequestRecordSchema,
} from '../index.js';

describe('cancel capability schema defaults', () => {
  it('defaults canCancel and cancelRemovesRecordOnly to false across all request record schemas', () => {
    const seerr = SeerrRequestRecordSchema.parse({
      id: 1,
      mediaType: 'movie',
      mediaId: 603,
      title: 'The Matrix',
      posterUrl: null,
      releaseDate: null,
      status: 'pending',
      mediaStatus: 'pending',
      is4k: false,
      seasons: [],
      requestedBy: 'alice',
      createdAt: '2026-01-01T00:00:00Z',
    });
    expect(seerr.canCancel).toBe(false);
    expect(seerr.cancelRemovesRecordOnly).toBe(false);

    const music = MusicRequestRecordSchema.parse({
      id: 'm1',
      userId: '55501',
      itemType: 'album',
      title: 'Discovery',
      artist: 'Daft Punk',
      album: null,
      coverUrl: null,
      status: 'pending',
      currentQuality: null,
      statusMessage: null,
      createdAt: '2026-01-01T00:00:00Z',
      group: null,
    });
    expect(music.canCancel).toBe(false);
    expect(music.cancelRemovesRecordOnly).toBe(false);

    const book = BookRequestRecordSchema.parse({
      id: 2,
      userId: 1,
      username: 'alice',
      kind: 'ebook',
      externalId: null,
      title: 'Dune',
      authors: ['Frank Herbert'],
      publishYear: 1965,
      isbn: null,
      coverUrl: null,
      status: 'pending',
      note: '',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });
    expect(book.canCancel).toBe(false);
    expect(book.cancelRemovesRecordOnly).toBe(false);

    const recent = RecentRequestItemSchema.parse({
      id: 'seerr:1',
      sourceId: 'seerr',
      domain: 'media',
      mediaType: 'movie',
      externalId: '603',
      title: 'The Matrix',
      subtitle: '1999',
      imageUrl: null,
      status: 'pending',
      requestedBy: 'alice',
      createdAt: '2026-01-01T00:00:00Z',
    });
    expect(recent.canCancel).toBe(false);
    expect(recent.cancelRemovesRecordOnly).toBe(false);
    expect(recent.requestedByViewer).toBeUndefined();
  });

  it('preserves explicit true flags and requestedByViewer', () => {
    const recent = RecentRequestItemSchema.parse({
      id: 'seerr:1',
      sourceId: 'seerr',
      domain: 'media',
      mediaType: 'movie',
      externalId: '603',
      title: 'The Matrix',
      subtitle: '1999',
      imageUrl: null,
      status: 'processing',
      requestedBy: 'alice',
      requestedByViewer: false,
      canCancel: true,
      cancelRemovesRecordOnly: true,
      createdAt: '2026-01-01T00:00:00Z',
    });
    expect(recent.canCancel).toBe(true);
    expect(recent.cancelRemovesRecordOnly).toBe(true);
    expect(recent.requestedByViewer).toBe(false);
  });
});
