import type Database from 'better-sqlite3';
import type { SaveItemRequest, SavedItem } from '@homelobby/shared';
import {
  deleteSavedItem,
  isSaved as dbIsSaved,
  listSavedItems,
  upsertSavedItem,
} from '../../db/savedItems.js';
import { recordActivityEvent } from '../../db/activityEvents.js';

export class UnknownCollectKindError extends Error {
  readonly kind: string;

  constructor(kind: string) {
    super(`Unknown collect kind: ${kind}`);
    this.name = 'UnknownCollectKindError';
    this.kind = kind;
  }
}

export class InvalidCollectItemIdError extends Error {
  readonly kind: string;
  readonly itemId: string;

  constructor(kind: string, itemId: string) {
    super(`Invalid saved item id for kind ${kind}: expected <sourceId>:<id>`);
    this.name = 'InvalidCollectItemIdError';
    this.kind = kind;
    this.itemId = itemId;
  }
}

/**
 * Saved item ids for multi-source media kinds are source-qualified:
 * `<sourceId>:<seriesId>` for `comic` and `<sourceId>:<podcastId>` for `podcast`.
 */
const SOURCE_QUALIFIED_KINDS = new Set(['comic', 'podcast']);
const SOURCE_QUALIFIED_ID = /^([a-z][a-z0-9-]{0,39}):([A-Za-z0-9_-]{1,128})$/;

export interface CollectServiceOptions {
  readonly db: Database.Database;
  readonly kinds: readonly string[];
  /** Receives non-fatal failures; Fastify's logger satisfies it. */
  readonly log?: { warn(obj: object, msg: string): void };
}

export interface CollectService {
  kinds(): string[];
  listSaved(userId: number): SavedItem[];
  save(userId: number, input: SaveItemRequest): SavedItem;
  unsave(userId: number, kind: string, itemId: string): boolean;
  isSaved(userId: number, kind: string, itemId: string): boolean;
}

export function createCollectService(options: CollectServiceOptions): CollectService {
  const allowedKinds = new Set(options.kinds);

  /** Records the save in the activity events. Never fails the save. */
  function recordSaved(userId: number, input: SaveItemRequest): void {
    try {
      recordActivityEvent(options.db, {
        userId,
        kind: 'saved',
        serviceSlug: 'homelobby',
        mediaType: input.kind,
        itemId: `${input.kind}:${input.itemId}`,
        title: input.title,
        subtitle: input.authors.join(', ') || null,
      });
    } catch (err) {
      options.log?.warn(
        { userId, err: err instanceof Error ? err.message : 'Unknown error' },
        'Saved item activity event failed',
      );
    }
  }

  return {
    kinds(): string[] {
      return [...allowedKinds].sort();
    },

    listSaved(userId: number): SavedItem[] {
      return listSavedItems(options.db, userId);
    },

    save(userId: number, input: SaveItemRequest): SavedItem {
      if (!allowedKinds.has(input.kind)) {
        throw new UnknownCollectKindError(input.kind);
      }
      if (SOURCE_QUALIFIED_KINDS.has(input.kind) && !SOURCE_QUALIFIED_ID.test(input.itemId)) {
        throw new InvalidCollectItemIdError(input.kind, input.itemId);
      }
      const saved = upsertSavedItem(options.db, userId, input);
      recordSaved(userId, input);
      return saved;
    },

    unsave(userId: number, kind: string, itemId: string): boolean {
      return deleteSavedItem(options.db, userId, kind, itemId);
    },

    isSaved(userId: number, kind: string, itemId: string): boolean {
      return dbIsSaved(options.db, userId, kind, itemId);
    },
  };
}
