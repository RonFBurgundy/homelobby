import type { FastifyInstance } from 'fastify';

/**
 * Flattens `app.printRoutes()` (a radix tree whose children carry only the path suffix) into a
 * sorted list of `METHOD url` lines. HEAD is dropped: Fastify derives it from every GET.
 */
export function listRoutes(app: FastifyInstance): string[] {
  const segments: string[] = [];
  const routes: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const match = /^((?:│   |    )*)(?:├── |└── )(\S*)(?: \(([^)]*)\))?$/.exec(line);
    if (!match) continue;
    const depth = (match[1] ?? '').length / 4;
    segments.length = depth;
    segments[depth] = match[2] ?? '';
    const methods = match[3];
    if (methods === undefined) continue;
    const url = segments.join('');
    for (const method of methods.split(',').map((m) => m.trim())) {
      if (method !== 'HEAD') routes.push(`${method} ${url}`);
    }
  }
  return routes.sort();
}
