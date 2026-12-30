import type Database from 'better-sqlite3';
import { listIdentities } from '../identity/store.js';
import type { OnboardingService } from '../onboarding/service.js';
import type { SetupSource, SetupSourceItem } from './types.js';

interface CountAndLatestRow {
  readonly count: number;
  readonly latest_at: string | null;
}

interface TotpEnabledRow {
  readonly enabled_at: string;
}

export interface CreateOnboardingSetupSourceOptions {
  readonly onboarding: Pick<OnboardingService, 'statusFor'>;
}

export function createOnboardingSetupSource({
  onboarding,
}: CreateOnboardingSetupSourceOptions): SetupSource {
  return {
    id: 'onboarding',
    isConfigured: () => true,
    async list(user): Promise<SetupSourceItem[]> {
      const items = await onboarding.statusFor(user);
      return items.map((item) => ({
        id: `onboarding:${item.id}`,
        serviceSlug: item.serviceSlug,
        label: item.title,
        state: item.state,
        detail: null,
        at: item.at,
      }));
    },
  };
}

export interface CreateLinkedAccountsSetupSourceOptions {
  readonly db: Database.Database;
}

export function createLinkedAccountsSetupSource({
  db,
}: CreateLinkedAccountsSetupSourceOptions): SetupSource {
  return {
    id: 'linked-accounts',
    isConfigured: () => true,
    async list(user): Promise<SetupSourceItem[]> {
      const identities = listIdentities(db, user.id);
      return identities.map((identity) => ({
        id: `link:${identity.integration}`,
        serviceSlug: identity.integration,
        label: 'Account linked',
        state: 'done',
        detail: identity.username ?? null,
        at: identity.updatedAt,
      }));
    },
  };
}

export interface CreateLocalSetupSourceOptions {
  readonly db: Database.Database;
}

export function createLocalSetupSource({ db }: CreateLocalSetupSourceOptions): SetupSource {
  const countEreaders = db.prepare<[number], CountAndLatestRow>(
    `SELECT COUNT(*) AS count, MAX(created_at) AS latest_at
     FROM user_ereader_devices
     WHERE user_id = ?`,
  );
  const countWebhooks = db.prepare<[number], CountAndLatestRow>(
    `SELECT COUNT(*) AS count, MAX(created_at) AS latest_at
     FROM user_webhooks
     WHERE user_id = ?`,
  );
  const getTotp = db.prepare<[number], TotpEnabledRow>(
    `SELECT enabled_at
     FROM user_totp
     WHERE user_id = ? AND enabled_at IS NOT NULL`,
  );

  return {
    id: 'homelobby',
    isConfigured: () => true,
    async list(user): Promise<SetupSourceItem[]> {
      const items: SetupSourceItem[] = [];

      const ereader = countEreaders.get(user.id);
      const ereaderCount = ereader?.count ?? 0;
      if (ereaderCount > 0) {
        items.push({
          id: 'local:ereader',
          serviceSlug: 'homelobby',
          label: 'E-reader added',
          state: 'done',
          detail: `${ereaderCount} ${ereaderCount === 1 ? 'device' : 'devices'}`,
          at: ereader?.latest_at ?? null,
        });
      } else {
        items.push({
          id: 'local:ereader',
          serviceSlug: 'homelobby',
          label: 'E-reader added',
          state: 'todo',
          detail: null,
          at: null,
        });
      }

      const webhooks = countWebhooks.get(user.id);
      const webhookCount = webhooks?.count ?? 0;
      if (webhookCount > 0) {
        items.push({
          id: 'local:webhook',
          serviceSlug: 'homelobby',
          label: 'Notifications webhook',
          state: 'done',
          detail: `${webhookCount} ${webhookCount === 1 ? 'webhook' : 'webhooks'}`,
          at: webhooks?.latest_at ?? null,
        });
      }

      const totp = getTotp.get(user.id);
      if (totp !== undefined) {
        items.push({
          id: 'local:totp',
          serviceSlug: 'homelobby',
          label: 'Authenticator app',
          state: 'done',
          detail: null,
          at: totp.enabled_at,
        });
      } else {
        items.push({
          id: 'local:totp',
          serviceSlug: 'homelobby',
          label: 'Authenticator app',
          state: 'todo',
          detail: null,
          at: null,
        });
      }

      return items;
    },
  };
}
