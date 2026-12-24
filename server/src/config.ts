import { z } from 'zod';

function emptyToUndefined(v: unknown): unknown {
  return typeof v === 'string' && v.trim() === '' ? undefined : v;
}

const COOKIE_DOMAIN_REGEX = /^\.?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  APP_NAME: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).max(64).default('Home Lobby'),
  ),
  APP_LOGO_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .max(500)
      .refine(
        (val) => {
          if (val.startsWith('/') && !val.startsWith('//')) {
            return true;
          }
          try {
            const u = new URL(val);
            return u.protocol === 'http:' || u.protocol === 'https:';
          } catch {
            return false;
          }
        },
        { message: 'APP_LOGO_URL must be an http(s) URL or root-relative path' },
      )
      .optional(),
  ),
  APP_ORIGIN: z.string().url().default('http://localhost:5173'),
  COOKIE_DOMAIN: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .max(253)
      .regex(COOKIE_DOMAIN_REGEX, 'COOKIE_DOMAIN must be a valid domain (e.g. .example.com)')
      .optional(),
  ),
  COOKIE_SECURE: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
  ),
  READ_ONLY: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false', '1', '0'])
      .default('false')
      .transform((v) => v === 'true' || v === '1'),
  ),
  DATA_DIR: z.string().min(1).default('./data'),
  SESSION_SECRET: z.string().min(16).optional(),
  SESSION_TTL_DAYS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(90).default(14),
  ),
  PLEX_SERVER_URL: z.string().optional().default(''),
  PLEX_SERVER_TOKEN: z.string().optional().default(''),
  PLEX_MACHINE_ID: z.string().optional().default(''),
  PLEX_CLIENT_IDENTIFIER: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default('homelobby'),
  ),
  FRONTEND_DIST_DIR: z.string().optional(),
  STATUS_PROBE_INTERVAL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(5000).max(600000).default(60000),
  ),
  STATUS_PROBE_TIMEOUT_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1000).max(15000).default(5000),
  ),
  UPTIME_KUMA_URL: z.string().optional().default(''),
  UPTIME_KUMA_SLUG: z.string().optional().default(''),
  TAUTULLI_URL: z.string().optional().default(''),
  TAUTULLI_API_KEY: z.string().optional().default(''),
  TAUTULLI_CACHE_TTL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(5000).max(600000).default(120000),
  ),
  CALIBRE_WEB_URL: z.string().optional().default(''),
  CALIBRE_WEB_USERNAME: z.string().optional().default(''),
  CALIBRE_WEB_PASSWORD: z.string().optional().default(''),
  SEERR_URL: z.string().optional().default(''),
  SEERR_API_KEY: z.string().optional().default(''),
  TRACKSEERR_URL: z.string().optional().default(''),
  TRACKSEERR_API_KEY: z.string().optional().default(''),
  TRACKSEERR_INTERNAL_SECRET: z.string().optional().default(''),
  SHELFMARK_URL: z.string().optional().default(''),
  SHELFMARK_API_KEY: z.string().optional().default(''),
  SHELFMARK_AUTO_FULFILL: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .default('false'),
  ),
  AUDIOBOOKSHELF_URL: z.string().optional().default(''),
  AUDIOBOOKSHELF_API_KEY: z.string().optional().default(''),
  HARDCOVER_API_TOKEN: z.string().trim().optional().default(''),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(65535).default(587),
  ),
  SMTP_SECURE: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
  ),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().optional().default(''),
  TRUST_PROXY: z.string().optional().default(''),
  USER_WEBHOOKS_ENABLED: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
  ),
  USER_WEBHOOK_ALLOWED_HOSTS: z
    .string()
    .optional()
    .default('discord.com,discordapp.com,ntfy.sh,hooks.slack.com'),
});

export interface AppConfig {
  readonly nodeEnv: 'development' | 'production' | 'test';
  readonly port: number;
  readonly host: string;
  readonly appName: string;
  readonly appLogoUrl: string | undefined;
  readonly appOrigin: string;
  readonly cookieDomain: string | undefined;
  readonly cookieSecure: boolean;
  /** Development copy: no background jobs, no outbound notifications, write requests refused. */
  readonly readOnly: boolean;
  readonly dataDir: string;
  readonly sessionSecret: string;
  readonly sessionTtlDays: number;
  readonly plexServerUrl: string;
  readonly plexServerToken: string;
  readonly plexMachineId: string;
  readonly plexClientIdentifier: string;
  readonly frontendDistDir: string | undefined;
  readonly statusProbeIntervalMs: number;
  readonly statusProbeTimeoutMs: number;
  readonly uptimeKumaUrl: string;
  readonly uptimeKumaSlug: string;
  readonly tautulliUrl: string;
  readonly tautulliApiKey: string;
  readonly tautulliCacheTtlMs: number;
  readonly calibreWebUrl: string;
  readonly calibreWebUsername: string;
  readonly calibreWebPassword: string;
  readonly seerrUrl: string;
  readonly seerrApiKey: string;
  readonly trackseerrUrl: string;
  readonly trackseerrApiKey: string;
  readonly trackseerrInternalSecret: string;
  readonly shelfmarkUrl: string;
  readonly shelfmarkApiKey: string;
  readonly shelfmarkAutoFulfill: boolean;
  readonly audiobookshelfUrl: string;
  readonly audiobookshelfApiKey: string;
  readonly hardcoverApiToken: string;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpSecure: boolean;
  readonly smtpUser: string;
  readonly smtpPass: string;
  readonly smtpFrom: string;
  readonly trustProxy: boolean | string;
  readonly userWebhooksEnabled: boolean;
  /** Lowercase hostnames (and their subdomains) personal webhooks may target. */
  readonly userWebhookAllowedHosts: readonly string[];
  /**
   * Reads one environment variable from the environment this config was loaded from: the trimmed
   * value, or '' when unset or blank. Integrations reach it only through their declared
   * `IntegrationEnv`; the values are never copied into an enumerable field of this object.
   */
  readonly readEnv: (name: string) => string;
}

function parseTrustProxy(raw: string): boolean | string {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'false') {
    return false;
  }
  if (trimmed === 'true') {
    return true;
  }
  return trimmed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(env);

  if (parsed.NODE_ENV === 'production' && !parsed.SESSION_SECRET) {
    throw new Error('SESSION_SECRET (at least 16 chars) is required in production');
  }

  const readEnv = (name: string): string => {
    const raw = env[name];
    return typeof raw === 'string' ? raw.trim() : '';
  };

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    host: parsed.HOST,
    appName: parsed.APP_NAME,
    appLogoUrl: parsed.APP_LOGO_URL,
    appOrigin: parsed.APP_ORIGIN,
    cookieDomain: parsed.COOKIE_DOMAIN,
    cookieSecure: parsed.COOKIE_SECURE ?? parsed.NODE_ENV === 'production',
    readOnly: parsed.READ_ONLY,
    dataDir: parsed.DATA_DIR,
    sessionSecret: parsed.SESSION_SECRET ?? 'dev-only-insecure-session-secret',
    sessionTtlDays: parsed.SESSION_TTL_DAYS,
    plexServerUrl: parsed.PLEX_SERVER_URL,
    plexServerToken: parsed.PLEX_SERVER_TOKEN,
    plexMachineId: parsed.PLEX_MACHINE_ID,
    plexClientIdentifier: parsed.PLEX_CLIENT_IDENTIFIER,
    frontendDistDir: parsed.FRONTEND_DIST_DIR,
    statusProbeIntervalMs: parsed.STATUS_PROBE_INTERVAL_MS,
    statusProbeTimeoutMs: parsed.STATUS_PROBE_TIMEOUT_MS,
    uptimeKumaUrl: parsed.UPTIME_KUMA_URL,
    uptimeKumaSlug: parsed.UPTIME_KUMA_SLUG,
    tautulliUrl: parsed.TAUTULLI_URL,
    tautulliApiKey: parsed.TAUTULLI_API_KEY,
    tautulliCacheTtlMs: parsed.TAUTULLI_CACHE_TTL_MS,
    calibreWebUrl: parsed.CALIBRE_WEB_URL,
    calibreWebUsername: parsed.CALIBRE_WEB_USERNAME,
    calibreWebPassword: parsed.CALIBRE_WEB_PASSWORD,
    seerrUrl: parsed.SEERR_URL,
    seerrApiKey: parsed.SEERR_API_KEY,
    trackseerrUrl: parsed.TRACKSEERR_URL,
    trackseerrApiKey: parsed.TRACKSEERR_API_KEY,
    trackseerrInternalSecret: parsed.TRACKSEERR_INTERNAL_SECRET,
    shelfmarkUrl: parsed.SHELFMARK_URL,
    shelfmarkApiKey: parsed.SHELFMARK_API_KEY,
    shelfmarkAutoFulfill: parsed.SHELFMARK_AUTO_FULFILL,
    audiobookshelfUrl: parsed.AUDIOBOOKSHELF_URL,
    audiobookshelfApiKey: parsed.AUDIOBOOKSHELF_API_KEY,
    hardcoverApiToken: parsed.HARDCOVER_API_TOKEN,
    smtpHost: parsed.SMTP_HOST,
    smtpPort: parsed.SMTP_PORT,
    smtpSecure: parsed.SMTP_SECURE ?? parsed.SMTP_PORT === 465,
    smtpUser: parsed.SMTP_USER,
    smtpPass: parsed.SMTP_PASS,
    smtpFrom: parsed.SMTP_FROM,
    trustProxy: parseTrustProxy(parsed.TRUST_PROXY),
    userWebhooksEnabled: parsed.USER_WEBHOOKS_ENABLED,
    userWebhookAllowedHosts: parsed.USER_WEBHOOK_ALLOWED_HOSTS.split(',')
      .map((h) => h.trim().toLowerCase().replace(/\.+$/, ''))
      .filter((h) => h.length > 0),
    readEnv,
  };
}
