import { absoluteLink } from './channels.js';
import type { ChannelContext, NotificationChannel, StoredNotification } from './types.js';
import type { WebhookService } from './webhookService.js';

export interface WebhookChannelOptions {
  readonly service: WebhookService;
  /** Public origin used to turn in-app links like `#/books` into absolute URLs. */
  readonly appOrigin?: string;
}

/** A localhost origin cannot be opened from the user's phone, so such links are dropped. */
function usableOrigin(origin: string | undefined): string | undefined {
  if (!origin) return undefined;
  try {
    const host = new URL(origin).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' ? undefined : origin;
  } catch {
    return undefined;
  }
}

export function createWebhookChannel(options: WebhookChannelOptions): NotificationChannel {
  const { service } = options;
  const origin = usableOrigin(options.appOrigin);
  return {
    id: 'webhook',
    label: 'Webhook',
    preferenceKey: 'notificationWebhook',
    resolvePreference: (prefs, def) => prefs.notificationWebhook?.[def.source] === true,
    isAvailable: () => service.enabled,
    isEnabled: (ctx: ChannelContext) =>
      ctx.prefs.notificationWebhook?.[ctx.source.source] === true &&
      service.hasActive(ctx.recipient.id),
    async deliver(ctx: ChannelContext, notification: StoredNotification): Promise<void> {
      await service.deliver(ctx.recipient.id, {
        source: notification.source,
        kind: notification.kind,
        title: notification.title,
        body: notification.body,
        link: absoluteLink(notification.link, origin),
        createdAt: notification.createdAt,
      });
    },
  };
}
