import { z } from 'zod';
import { validateServiceUrl } from '../../security/ssrf.js';
import type { UptimeSnapshot, UptimeSource } from './types.js';

export const UPTIME_KUMA_UPTIME_SOURCE_ID = 'uptime-kuma';

const RawIncidentSchema = z.object({
  title: z.string(),
  content: z.string(),
  style: z.string().optional().default('info'),
  createdDate: z.string().nullable().optional().default(null),
});

const MonitorSchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]).transform((v) => String(v)),
  name: z.string().min(1),
});

const StatusPageSchema = z.object({
  incident: z.unknown().nullable().optional().default(null),
  publicGroupList: z
    .array(
      z.object({
        monitorList: z.array(MonitorSchema).optional().default([]),
      }),
    )
    .optional()
    .default([]),
});

const HeartbeatSchema = z.object({
  uptimeList: z.record(z.string(), z.number()).optional().default({}),
});

export interface UptimeKumaUptimeOptions {
  /** Read per call so a changed admin setting applies without a restart. */
  readonly getUrl: () => string;
  readonly getSlug: () => string;
  readonly timeoutMs: number;
  readonly fetchImpl?: typeof fetch;
}

function normalizeUptimePercentage(raw: number): number {
  const scaled = raw <= 1 ? raw * 100 : raw;
  const rounded = Math.round(scaled * 100) / 100;
  return Math.min(100, Math.max(0, rounded));
}

/** 24h uptime and the current incident from the configured public Uptime Kuma status page. */
export function createUptimeKumaUptimeSource(options: UptimeKumaUptimeOptions): UptimeSource {
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    id: UPTIME_KUMA_UPTIME_SOURCE_ID,
    name: 'Uptime Kuma',
    isConfigured: () => options.getUrl().trim() !== '' && options.getSlug().trim() !== '',
    async fetch(): Promise<UptimeSnapshot> {
      const rawUrl = options.getUrl().trim();
      const slug = options.getSlug().trim();
      if (!rawUrl || !slug) throw new Error('Uptime Kuma is not configured');

      const validation = validateServiceUrl(rawUrl);
      if (!validation.ok || !validation.url) {
        throw new Error(`Uptime Kuma URL rejected: ${validation.reason ?? 'invalid'}`);
      }

      const baseUrl = validation.url.toString().replace(/\/+$/, '');
      const encodedSlug = encodeURIComponent(slug);

      const [statusRes, heartbeatRes] = await Promise.all([
        fetchImpl(`${baseUrl}/api/status-page/${encodedSlug}`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(options.timeoutMs),
        }),
        fetchImpl(`${baseUrl}/api/status-page/heartbeat/${encodedSlug}`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(options.timeoutMs),
        }),
      ]);

      if (!statusRes.ok || !heartbeatRes.ok) {
        await Promise.all([
          statusRes.body?.cancel().catch(() => {}),
          heartbeatRes.body?.cancel().catch(() => {}),
        ]);
        throw new Error(`Uptime Kuma returned HTTP ${statusRes.status}/${heartbeatRes.status}`);
      }

      const [statusJson, heartbeatJson]: [unknown, unknown] = await Promise.all([
        statusRes.json(),
        heartbeatRes.json(),
      ]);

      const parsedStatus = StatusPageSchema.parse(statusJson);
      const parsedHeartbeat = HeartbeatSchema.parse(heartbeatJson);
      const parsedIncident =
        parsedStatus.incident !== null ? RawIncidentSchema.safeParse(parsedStatus.incident) : null;

      const uptimeByKey = new Map<string, number>();
      for (const group of parsedStatus.publicGroupList) {
        for (const monitor of group.monitorList) {
          const rawUptime = parsedHeartbeat.uptimeList[`${monitor.id}_24`];
          if (typeof rawUptime === 'number' && Number.isFinite(rawUptime)) {
            uptimeByKey.set(monitor.name.trim().toLowerCase(), normalizeUptimePercentage(rawUptime));
          }
        }
      }

      return { uptimeByKey, incident: parsedIncident?.success ? parsedIncident.data : null };
    },
  };
}
