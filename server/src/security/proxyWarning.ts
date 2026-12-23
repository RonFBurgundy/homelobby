import type { IncomingHttpHeaders } from 'node:http';

export interface ProxyWarningLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export const UNTRUSTED_PROXY_MESSAGE =
  'Requests carry X-Forwarded-For but TRUST_PROXY is not set: all visitors share one IP rate-limit bucket. Set TRUST_PROXY to your proxy address or hop count.';

/**
 * Behind a reverse proxy without TRUST_PROXY every visitor shares the proxy's address, so per-IP
 * limits become one shared bucket. Returns a checker that logs that once, the first time it sees
 * a forwarded-for header while the proxy is not trusted.
 */
export function createUntrustedProxyWarner(
  trustProxy: boolean | string,
  logger: ProxyWarningLogger,
): (headers: IncomingHttpHeaders) => void {
  let warned = false;
  return (headers) => {
    if (warned || trustProxy) {
      return;
    }
    if (typeof headers['x-forwarded-for'] === 'string') {
      warned = true;
      logger.warn({}, UNTRUSTED_PROXY_MESSAGE);
    }
  };
}
