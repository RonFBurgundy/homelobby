import type Database from 'better-sqlite3';
import { insertNotification } from './store.js';
import type {
  ChannelPreferences,
  NotificationChannel,
  NotificationInput,
  NotificationLogger,
  NotificationRecipient,
  NotificationService,
  NotificationSourceRegistry,
} from './types.js';

export interface CreateNotificationServiceOptions {
  readonly db: Database.Database;
  readonly sources: NotificationSourceRegistry;
  /** Delivery channels beyond the in-app inbox, which is always written first. */
  readonly channels: readonly NotificationChannel[] | (() => readonly NotificationChannel[]);
  readonly prefs: (userId: number) => ChannelPreferences;
  readonly logger: NotificationLogger;
}

export function createNotificationService(
  options: CreateNotificationServiceOptions,
): NotificationService {
  const { db, sources, channels, prefs, logger } = options;
  const listChannels = typeof channels === 'function' ? channels : (): readonly NotificationChannel[] => channels;

  function loadRecipient(userId: number): NotificationRecipient | null {
    const row = db
      .prepare<[number], { id: number; email: string | null }>(
        'SELECT id, email FROM users WHERE id = ?',
      )
      .get(userId);
    return row ? { id: row.id, email: row.email } : null;
  }

  return {
    sources,
    get channels(): readonly NotificationChannel[] {
      return listChannels();
    },
    async notify(userId: number, input: NotificationInput): Promise<boolean> {
      const source = sources.get(input.source);
      if (!source) {
        throw new Error(`Unknown notification source: "${input.source}"`);
      }
      const stored = insertNotification(db, userId, input);
      if (!stored) {
        return false;
      }

      const recipient = loadRecipient(userId);
      if (!recipient) {
        return true;
      }
      for (const channel of listChannels()) {
        try {
          if (!channel.isAvailable()) continue;
          const ctx = { recipient, source, prefs: prefs(userId) };
          if (!channel.isEnabled(ctx)) continue;
          await channel.deliver(ctx, stored);
        } catch (err) {
          logger.warn(
            {
              channel: channel.id,
              userId,
              source: input.source,
              err: err instanceof Error ? err.message : 'unknown error',
            },
            'Notification channel delivery failed',
          );
        }
      }
      return true;
    },
  };
}
