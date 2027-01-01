import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { AuthUser } from '@homelobby/shared';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  ACTIVITY_EVENT_DEDUPE_MS,
  ACTIVITY_EVENT_RETENTION_DAYS,
  listActivityEventsForUser,
  recordActivityEvent,
} from '../db/activityEvents.js';
import { createLocalActivitySource } from '../services/activity/index.js';

function makeAuthUser(id: number, username: string): AuthUser {
  return {
    id,
    plexUserId: `plex-${username}`,
    authProvider: 'plex',
    username,
    email: `${username}@example.com`,
    thumb: null,
    role: 'user',
    subject: null,
  };
}

describe('activityEvents store and local source', () => {
  let db: Database.Database | null = null;

  afterEach(() => {
    db?.close();
    db = null;
  });

  function setupDb(): { db: Database.Database; user1Id: number; user2Id: number } {
    db = openDatabase(':memory:');
    const user1 = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const user2 = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });
    return { db, user1Id: user1.id, user2Id: user2.id };
  }

  it('records an event and lists it newest first', () => {
    const { db: testDb, user1Id } = setupDb();
    const t1 = new Date('2026-01-01T10:00:00.000Z');
    const t2 = new Date('2026-01-01T10:05:00.000Z');

    const first = recordActivityEvent(testDb, {
      userId: user1Id,
      kind: 'downloaded',
      serviceSlug: 'audiobookshelf',
      mediaType: 'audiobook',
      itemId: 'ab-1',
      title: 'First Book',
      subtitle: 'Author A',
      detail: 'M4B',
      now: t1,
    });
    const second = recordActivityEvent(testDb, {
      userId: user1Id,
      kind: 'downloaded',
      serviceSlug: 'komga',
      mediaType: 'comic',
      itemId: 'comic-1',
      title: 'Second Comic',
      now: t2,
    });

    expect(first).toBe(true);
    expect(second).toBe(true);

    const rows = listActivityEventsForUser(testDb, user1Id, 10);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: 'Second Comic',
      service_slug: 'komga',
      media_type: 'comic',
      occurred_at: t2.toISOString(),
    });
    expect(rows[1]).toMatchObject({
      title: 'First Book',
      service_slug: 'audiobookshelf',
      media_type: 'audiobook',
      subtitle: 'Author A',
      detail: 'M4B',
      occurred_at: t1.toISOString(),
    });
  });

  it('dedupes the same item within 10 minutes but records it again after', () => {
    const { db: testDb, user1Id } = setupDb();
    const t0 = new Date('2026-01-01T12:00:00.000Z');
    const withinWindow = new Date(t0.getTime() + ACTIVITY_EVENT_DEDUPE_MS - 1_000);
    const afterWindow = new Date(t0.getTime() + ACTIVITY_EVENT_DEDUPE_MS + 1_000);

    expect(
      recordActivityEvent(testDb, {
        userId: user1Id,
        kind: 'downloaded',
        serviceSlug: 'audiobookshelf',
        mediaType: 'audiobook',
        itemId: 'ab-42',
        title: 'Dune',
        now: t0,
      }),
    ).toBe(true);

    expect(
      recordActivityEvent(testDb, {
        userId: user1Id,
        kind: 'downloaded',
        serviceSlug: 'audiobookshelf',
        mediaType: 'audiobook',
        itemId: 'ab-42',
        title: 'Dune',
        now: withinWindow,
      }),
    ).toBe(false);

    expect(
      recordActivityEvent(testDb, {
        userId: user1Id,
        kind: 'downloaded',
        serviceSlug: 'audiobookshelf',
        mediaType: 'audiobook',
        itemId: 'ab-42',
        title: 'Dune',
        now: afterWindow,
      }),
    ).toBe(true);

    const rows = listActivityEventsForUser(testDb, user1Id, 10);
    expect(rows).toHaveLength(2);
  });

  it('prunes events older than the retention window', () => {
    const { db: testDb, user1Id } = setupDb();
    const now = new Date('2026-06-01T00:00:00.000Z');
    const expired = new Date(
      now.getTime() - (ACTIVITY_EVENT_RETENTION_DAYS + 1) * 86_400_000,
    );

    recordActivityEvent(testDb, {
      userId: user1Id,
      kind: 'downloaded',
      serviceSlug: 'audiobookshelf',
      mediaType: 'audiobook',
      itemId: 'old-item',
      title: 'Old Audiobook',
      now: expired,
    });

    recordActivityEvent(testDb, {
      userId: user1Id,
      kind: 'downloaded',
      serviceSlug: 'audiobookshelf',
      mediaType: 'audiobook',
      itemId: 'new-item',
      title: 'New Audiobook',
      now,
    });

    const rows = listActivityEventsForUser(testDb, user1Id, 10);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.item_id).toBe('new-item');
  });

  it('clamps long titles and falls back to Untitled', () => {
    const { db: testDb, user1Id } = setupDb();
    const longText = 'A'.repeat(300);

    recordActivityEvent(testDb, {
      userId: user1Id,
      kind: 'downloaded',
      serviceSlug: 'komga',
      mediaType: 'comic',
      itemId: 'c-1',
      title: longText,
      subtitle: longText,
      detail: longText,
      now: new Date('2026-01-01T00:00:00.000Z'),
    });

    recordActivityEvent(testDb, {
      userId: user1Id,
      kind: 'downloaded',
      serviceSlug: 'komga',
      mediaType: 'comic',
      itemId: 'c-2',
      title: '   ',
      now: new Date('2026-01-01T00:01:00.000Z'),
    });

    const rows = listActivityEventsForUser(testDb, user1Id, 10);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.title).toBe('Untitled');
    expect(rows[1]?.title).toHaveLength(240);
    expect(rows[1]?.subtitle).toHaveLength(240);
    expect(rows[1]?.detail).toHaveLength(240);
  });

  it('the local activity source returns audiobook download events with their service slug, only for that user', async () => {
    const { db: testDb, user1Id, user2Id } = setupDb();

    recordActivityEvent(testDb, {
      userId: user1Id,
      kind: 'downloaded',
      serviceSlug: 'audiobookshelf',
      mediaType: 'audiobook',
      itemId: 'ab-100',
      title: 'Project Hail Mary',
      subtitle: 'Andy Weir',
      detail: 'MP3',
      now: new Date('2026-01-02T10:00:00.000Z'),
    });

    recordActivityEvent(testDb, {
      userId: user2Id,
      kind: 'downloaded',
      serviceSlug: 'audiobookshelf',
      mediaType: 'audiobook',
      itemId: 'ab-200',
      title: 'Other User Book',
      now: new Date('2026-01-02T10:05:00.000Z'),
    });

    const source = createLocalActivitySource({ db: testDb });
    const items = await source.list(makeAuthUser(user1Id, 'alice'), { limit: 20 });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'downloaded',
      serviceSlug: 'audiobookshelf',
      mediaType: 'audiobook',
      title: 'Project Hail Mary',
      subtitle: 'Andy Weir',
      detail: 'MP3',
    });
    expect(items[0]?.id).toMatch(/^event:\d+$/);
  });
});
