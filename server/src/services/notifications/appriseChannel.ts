import type { UserRole } from '@homelobby/shared';
import { absoluteLink } from './channels.js';
import type { AppriseClient } from './appriseClient.js';
import type { ChannelContext, NotificationChannel, StoredNotification } from './types.js';

export interface AppriseTagPolicy {
  /** Tags every user may pick. */
  readonly userTags: readonly string[];
  /** Tags only administrators may pick (ops alerts and the like). */
  readonly adminTags: readonly string[];
}

/** The tags a user of this role may select or receive, in a stable order. */
export function allowedAppriseTags(policy: AppriseTagPolicy, role: UserRole): readonly string[] {
  return role === 'admin'
    ? [...new Set([...policy.userTags, ...policy.adminTags])]
    : policy.userTags.filter((t) => !policy.adminTags.includes(t));
}

export interface AppriseChannelOptions {
  readonly client: AppriseClient;
  readonly policy: AppriseTagPolicy;
  /** Current role of a user, read at delivery time so a demoted admin loses admin-only tags. */
  readonly roleOf: (userId: number) => UserRole | null;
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

/** The user's saved tags that they are still allowed to use. */
function effectiveTags(options: AppriseChannelOptions, ctx: ChannelContext): readonly string[] {
  const role = options.roleOf(ctx.recipient.id);
  if (role === null) return [];
  const allowed = new Set(allowedAppriseTags(options.policy, role));
  return (ctx.prefs.appriseTags ?? []).filter((t) => allowed.has(t));
}

export function createAppriseChannel(options: AppriseChannelOptions): NotificationChannel {
  const origin = usableOrigin(options.appOrigin);
  return {
    id: 'apprise',
    label: 'Apprise',
    preferenceKey: 'notificationApprise',
    resolvePreference: (prefs, def) => prefs.notificationApprise?.[def.source] === true,
    isAvailable: () => options.client.isConfigured,
    isEnabled: (ctx) =>
      ctx.prefs.notificationApprise?.[ctx.source.source] === true &&
      effectiveTags(options, ctx).length > 0,
    async deliver(ctx: ChannelContext, notification: StoredNotification): Promise<void> {
      const tags = effectiveTags(options, ctx);
      if (tags.length === 0) return;
      const link = absoluteLink(notification.link, origin);
      await options.client.notify({
        title: notification.title,
        body: link ? `${notification.body}\n\n${link}` : notification.body,
        tags,
      });
    },
  };
}
