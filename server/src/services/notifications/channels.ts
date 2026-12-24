import type { SmtpMailer } from '../smtpClient.js';
import { resolveEmailPreference } from './sources.js';
import type {
  ChannelContext,
  NotificationChannel,
  NotificationSourceDefinition,
  StoredNotification,
} from './types.js';

export interface EmailChannelOptions {
  readonly mailer: SmtpMailer;
  /** Public origin used to turn in-app links like `#/books` into absolute URLs. */
  readonly appOrigin?: string;
  /** A getter lets the name change at runtime; it is read at delivery time. */
  readonly appName?: string | (() => string);
  /** Admin default for a source; applies only where the user made no choice. */
  readonly emailDefaultFor?: (def: NotificationSourceDefinition) => boolean;
}

export function absoluteLink(link: string | null, origin: string | undefined): string | null {
  if (link === null) return null;
  if (/^https?:\/\//i.test(link)) return link;
  if (!origin) return null;
  const base = origin.replace(/\/+$/, '');
  return link.startsWith('#') || link.startsWith('/') ? `${base}/${link.replace(/^\//, '')}` : null;
}

export function createEmailChannel(options: EmailChannelOptions): NotificationChannel {
  const appName = (): string =>
    typeof options.appName === 'function' ? options.appName() : (options.appName ?? 'Home Lobby');
  return {
    id: 'email',
    label: 'Email',
    preferenceKey: 'notificationEmail',
    resolvePreference: (prefs, def) => resolveEmailPreference(prefs, def, options.emailDefaultFor),
    isAvailable: () => options.mailer.isConfigured,
    isEnabled: (ctx: ChannelContext) =>
      ctx.recipient.email !== null &&
      ctx.recipient.email.trim().length > 0 &&
      resolveEmailPreference(ctx.prefs, ctx.source, options.emailDefaultFor),
    async deliver(ctx: ChannelContext, notification: StoredNotification): Promise<void> {
      const to = ctx.recipient.email;
      if (to === null) {
        return;
      }
      const link = absoluteLink(notification.link, options.appOrigin);
      const lines = [notification.body];
      if (link) {
        lines.push('', link);
      }
      lines.push('', `You can turn these emails off in ${appName()} settings.`);
      await options.mailer.sendText({
        to,
        subject: notification.title,
        text: lines.join('\n'),
      });
    },
  };
}

/**
 * Wraps a channel so delivery is a logged no-op. Used by read-only development copies, which hold
 * real credentials and must never message anyone, even if some code path asks for a delivery.
 */
export function suppressDelivery(
  channel: NotificationChannel,
  logger: { debug: (obj: Record<string, unknown>, msg: string) => void },
): NotificationChannel {
  return {
    ...channel,
    async deliver(_ctx: ChannelContext, notification: StoredNotification): Promise<void> {
      logger.debug(
        { channel: channel.id, source: notification.source },
        'READ_ONLY: notification delivery suppressed',
      );
    },
  };
}
