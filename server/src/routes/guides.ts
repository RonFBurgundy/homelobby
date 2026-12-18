import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import { GuidesConfigResponseSchema } from '@homelobby/shared';
import { createAuthPreHandlers } from '../security/sessions.js';
import { MAX_ATTACHMENT_BYTES, type SmtpMailer } from '../services/smtpClient.js';

export interface GuidesRoutesOptions {
  readonly db: Database.Database;
  readonly smtpMailer?: SmtpMailer;
  readonly smtpFrom: string;
  readonly sessionSecret?: string;
}

/**
 * Extracts the bare address from an SMTP_FROM value such as `"Name <addr@x>"`.
 * Returns null when nothing usable is configured.
 */
export function extractSenderAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const angle = /<([^<>]+)>/.exec(trimmed);
  const candidate = (angle?.[1] ?? trimmed).trim();
  return candidate.length > 0 ? candidate : null;
}

export async function registerGuidesRoutes(
  app: FastifyInstance,
  opts: GuidesRoutesOptions,
): Promise<void> {
  const { requireAuth } = createAuthPreHandlers(opts.db, opts.sessionSecret);

  app.get('/api/guides/config', { preHandler: [requireAuth] }, async () => {
    return GuidesConfigResponseSchema.parse({
      senderEmail: extractSenderAddress(opts.smtpFrom),
      ereaderSendingEnabled: Boolean(opts.smtpMailer?.isConfigured),
      maxAttachmentMb: Math.floor(MAX_ATTACHMENT_BYTES / (1024 * 1024)),
    });
  });
}
