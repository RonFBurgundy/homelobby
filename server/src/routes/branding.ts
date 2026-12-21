import type Database from 'better-sqlite3';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { BrandingResponseSchema, type BrandingResponse } from '@homelobby/shared';
import { ipOnlyRateLimit } from '../security/rateLimit.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import { BrandingAssetError, type BrandingAssets } from '../services/brandingAssets.js';

export interface BrandingRoutesOptions {
  readonly db: Database.Database;
  readonly brandingAssets: BrandingAssets;
  readonly sessionSecret?: string;
}

type BrandingKind = 'logo' | 'login-art';

const LogoScaleBodySchema = z.object({ scale: z.number().min(0.5).max(2.5) });

function isMultipartClientError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const code = (err as { readonly code?: unknown }).code;
  const statusCode = (err as { readonly statusCode?: unknown }).statusCode;
  if (typeof code === 'string' && code.startsWith('FST_')) {
    return true;
  }
  return statusCode === 413 || statusCode === 406 || statusCode === 400;
}

export async function registerBrandingRoutes(
  app: FastifyInstance,
  opts: BrandingRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.sessionSecret,
  );
  const { brandingAssets } = opts;

  const handleUpload = async (
    request: FastifyRequest,
    reply: FastifyReply,
    kind: BrandingKind,
    apply: (buffer: Buffer, mime: string) => BrandingResponse,
  ) => {
    try {
      const part = await request.file();
      if (!part) {
        return reply.code(400).send({ error: 'Missing multipart file field' });
      }
      const buffer = await part.toBuffer();
      const result = apply(buffer, part.mimetype);
      request.log.info(
        { adminUserId: request.authSession?.user.id, kind },
        'Branding asset updated',
      );
      reply.header('Cache-Control', 'no-store');
      return BrandingResponseSchema.parse(result);
    } catch (err) {
      if (err instanceof BrandingAssetError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      if (isMultipartClientError(err)) {
        const message = err instanceof Error ? err.message : 'Invalid multipart upload';
        return reply.code(400).send({ error: message });
      }
      throw err;
    }
  };

  app.post(
    '/api/admin/branding/logo',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    (request, reply) =>
      handleUpload(request, reply, 'logo', (buf, mime) => brandingAssets.setLogo(buf, mime)),
  );

  app.post(
    '/api/admin/branding/login-art',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    (request, reply) =>
      handleUpload(request, reply, 'login-art', (buf, mime) =>
        brandingAssets.setLoginArt(buf, mime),
      ),
  );

  app.delete(
    '/api/admin/branding/logo',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const result = brandingAssets.resetLogo();
      request.log.info(
        { adminUserId: request.authSession?.user.id, kind: 'logo' },
        'Branding asset reset',
      );
      reply.header('Cache-Control', 'no-store');
      return BrandingResponseSchema.parse(result);
    },
  );

  app.delete(
    '/api/admin/branding/login-art',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const result = brandingAssets.resetLoginArt();
      request.log.info(
        { adminUserId: request.authSession?.user.id, kind: 'login-art' },
        'Branding asset reset',
      );
      reply.header('Cache-Control', 'no-store');
      return BrandingResponseSchema.parse(result);
    },
  );

  app.put(
    '/api/admin/branding/logo-scale',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = LogoScaleBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'scale must be a number between 0.5 and 2.5' });
      }
      const result = brandingAssets.setLogoScale(parsed.data.scale);
      request.log.info(
        { adminUserId: request.authSession?.user.id, scale: parsed.data.scale },
        'Branding logo scale updated',
      );
      reply.header('Cache-Control', 'no-store');
      return BrandingResponseSchema.parse(result);
    },
  );

  app.get<{ Params: { file: string } }>(
    '/api/branding/asset/:file',
    { config: { rateLimit: ipOnlyRateLimit(120, '1 minute') } },
    async (request, reply) => {
      const found = brandingAssets.asset(request.params.file);
      if (!found) {
        return reply.code(404).send({ error: 'Not found' });
      }
      reply.header('Cache-Control', 'public, max-age=3600, immutable');
      reply.header('X-Content-Type-Options', 'nosniff');
      if (found.mime === 'image/svg+xml') {
        reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
      }
      reply.type(found.mime);
      return reply.send(found.buffer);
    },
  );
}
