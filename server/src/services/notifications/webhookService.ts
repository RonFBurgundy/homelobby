import type Database from 'better-sqlite3';
import {
  MAX_WEBHOOKS_PER_USER,
  type CreateUserWebhookRequest,
  type UserWebhookItem,
  type UserWebhookTestResponse,
  type WebhookFormat,
} from '@homelobby/shared';
import {
  PublicAddressError,
  WebhookSendError,
  postToPublicUrl,
  resolvePublicAddress,
  validatePublicWebhookUrl,
  type LookupAllFn,
  type WebhookTransport,
} from '../../security/publicUrl.js';
import { openSecret, sealSecret } from '../../security/secretBox.js';
import { insertNotification } from './store.js';
import { formatWebhookRequest, type WebhookPayload } from './webhookFormat.js';
import type { NotificationLogger } from './types.js';

export const WEBHOOK_DISABLE_AFTER_FAILURES = 5;
const WEBHOOK_URL_PURPOSE = 'user-webhook-url';

interface WebhookRow {
  readonly id: number;
  readonly user_id: number;
  readonly label: string;
  readonly format: WebhookFormat;
  readonly url: string;
  readonly created_at: string;
  readonly last_status: string | null;
  readonly last_error_at: string | null;
  readonly failure_count: number;
  readonly disabled_at: string | null;
}

const COLUMNS =
  'id, user_id, label, format, url, created_at, last_status, last_error_at, failure_count, disabled_at';

const SAFE_PATH_SEGMENTS = new Set(['api', 'webhooks', 'services', 'v1', 'v2', 'v3', 'v10']);

/** `host/api/webhooks/…abcd`: well-known literal segments kept, the secret hidden. */
export function maskWebhookTarget(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return 'invalid URL';
  }
  const kept: string[] = [];
  for (const segment of url.pathname.split('/').filter((s) => s.length > 0)) {
    if (!SAFE_PATH_SEGMENTS.has(segment) || kept.length >= 3) break;
    kept.push(segment);
  }
  const tail = `${url.pathname}${url.search}`.replace(/\/+$/, '');
  const prefix = kept.length > 0 ? `/${kept.join('/')}` : '';
  const hidden = tail.length - prefix.length - 1; // chars after the slash that follows the prefix
  // Reveal the last 4 characters only when the hidden part is long enough that they are not most of it.
  const suffix = hidden > 12 ? `/\u2026${tail.slice(-4)}` : tail.length > 1 ? '/\u2026' : '';
  return `${url.hostname}${prefix}${suffix}`;
}

function toItem(row: WebhookRow, plainUrl: string | null): UserWebhookItem {
  return {
    id: row.id,
    label: row.label,
    format: row.format,
    target: plainUrl !== null ? maskWebhookTarget(plainUrl) : 'unavailable',
    lastStatus: row.last_status,
    lastErrorAt: row.last_error_at,
    disabled: row.disabled_at !== null || plainUrl === null,
    createdAt: row.created_at,
  };
}

export class WebhookRequestError extends Error {
  constructor(
    message: string,
    readonly httpStatus: 400 | 403 | 409,
  ) {
    super(message);
    this.name = 'WebhookRequestError';
  }
}

export interface WebhookServiceOptions {
  readonly db: Database.Database;
  readonly enabled: boolean;
  readonly allowedHosts: readonly string[];
  readonly sessionSecret: string;
  readonly logger: NotificationLogger;
  /** Injected in tests; defaults to the system resolver. */
  readonly lookup?: LookupAllFn;
  /** Injected in tests; defaults to the pinned https transport. */
  readonly transport?: WebhookTransport;
  readonly now?: () => Date;
}

export interface WebhookService {
  readonly enabled: boolean;
  readonly allowedHosts: readonly string[];
  list(userId: number): UserWebhookItem[];
  hasActive(userId: number): boolean;
  create(userId: number, input: CreateUserWebhookRequest): Promise<UserWebhookItem>;
  remove(userId: number, id: number): boolean;
  /** Null when the webhook does not exist or belongs to someone else. */
  test(userId: number, id: number): Promise<UserWebhookTestResponse | null>;
  /** Sends to every active webhook of the user. Never throws for delivery failures. */
  deliver(userId: number, payload: WebhookPayload): Promise<void>;
}

export function createWebhookService(options: WebhookServiceOptions): WebhookService {
  const { db, logger } = options;
  const now = options.now ?? (() => new Date());
  const deps = {
    allowedHosts: options.allowedHosts,
    ...(options.lookup ? { lookup: options.lookup } : {}),
    ...(options.transport ? { transport: options.transport } : {}),
  };

  function getRow(userId: number, id: number): WebhookRow | undefined {
    return db
      .prepare<[number, number], WebhookRow>(
        `SELECT ${COLUMNS} FROM user_webhooks WHERE id = ? AND user_id = ?`,
      )
      .get(id, userId);
  }

  function hostOf(rawUrl: string): string {
    try {
      return new URL(rawUrl).hostname;
    } catch {
      return 'invalid';
    }
  }

  function readRowUrl(row: WebhookRow): string | null {
    const opened = openSecret(row.url, options.sessionSecret, WEBHOOK_URL_PURPOSE);
    if (opened !== null) {
      return opened;
    }

    // Legacy plaintext rows written before at-rest sealing are upgraded lazily on first read
    // because DB migrations in db/index.ts do not receive SESSION_SECRET.
    let isLegacyHttps = false;
    try {
      isLegacyHttps = new URL(row.url).protocol === 'https:';
    } catch {
      isLegacyHttps = false;
    }
    if (isLegacyHttps) {
      const sealed = sealSecret(row.url, options.sessionSecret, WEBHOOK_URL_PURPOSE);
      db.prepare<[string, number]>('UPDATE user_webhooks SET url = ? WHERE id = ?').run(
        sealed,
        row.id,
      );
      return row.url;
    }

    logger.warn(
      { userId: row.user_id, webhookId: row.id },
      'Personal webhook URL could not be opened; treating as disabled',
    );
    return null;
  }

  function recordSuccess(row: WebhookRow): void {
    db.prepare<[number]>(
      `UPDATE user_webhooks SET last_status = 'ok', failure_count = 0, disabled_at = NULL WHERE id = ?`,
    ).run(row.id);
  }

  function recordFailure(
    row: WebhookRow,
    plainUrl: string,
    status: string,
    countsTowardDisable: boolean,
  ): void {
    const at = now().toISOString();
    // Increment in SQL (not from the row read before the send) so concurrent failures all count.
    const { failures, disable } = db.transaction((): { failures: number; disable: boolean } => {
      const updated = db
        .prepare<[string, string, number, number], { failure_count: number; disabled_at: string | null }>(
          `UPDATE user_webhooks
             SET last_status = ?, last_error_at = ?, failure_count = failure_count + ?
           WHERE id = ?
           RETURNING failure_count, disabled_at`,
        )
        .get(status, at, countsTowardDisable ? 1 : 0, row.id);
      if (!updated) return { failures: row.failure_count, disable: false };
      const shouldDisable =
        countsTowardDisable &&
        updated.disabled_at === null &&
        updated.failure_count >= WEBHOOK_DISABLE_AFTER_FAILURES;
      if (shouldDisable) {
        db.prepare<[string, number]>(
          'UPDATE user_webhooks SET disabled_at = ? WHERE id = ? AND disabled_at IS NULL',
        ).run(at, row.id);
      }
      return { failures: updated.failure_count, disable: shouldDisable };
    })();
    logger.warn(
      { userId: row.user_id, webhookId: row.id, host: hostOf(plainUrl), status, failures },
      'Personal webhook delivery failed',
    );
    if (disable) {
      insertNotification(db, row.user_id, {
        source: 'account',
        kind: 'webhook_disabled',
        title: 'Webhook turned off',
        body: `Your webhook "${row.label}" failed ${WEBHOOK_DISABLE_AFTER_FAILURES} times in a row and was turned off. Check it, then send a test to turn it back on.`,
        link: '#/account',
        dedupeKey: `webhook-disabled-${row.id}-${at}`,
      });
      logger.warn(
        { userId: row.user_id, webhookId: row.id, host: hostOf(plainUrl) },
        'Personal webhook disabled after repeated failures',
      );
    }
  }

  async function send(
    row: WebhookRow,
    plainUrl: string,
    payload: WebhookPayload,
  ): Promise<string | null> {
    const request = formatWebhookRequest(row.format, payload);
    try {
      await postToPublicUrl(plainUrl, request, deps);
      return null;
    } catch (err) {
      if (err instanceof WebhookSendError) return err.status;
      logger.warn(
        { webhookId: row.id, host: hostOf(plainUrl), errorName: err instanceof Error ? err.name : typeof err },
        'Personal webhook delivery failed with an unexpected error',
      );
      return 'error';
    }
  }

  return {
    enabled: options.enabled,
    allowedHosts: options.allowedHosts,

    list(userId) {
      return db
        .prepare<[number], WebhookRow>(
          `SELECT ${COLUMNS} FROM user_webhooks WHERE user_id = ? ORDER BY id`,
        )
        .all(userId)
        .map((row) => toItem(row, readRowUrl(row)));
    },

    hasActive(userId) {
      return db
        .prepare<[number], WebhookRow>(
          `SELECT ${COLUMNS} FROM user_webhooks WHERE user_id = ? AND disabled_at IS NULL ORDER BY id`,
        )
        .all(userId)
        .some((row) => readRowUrl(row) !== null);
    },

    async create(userId, input) {
      if (!options.enabled) {
        throw new WebhookRequestError('Personal webhooks are turned off on this server', 403);
      }
      const count =
        db
          .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM user_webhooks WHERE user_id = ?')
          .get(userId)?.n ?? 0;
      if (count >= MAX_WEBHOOKS_PER_USER) {
        throw new WebhookRequestError(
          `You can have at most ${MAX_WEBHOOKS_PER_USER} webhooks`,
          409,
        );
      }
      const validation = validatePublicWebhookUrl(input.url, options.allowedHosts);
      if (!validation.ok || !validation.url) {
        throw new WebhookRequestError(validation.reason ?? 'Invalid webhook URL', 400);
      }
      try {
        await resolvePublicAddress(validation.url.hostname, options.lookup);
      } catch (err) {
        const reason =
          err instanceof PublicAddressError ? err.message : 'The host could not be resolved';
        throw new WebhookRequestError(reason, 400);
      }
      const createdAt = now().toISOString();
      // Store the normalised URL (no fragment) sealed at rest so what is validated is what is used.
      const stored = new URL(validation.url.href);
      stored.hash = '';
      const sealedUrl = sealSecret(stored.href, options.sessionSecret, WEBHOOK_URL_PURPOSE);
      // The DNS check above is async, so re-count and insert atomically to honour the cap.
      const insertedId = db.transaction((): number => {
        const current =
          db
            .prepare<[number], { n: number }>('SELECT COUNT(*) AS n FROM user_webhooks WHERE user_id = ?')
            .get(userId)?.n ?? 0;
        if (current >= MAX_WEBHOOKS_PER_USER) {
          throw new WebhookRequestError(
            `You can have at most ${MAX_WEBHOOKS_PER_USER} webhooks`,
            409,
          );
        }
        const result = db
          .prepare<[number, string, string, string, string]>(
            `INSERT INTO user_webhooks (user_id, label, format, url, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(userId, input.label, input.format, sealedUrl, createdAt);
        return Number(result.lastInsertRowid);
      })();
      const row = getRow(userId, insertedId);
      if (!row) {
        throw new Error('Webhook insert did not persist');
      }
      return toItem(row, stored.href);
    },

    remove(userId, id) {
      return (
        db
          .prepare<[number, number]>('DELETE FROM user_webhooks WHERE id = ? AND user_id = ?')
          .run(id, userId).changes > 0
      );
    },

    async test(userId, id) {
      if (!options.enabled) {
        throw new WebhookRequestError('Personal webhooks are turned off on this server', 403);
      }
      const row = getRow(userId, id);
      if (!row) return null;
      const plainUrl = readRowUrl(row);
      if (plainUrl === null) {
        return { ok: false, status: 'unavailable' };
      }
      const failure = await send(row, plainUrl, {
        source: 'test',
        kind: 'test',
        title: 'Home Lobby test notification',
        body: 'If you can read this, your webhook works.',
        link: null,
        createdAt: now().toISOString(),
      });
      if (failure === null) {
        recordSuccess(row);
        return { ok: true, status: 'ok' };
      }
      recordFailure(row, plainUrl, failure, false);
      return { ok: false, status: failure };
    },

    async deliver(userId, payload) {
      if (!options.enabled) return;
      const rows = db
        .prepare<[number], WebhookRow>(
          `SELECT ${COLUMNS} FROM user_webhooks WHERE user_id = ? AND disabled_at IS NULL ORDER BY id`,
        )
        .all(userId);
      for (const row of rows) {
        const plainUrl = readRowUrl(row);
        if (plainUrl === null) continue;
        const failure = await send(row, plainUrl, payload);
        if (failure === null) {
          recordSuccess(row);
        } else {
          recordFailure(row, plainUrl, failure, true);
        }
      }
    },
  };
}
