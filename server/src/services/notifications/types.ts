import type { NotificationChannelPrefKey, UserPreferences } from '@homelobby/shared';

/** Minimal structured logger; Fastify's logger satisfies it. */
export interface NotificationLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/** What an integration hands to `notify`. */
export interface NotificationInput {
  readonly source: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly link?: string | null;
  /** Same (user, source, dedupeKey) is delivered at most once. */
  readonly dedupeKey?: string | null;
}

export interface StoredNotification {
  readonly id: number;
  readonly userId: number;
  readonly source: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly link: string | null;
  readonly dedupeKey: string | null;
  readonly createdAt: string;
  readonly readAt: string | null;
}

export interface NotificationSourceDefinition {
  /** Lowercase slug: `[a-z][a-z0-9_]*`. */
  readonly source: string;
  readonly label: string;
  /** Whether users receive email for this source until they choose otherwise. */
  readonly emailByDefault: boolean;
  /**
   * Features this source belongs to. The account page lists the source only while one of them is
   * available (configured and on). Absent means always listed. Delivery is not affected.
   */
  readonly featureIds?: readonly string[];
  /** Only admins receive it; the account page lists it only for admins. Delivery is not affected. */
  readonly adminOnly?: boolean;
}

export interface NotificationSourceRegistry {
  register(def: NotificationSourceDefinition): void;
  list(): readonly NotificationSourceDefinition[];
  get(source: string): NotificationSourceDefinition | undefined;
}

export interface NotificationRecipient {
  readonly id: number;
  /** Never logged. */
  readonly email: string | null;
}

/** The per-channel preference maps a channel may read. */
export type ChannelPreferences = Pick<UserPreferences, 'notificationEmail'> &
  Partial<Pick<UserPreferences, 'notificationWebhook' | 'notificationApprise' | 'appriseTags'>>;

export interface ChannelContext {
  readonly recipient: NotificationRecipient;
  readonly source: NotificationSourceDefinition;
  readonly prefs: ChannelPreferences;
}

/**
 * An extra delivery channel beyond the in-app inbox (which is always written
 * first). Register another channel (push, webhook) to fan out without touching
 * the service, sources or routes.
 */
export interface NotificationChannel {
  readonly id: string;
  /** Human label for the settings UI. Channels without UI metadata are not listed there. */
  readonly label?: string;
  /** Preference field holding this channel's per-source toggles. */
  readonly preferenceKey?: NotificationChannelPrefKey;
  /** The user's effective toggle for a source (override, else default). */
  resolvePreference?(prefs: ChannelPreferences, source: NotificationSourceDefinition): boolean;
  /** Whether the channel can deliver at all right now (e.g. SMTP configured). */
  isAvailable(): boolean;
  /** Whether this recipient wants this source on this channel. */
  isEnabled(ctx: ChannelContext): boolean;
  deliver(ctx: ChannelContext, notification: StoredNotification): Promise<void>;
}

export interface NotificationChannelRegistry {
  register(channel: NotificationChannel): void;
  list(): readonly NotificationChannel[];
  get(id: string): NotificationChannel | undefined;
}

export interface NotificationService {
  readonly sources: NotificationSourceRegistry;
  readonly channels: readonly NotificationChannel[];
  /**
   * Stores the notification in-app (no-op on duplicate dedupe key), then fans
   * out to channels. Channel failures are logged, never thrown. Unknown source
   * throws. Resolves to true when a new notification was created.
   */
  notify(userId: number, input: NotificationInput): Promise<boolean>;
}

export type NotifyFn = NotificationService['notify'];

export interface WatcherContext {
  readonly notify: NotifyFn;
  readonly logger: NotificationLogger;
}

/** Polls an integration for state changes and calls `ctx.notify` for each. */
export interface AvailabilityWatcher {
  readonly id: string;
  readonly intervalMs: number;
  run(ctx: WatcherContext): Promise<void>;
}

export interface WatcherRegistry {
  register(watcher: AvailabilityWatcher): void;
  list(): readonly AvailabilityWatcher[];
}
