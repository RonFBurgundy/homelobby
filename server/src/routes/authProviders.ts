import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  OidcDiscoveryTestRequestSchema,
  OidcDiscoveryTestResponseSchema,
  UpdateOidcConfigSchema,
  AdminOidcConfigSchema,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { createAuthPreHandlers } from '../security/sessions.js';
import {
  OIDC_PROVIDER_ID,
  OidcSettingsError,
  oidcRedirectUri,
  validateOidcIssuer,
  type AuthProviderRegistry,
  type OidcClient,
  type OidcSettingsStore,
  OidcUpstreamError,
} from '../services/auth/index.js';

export interface AuthProviderAdminRoutesOptions {
  readonly db: Database.Database;
  readonly config: AppConfig;
  readonly registry: AuthProviderRegistry;
  readonly oidcSettings: OidcSettingsStore;
  readonly oidcClient: OidcClient;
}

/** Admin configuration for external sign-in providers (Settings > Sign-in). Secrets are write-only. */
export async function registerAuthProviderAdminRoutes(
  app: FastifyInstance,
  opts: AuthProviderAdminRoutesOptions,
): Promise<void> {
  const { requireAuth, requireAdmin, requireCsrf } = createAuthPreHandlers(
    opts.db,
    opts.config.sessionSecret,
  );
  const redirectUri = oidcRedirectUri(opts.config.appOrigin);
  const view = (): unknown => AdminOidcConfigSchema.parse(opts.oidcSettings.adminView(redirectUri));

  app.get(
    '/api/admin/auth-providers/oidc',
    { preHandler: [requireAuth, requireAdmin] },
    async (_request, reply) => reply.header('Cache-Control', 'no-store').send(view()),
  );

  app.put(
    '/api/admin/auth-providers/oidc',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const parsed = UpdateOidcConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid sign-in settings' });
      }
      const patch = parsed.data;

      // Lockout guard: another way in must remain before this one can be switched off.
      if (patch.enabled === false && opts.oidcSettings.effective().enabled) {
        const otherWays = opts.registry
          .listConfigured()
          .some((adapter) => adapter.id !== OIDC_PROVIDER_ID);
        if (!otherWays) {
          return reply
            .code(409)
            .send({ error: 'Cannot disable the last enabled sign-in method' });
        }
      }

      try {
        opts.oidcSettings.update(patch);
      } catch (error) {
        if (error instanceof OidcSettingsError) {
          return reply.code(error.status).send({ error: error.message });
        }
        throw error;
      }
      request.log.info(
        {
          provider: OIDC_PROVIDER_ID,
          fields: Object.keys(patch).filter((key) => key !== 'clientSecret'),
          secretChanged: patch.clientSecret !== undefined,
          adminUserId: request.authSession?.user.id,
        },
        'Sign-in provider settings changed',
      );
      return reply.header('Cache-Control', 'no-store').send(view());
    },
  );

  app.post(
    '/api/admin/auth-providers/oidc/test',
    { preHandler: [requireAuth, requireAdmin, requireCsrf] },
    async (request, reply) => {
      const body = OidcDiscoveryTestRequestSchema.safeParse(request.body ?? {});
      if (!body.success) {
        return reply.code(400).send({ error: 'Invalid request' });
      }
      const issuer = body.data.issuer ?? opts.oidcSettings.effective().issuer;
      if (issuer.length === 0) {
        return OidcDiscoveryTestResponseSchema.parse({ ok: false, error: 'Enter an issuer URL first' });
      }
      const problem = validateOidcIssuer(issuer);
      if (problem) {
        return OidcDiscoveryTestResponseSchema.parse({ ok: false, error: `Invalid issuer: ${problem}` });
      }
      try {
        const disco = await opts.oidcClient.discover(issuer, true);
        return OidcDiscoveryTestResponseSchema.parse({
          ok: true,
          issuer: disco.issuer,
          authorizationEndpoint: disco.authorizationEndpoint,
          tokenEndpoint: disco.tokenEndpoint,
          jwksUri: disco.jwksUri,
          userinfoEndpoint: disco.userinfoEndpoint,
          endSessionEndpoint: disco.endSessionEndpoint,
          pkceS256: disco.pkceS256,
          tokenAuthMethods: [...disco.tokenAuthMethods],
        });
      } catch (error) {
        if (error instanceof OidcUpstreamError) {
          request.log.warn({ err: error.message }, 'OIDC discovery test failed');
          return OidcDiscoveryTestResponseSchema.parse({ ok: false, error: error.message });
        }
        throw error;
      }
    },
  );
}
