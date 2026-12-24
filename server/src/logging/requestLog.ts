import type { FastifyInstance } from 'fastify';

/** Path without the query string: query strings can carry tokens and are never logged. */
export function pathOnly(url: string): string {
  const cut = url.indexOf('?');
  return cut === -1 ? url : url.slice(0, cut);
}

/**
 * One log line per API request, after the response is sent. Health checks and static assets stay
 * silent (assets only appear when they fail with a 5xx). Cookies, headers and queries are never read.
 */
export function registerRequestLog(app: FastifyInstance): void {
  app.addHook('onResponse', (request, reply, done) => {
    const path = pathOnly(request.url);
    const status = reply.statusCode;
    const isApi = path.startsWith('/api/');
    const isHealth = request.method === 'GET' && path === '/api/health';
    if (isHealth || (!isApi && status < 500)) {
      done();
      return;
    }

    const durationMs = Math.round(reply.elapsedTime);
    const message = `${request.method} ${path} ${status} ${durationMs}ms`;
    const fields: Record<string, unknown> = { component: 'http' };
    const userId = request.authSession?.user.id;
    if (userId !== undefined) {
      fields['userId'] = userId;
    }

    if (status >= 500) {
      request.log.error(fields, message);
    } else if (status === 401 || status === 403 || status === 429) {
      request.log.warn({ ...fields, ip: request.ip }, message);
    } else if (status >= 400) {
      request.log.info(fields, message);
    } else {
      request.log.debug(fields, message);
    }
    done();
  });
}
