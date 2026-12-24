import type { FastifyRequest } from 'fastify';

import type { AppConfig } from '../config.js';

export interface RequestCookieSecurity {
  readonly secure: boolean;
  readonly domain: string | undefined;
}

/** True when the request was addressed to the public APP_ORIGIN host (not an additional/LAN origin). */
export function isPublicHostRequest(request: FastifyRequest, config: AppConfig): boolean {
  const appUrl = new URL(config.appOrigin);
  const defaultPort = appUrl.protocol === 'https:' ? ':443' : ':80';
  let requestHost = request.host.toLowerCase();
  if (requestHost.endsWith(defaultPort)) {
    requestHost = requestHost.slice(0, -defaultPort.length);
  }
  return requestHost === appUrl.host.toLowerCase();
}

/**
 * Cookie attributes depend on which origin the browser used. The public host keeps the configured
 * domain and stays Secure (derived from APP_ORIGIN so it holds even without TRUST_PROXY); any other
 * host gets a host-only cookie that is Secure only when the connection itself is https.
 */
export function requestCookieSecurity(
  request: FastifyRequest,
  config: AppConfig,
): RequestCookieSecurity {
  const publicHost = isPublicHostRequest(request, config);
  const domain = publicHost ? config.cookieDomain : undefined;
  if (config.cookieSecureOverride !== undefined) {
    return { secure: config.cookieSecureOverride, domain };
  }
  if (publicHost) {
    return {
      secure: new URL(config.appOrigin).protocol === 'https:' || config.nodeEnv === 'production',
      domain,
    };
  }
  return { secure: request.protocol === 'https', domain };
}
