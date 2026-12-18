import type { SmtpMailer } from '../smtpClient.js';
import { resolveEmailPreference } from './sources.js';
import type { ChannelContext, NotificationChannel, StoredNotification } from './types.js';

export interface EmailChannelOptions {
  readonly mailer: SmtpMailer;
  /** Public origin used to turn in-app links like `#/books` into absolute URLs. */
  readonly appOrigin?: string;
  readonly appName?: string;
}

export function absoluteLink(link: string | null, origin: string | undefined): string | null {
  if (link === null) return null;
  if (/^https?:\/\//i.test(link)) return link;
  if (!origin) return null;
  const base = origin.replace(/\/+$/, '');
  return link.startsWith('#') || link.startsWith('/') ? `${base}/${link.replace(/^\//, '')}` : null;
}

export function createEmailChannel(options: EmailChannelOptions): NotificationChannel {
  return {
    id: 'email',
    label: 'Email',
    preferenceKey: 'notificationEmail',
    resolvePreference: (prefs, def) => resolveEmailPreference(prefs, def),
    isAvailable: () => options.mailer.isConfigured,
    isEnabled: (ctx: ChannelContext) =>
      ctx.recipient.email !== null &&
      ctx.recipient.email.trim().length > 0 &&
      resolveEmailPreference(ctx.prefs, ctx.source),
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
      lines.push('', `You can turn these emails off in ${options.appName ?? 'Home Lobby'} settings.`);
      await options.mailer.sendText({
        to,
        subject: notification.title,
        text: lines.join('\n'),
      });
    },
  };
}
