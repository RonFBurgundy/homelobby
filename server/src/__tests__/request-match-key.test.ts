import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { requestMatchAuthorKey, requestMatchKey, type AuthUser } from '@homelobby/shared';
import { createBookRequest, listOpenBookRequestsForUser } from '../db/bookRequests.js';
import { openDatabase, upsertUser } from '../db/index.js';
import type { BookReconciler } from '../services/bookReconcile.js';
import type { BookCancellation } from '../services/requests/bookCancel.js';
import { createBooksRequestSource } from '../services/requests/sources/books.js';

function user(db: Database.Database): AuthUser {
  return upsertUser(db, {
    plexUserId: 'p1',
    username: 'reader',
    email: null,
    thumb: null,
    role: 'user',
  });
}

function request(db: Database.Database, viewer: AuthUser, work: { title: string; authors: string[] }) {
  createBookRequest(db, viewer, {
    kind: 'ebook',
    externalId: null,
    publishYear: null,
    isbn: null,
    coverUrl: null,
    provider: null,
    seriesName: null,
    seriesPosition: null,
    sourceUrl: null,
    note: '',
    ...work,
  });
}

async function found(
  requested: { title: string; authors: string[] },
  target: { title: string; authors?: string[] },
): Promise<boolean> {
  const db = openDatabase(':memory:');
  try {
    const viewer = user(db);
    request(db, viewer, requested);
    const source = createBooksRequestSource({
      db,
      bookReconciler: { reconcile: async (rows: unknown) => rows } as unknown as BookReconciler,
      bookCancellation: {
        stamp: (_viewer: AuthUser, rows: readonly object[]) =>
          rows.map((r) => ({ ...r, canCancel: true, cancelRemovesRecordOnly: false })),
      } as unknown as BookCancellation,
    });
    const match = await source.findViewerRequest?.({
      viewer,
      log: { warn: () => undefined },
      target: { mediaType: 'book', externalIds: ['other-id'], ...target },
    });
    return match != null;
  } finally {
    db.close();
  }
}

describe('book request matching by name', () => {
  it.each([
    ['numbered CJK titles', '三体 2', ['刘慈欣'], '流浪地球 2', ['刘慈欣']],
    ['CJK authors', 'Stories', ['村上春樹'], 'Stories', ['川端康成']],
    ['Cyrillic authors', 'Stories', ['Чехов'], 'Stories', ['Бунин']],
    ['subtitles', 'Mistborn: The Final Empire', ['B S'], 'Mistborn: Secret History', ['B S']],
    ['authors with no letters', 'Stories', ['???'], 'Stories', ['!!!']],
  ])('keeps %s apart', async (_name, title, authors, otherTitle, otherAuthors) => {
    expect(await found({ title, authors }, { title: otherTitle, authors: otherAuthors })).toBe(false);
  });

  it('matches the same full title and author, ignoring Latin accents and initials', async () => {
    expect(
      await found(
        { title: 'Les Misérables', authors: ['Hugo, Victor'] },
        { title: 'Les Miserables', authors: ['Victor Hugo'] },
      ),
    ).toBe(true);
    expect(
      await found(
        { title: '三体 2', authors: ['刘慈欣'] },
        { title: '三体 2', authors: ['刘慈欣'] },
      ),
    ).toBe(true);
  });

  it.each([
    ['the request', 'The Hobbit: or There and Back Again', 'The Hobbit'],
    ['the target', 'The Hobbit', 'The Hobbit: or There and Back Again'],
  ])('matches across a subtitle only %s carries, for the same author', async (_name, title, other) => {
    const authors = ['J. R. R. Tolkien'];
    expect(await found({ title, authors }, { title: other, authors })).toBe(true);
    expect(await found({ title, authors }, { title: other, authors: ['Other'] })).toBe(false);
    expect(await found({ title, authors }, { title: other })).toBe(false);
    expect(await found({ title, authors: [] }, { title: other, authors })).toBe(false);
  });

  it.each([
    ['another subtitle', 'Mistborn: The Final Empire', 'B S', 'Mistborn: Secret History', 'B S', 2],
    ['another author', 'Collected Stories', 'Ann', 'Collected Stories', 'Bob', 2],
    ['another non-Latin title', '三体 2', '刘慈欣', '流浪地球 2', '刘慈欣', 2],
    ['the same work without its subtitle', 'Dune: Deluxe', 'F H', 'Dune', 'F H', 1],
    ['the same title and author', 'Dune', 'F H', 'dune', 'F H', 1],
  ])('duplicate check: %s', (_name, first, firstAuthor, second, secondAuthor, rows) => {
    const db = openDatabase(':memory:');
    try {
      const viewer = user(db);
      request(db, viewer, { title: first, authors: [firstAuthor] });
      request(db, viewer, { title: second, authors: [secondAuthor] });
      expect(listOpenBookRequestsForUser(db, viewer, 'ebook')).toHaveLength(rows);
    } finally {
      db.close();
    }
  });

  it('accepts any author only when the target names none', async () => {
    const row = { title: 'Stories', authors: ['村上春樹'] };
    expect(await found(row, { title: 'Stories' })).toBe(true);
    expect(await found(row, { title: 'Stories', authors: ['***'] })).toBe(false);
  });

  it('keeps marks that distinguish letters outside Latin and Greek', () => {
    expect(requestMatchKey('がき')).not.toBe(requestMatchKey('かき'));
    expect(requestMatchKey('мой')).not.toBe(requestMatchKey('мои'));
    expect(requestMatchAuthorKey(['Tolkien, J. R. R.'])).toBe(requestMatchAuthorKey(['JRR Tolkien']));
  });
});
