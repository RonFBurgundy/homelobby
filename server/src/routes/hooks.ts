import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RequestSourceRegistry, RequestStatusWatcher } from '../services/requests/index.js';
import { isWebhookSlug, type WebhookAdapterRegistry } from '../services/webhooks/index.js';
import { ipOnlyRateLimit } from '../security/rateLimit.js';

export const INBOUND_WEBHOOK_BODY_LIMIT = 32 * 1024;
export const INBOUND_WEBHOOK_RATE_LIMIT = 60;
/** Shorter secrets are treated as "not configured" so a weak value cannot expose the endpoint. */
export const INBOUND_WEBHOOK_MIN_SECRET_LENGTH = 16;

export interface HooksRoutesOptions {
  readonly adapters: WebhookAdapterRegistry;
  readonly requestSources: RequestSourceRegistry;
  readonly watcher: Pick<RequestStatusWatcher, 'applyObservation'>;
  /** Env to read `INBOUND_WEBHOOK_SECRET_<INTEGRATION>` from; defaults to `process.env`. */
  readonly env?: Record<string, string | undefined>;
}

export function inboundWebhookSecretEnvName(integration: string): string {
  return `INBOUND_WEBHOOK_SECRET_${integration.toUpperCase()}`;
}

const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/** Constant-time comparison: both sides are hashed first so the buffers are always equal length. */
export function secretsMatch(provided: string, expected: string): boolean {
  return timingSafeEqual(sha256(provided), sha256(expected));
}

function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? null;
}

const GENERIC_ERRORS: Readonly<Record<number, string>> = {
  400: 'Bad request',
  401: 'Unauthorized',
  404: 'Not found',
  413: 'Payload too large',
  415: 'Unsupported media type',
  429: 'Too many requests',
};

/**
 * Machine-to-machine receiver: no session or CSRF (a caller has no browser). The per-integration
 * bearer secret is the only credential, checked before the body is read.
 */
export async function registerHooksRoutes(
  app: FastifyInstance,
  options: HooksRoutesOptions,
): Promise<void> {
  const env = options.env ?? process.env;

  await app.register(async (scope) => {
    // Every error leaves with a fixed message: parser errors can quote the offending input.
    scope.setErrorHandler((err: { statusCode?: number }, _req, reply) => {
      const status =
        typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500
          ? err.statusCode
          : 500;
      void reply.code(status).send({ error: GENERIC_ERRORS[status] ?? 'Request failed' });
    });

    function secretFor(integration: string): string | null {
      const value = env[inboundWebhookSecretEnvName(integration)]?.trim();
      return value && value.length >= INBOUND_WEBHOOK_MIN_SECRET_LENGTH ? value : null;
    }

    const notFound = (reply: FastifyReply): FastifyReply =>
      reply.code(404).send({ error: GENERIC_ERRORS[404] });

    // Runs before body parsing, so an unauthenticated caller never gets a payload parsed.
    async function authenticate(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
      const { integration } = req.params as { integration?: string };
      if (typeof integration !== 'string' || !isWebhookSlug(integration)) {
        return notFound(reply);
      }
      const adapter = options.adapters.get(integration);
      const secret = adapter ? secretFor(integration) : null;
      if (!adapter || secret === null) {
        return notFound(reply);
      }
      const provided = bearerToken(req.headers.authorization);
      if (provided === null || !secretsMatch(provided, secret)) {
        req.log.warn({ integration, outcome: 'unauthorized' }, 'Inbound webhook rejected');
        return reply.code(401).send({ error: GENERIC_ERRORS[401] });
      }
      return undefined;
    }

    scope.post(
      '/api/hooks/:integration',
      {
        bodyLimit: INBOUND_WEBHOOK_BODY_LIMIT,
        config: { rateLimit: ipOnlyRateLimit(INBOUND_WEBHOOK_RATE_LIMIT, '1 minute') },
        onRequest: authenticate,
      },
      async (req, reply) => {
        const { integration } = req.params as { integration: string };
        const adapter = options.adapters.get(integration);
        const source = adapter ? options.requestSources.get(adapter.sourceId) : undefined;
        if (!adapter || !source) {
          req.log.warn({ integration, outcome: 'no_source' }, 'Inbound webhook has no request source');
          return notFound(reply);
        }
        let parsed;
        try {
          parsed = adapter.parse(req.body, req.headers);
        } catch {
          // The cause (a validation error) quotes the payload, so it is deliberately not logged.
          req.log.warn({ integration, outcome: 'invalid' }, 'Inbound webhook payload rejected');
          return reply.code(400).send({ error: GENERIC_ERRORS[400] });
        }
        if (!Array.isArray(parsed)) {
          req.log.info({ integration, outcome: 'ignored', reason: parsed.ignored }, 'Inbound webhook ignored');
          return reply.send({ status: 'ignored' });
        }
        const counts: Record<string, number> = {};
        for (const item of parsed) {
          let outcome: string;
          try {
            outcome = await options.watcher.applyObservation(source, item, { mode: 'push' });
          } catch (err) {
            outcome = 'error';
            req.log.warn(
              { integration, err: err instanceof Error ? err.name : 'unknown' },
              'Inbound webhook observation failed',
            );
          }
          counts[outcome] = (counts[outcome] ?? 0) + 1;
        }
        req.log.info({ integration, outcome: 'accepted', counts }, 'Inbound webhook processed');
        return reply.send({ status: 'ok' });
      },
    );
  });
}
