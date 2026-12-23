import { z } from 'zod';
import type { Banner } from '@homelobby/shared';
import { BANNER_BODY_MAX, BANNER_TITLE_MAX } from '@homelobby/shared';
import { validateServiceUrl } from '../../security/ssrf.js';
import type { BannerSource } from './types.js';

export const UPTIME_KUMA_SOURCE_ID = 'uptime-kuma';
const CACHE_TTL_MS = 60_000;

const IncidentSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  title: z.string(),
  content: z.string().optional().default(''),
  style: z.string().optional().default('warning'),
  createdDate: z.string().nullable().optional().default(null),
});

const MaintenanceSchema = z.object({
  id: z.union([z.number(), z.string()]),
  title: z.string(),
  description: z.string().nullable().optional().default(''),
  active: z.boolean().optional().default(true),
  timeslotList: z
    .array(z.object({ startDate: z.string().nullable().optional(), endDate: z.string().nullable().optional() }))
    .optional()
    .default([]),
});

const StatusPageSchema = z.object({
  incident: z.unknown().nullable().optional().default(null),
  maintenanceList: z.array(z.unknown()).optional().default([]),
});

export interface UptimeKumaBannerLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface UptimeKumaBannerOptions {
  /** Read per call so a changed admin setting applies without a restart. */
  readonly getUrl: () => string;
  readonly getSlug: () => string;
  readonly timeoutMs: number;
  readonly fetchImpl?: typeof fetch;
  readonly logger?: UptimeKumaBannerLogger;
  readonly now?: () => number;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Uptime Kuma sends offsets like `2026-12-24 01:00:00`; null when it is not a date. */
function toIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const ms = Date.parse(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** Pure parse of the public status page JSON into banners; unusable entries are skipped. */
export function parseStatusPageBanners(json: unknown): Banner[] {
  const page = StatusPageSchema.parse(json);
  const banners: Banner[] = [];

  if (page.incident !== null) {
    const incident = IncidentSchema.safeParse(page.incident);
    if (incident.success) {
      const i = incident.data;
      banners.push({
        id: `${UPTIME_KUMA_SOURCE_ID}:incident`,
        sourceId: UPTIME_KUMA_SOURCE_ID,
        severity: i.style === 'danger' ? 'critical' : 'warning',
        title: clip(i.title, BANNER_TITLE_MAX),
        body: clip(i.content, BANNER_BODY_MAX),
        startsAt: toIso(i.createdDate),
        endsAt: null,
        dismissible: true,
        persistentDismiss: false,
      });
    }
  }

  for (const raw of page.maintenanceList) {
    const parsed = MaintenanceSchema.safeParse(raw);
    if (!parsed.success || !parsed.data.active) continue;
    const m = parsed.data;
    const slot = m.timeslotList[0];
    banners.push({
      id: `${UPTIME_KUMA_SOURCE_ID}:maintenance:${m.id}`,
      sourceId: UPTIME_KUMA_SOURCE_ID,
      severity: 'info',
      title: clip(m.title, BANNER_TITLE_MAX),
      body: clip(m.description ?? '', BANNER_BODY_MAX),
      startsAt: toIso(slot?.startDate),
      endsAt: toIso(slot?.endDate),
      dismissible: true,
      persistentDismiss: false,
    });
  }
  return banners;
}

/** Incidents and maintenance from the configured public Uptime Kuma status page. */
export function createUptimeKumaBannerSource(options: UptimeKumaBannerOptions): BannerSource {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  let cache: { key: string; at: number; banners: Banner[] } | null = null;

  return {
    id: UPTIME_KUMA_SOURCE_ID,
    isConfigured: () => options.getUrl().trim() !== '' && options.getSlug().trim() !== '',
    async list(): Promise<Banner[]> {
      const rawUrl = options.getUrl().trim();
      const slug = options.getSlug().trim();
      const key = `${rawUrl}|${slug}`;
      if (cache && cache.key === key && now() - cache.at < CACHE_TTL_MS) return cache.banners;

      const validation = validateServiceUrl(rawUrl);
      if (!validation.ok || !validation.url) {
        options.logger?.warn({ reason: validation.reason }, 'Skipping Uptime Kuma banners: invalid URL');
        return [];
      }
      const baseUrl = validation.url.toString().replace(/\/+$/, '');
      let banners: Banner[] = [];
      try {
        const res = await fetchImpl(`${baseUrl}/api/status-page/${encodeURIComponent(slug)}`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(options.timeoutMs),
        });
        if (!res.ok) {
          await res.body?.cancel();
          throw new Error(`Uptime Kuma returned HTTP ${res.status}`);
        }
        banners = parseStatusPageBanners(await res.json());
      } catch (err) {
        options.logger?.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Uptime Kuma banner fetch failed',
        );
      }
      // Failures are cached too, so an unreachable Kuma is not hammered on every page load.
      cache = { key, at: now(), banners };
      return banners;
    },
  };
}
