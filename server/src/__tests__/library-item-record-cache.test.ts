import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { openDatabase, runMigrations, runMigrationsUpTo } from '../db/index.js';
import {
  createLibraryIndexService,
  createLibraryTitleSourceRegistry,
  type LibraryTitle,
  type LibraryTitleSource,
} from '../services/libraryIndex/index.js';
import { MAX_RECORD_BYTES } from '../services/libraryIndex/store.js';

function makeSource(id: string, format: string, getTitles: () => LibraryTitle[]): LibraryTitleSource {
  return {
    id,
    format,
    isConfigured: () => true,
    async *listAllTitles() {
      for (const t of getTitles()) yield t;
    },
  };
}

const book = (id: number, title: string) => ({
  id,
  title,
  authors: ['A'],
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
});

describe('library item record cache', () => {
  let db: Database.Database | undefined;
  afterEach(() => {
    db?.close();
    db = undefined;
  });

  function setup(getTitles: () => LibraryTitle[], sourceId = 'calibre-web') {
    db = openDatabase(':memory:');
    const warn = vi.fn();
    const sources = createLibraryTitleSourceRegistry([makeSource(sourceId, 'ebook', getTitles)]);
    const service = createLibraryIndexService({ db, sources, logger: { info: vi.fn(), warn } });
    return { db, service, warn };
  }

  it('stores records on rebuild and drops them when the item leaves the source', async () => {
    let titles: LibraryTitle[] = [
      { externalId: '1', title: 'One', authors: ['A'], record: book(1, 'One') },
      { externalId: '2', title: 'Two', authors: ['A'], record: book(2, 'Two') },
    ];
    const { service } = setup(() => titles);
    await service.refresh();
    expect(service.recordFor('calibre-web', '1')).toEqual(book(1, 'One'));
    expect(service.recordFor('calibre-web', '2')).toEqual(book(2, 'Two'));
    expect(service.recordFor('calibre-web', '3')).toBeNull();

    titles = [titles[0] as LibraryTitle];
    await service.refresh();
    expect(service.recordFor('calibre-web', '1')).toEqual(book(1, 'One'));
    expect(service.recordFor('calibre-web', '2')).toBeNull();
  });

  it('skips oversize records and logs the count once', async () => {
    const huge = { id: 2, title: 'Huge', blob: 'x'.repeat(MAX_RECORD_BYTES + 1) };
    const { service, warn } = setup(() => [
      { externalId: '1', title: 'One', authors: ['A'], record: book(1, 'One') },
      { externalId: '2', title: 'Huge', authors: ['A'], record: huge },
    ]);
    await service.refresh();
    expect(service.recordFor('calibre-web', '1')).not.toBeNull();
    expect(service.recordFor('calibre-web', '2')).toBeNull();
    const skipped = warn.mock.calls.filter(([obj]) => (obj as { skipped?: number }).skipped === 1);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.[0]).toMatchObject({ source: 'calibre-web', skipped: 1 });
  });

  it('returns null and warns for a corrupt stored row', async () => {
    const { service, warn, db: handle } = setup(() => [
      { externalId: '1', title: 'One', authors: ['A'], record: book(1, 'One') },
    ]);
    await service.refresh();
    handle
      .prepare('UPDATE library_item_records SET record = ? WHERE source_id = ? AND external_id = ?')
      .run('{not json', 'calibre-web', '1');
    expect(service.recordFor('calibre-web', '1')).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'calibre-web', externalId: '1' }),
      expect.any(String),
    );
  });

  it('clears records when the source becomes unconfigured', async () => {
    let configured = true;
    db = openDatabase(':memory:');
    const src: LibraryTitleSource = {
      ...makeSource('calibre-web', 'ebook', () => [
        { externalId: '1', title: 'One', authors: ['A'], record: book(1, 'One') },
      ]),
      isConfigured: () => configured,
    };
    const service = createLibraryIndexService({
      db,
      sources: createLibraryTitleSourceRegistry([src]),
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    await service.refresh();
    expect(service.recordFor('calibre-web', '1')).not.toBeNull();
    configured = false;
    await service.refresh();
    expect(service.recordFor('calibre-web', '1')).toBeNull();
  });

  it('keeps records of a second, fake source separate', async () => {
    const { service } = setup(
      () => [{ externalId: '9', title: 'Issue', authors: ['X'], record: { issue: 9 } }],
      'fake-comics',
    );
    await service.refresh();
    expect(service.recordFor('fake-comics', '9')).toEqual({ issue: 9 });
    expect(service.recordFor('calibre-web', '9')).toBeNull();
  });

  it('migration 34 creates the table on a database at version 33', () => {
    db = new Database(':memory:');
    runMigrationsUpTo(db, 33);
    const has = () =>
      db
        ?.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'library_item_records'")
        .get();
    expect(has()).toBeUndefined();
    runMigrations(db);
    expect(has()).toBeDefined();
  });
});
