import { z } from 'zod';

/** Native-app URI schemes an admin may attach to a launchpad card. */
export const APP_LINK_SCHEMES = [
  'plex:',
  'plexamp:',
  'jellyfin:',
  'swiftfin:',
  'findroid:',
  'infuse:',
  'vlc:',
  'prologue:',
  'bookplayer:',
  'kybook:',
  'moonreader:',
  'symfonium:',
  'substreamer:',
  'audiobookshelf:',
  'overseerr:',
] as const;

/** Public https hosts always accepted for app-store / universal links. */
export const APP_LINK_HTTPS_HOSTS = ['apps.apple.com', 'play.google.com', 'app.plex.tv'] as const;

export const APP_LINK_PLATFORMS = ['ios', 'android', 'desktop', 'any'] as const;
export const AppLinkPlatformSchema = z.enum(APP_LINK_PLATFORMS);
export type AppLinkPlatform = z.infer<typeof AppLinkPlatformSchema>;

export const MAX_APP_LINKS = 4;

export interface AppLinkUrlResult {
  readonly ok: boolean;
  readonly reason?: string;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\s]/;
const PRIVATE_SUFFIXES = ['.local', '.lan', '.internal', '.home.arpa', '.localdomain', '.localhost', '.intranet', '.corp', '.home', '.ts.net'];

function isPrivateIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) {
    return false;
  }
  const a = Number(match[1]);
  const b = Number(match[2]);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

/** Removes trailing dots without a backtracking regex. */
export function trimTrailingDots(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '.') end -= 1;
  return end === value.length ? value : value.slice(0, end);
}

/** True for hosts that are not reachable public names (LAN, loopback, single-label, IPv6 literals). */
export function isNonPublicAppLinkHost(rawHost: string): boolean {
  const host = trimTrailingDots(rawHost.toLowerCase());
  if (host === '' || host.startsWith('[') || host.includes(':')) {
    return true;
  }
  if (!host.includes('.')) {
    return true;
  }
  if (PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }
  if (/^[\d.]+$/.test(host)) {
    // Dotted numeric: must be a well-formed public IPv4.
    return !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || isPrivateIpv4(host);
  }
  return false;
}

/** True when a full URL points at a non-public host (or cannot be parsed). */
export function isNonPublicUrl(rawUrl: string): boolean {
  try {
    return isNonPublicAppLinkHost(new URL(rawUrl).hostname);
  } catch {
    return true;
  }
}

/**
 * Validates one app-link URL. `ownHost` is the hostname of the service's own
 * public launch URL, which is also accepted for https universal links.
 */
export function validateAppLinkUrl(rawUrl: string, ownHost?: string | null): AppLinkUrlResult {
  if (CONTROL_CHARS.test(rawUrl)) {
    return { ok: false, reason: 'URL must not contain spaces or control characters' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'Embedded credentials in URL are not allowed' };
  }
  const protocol = parsed.protocol;
  if ((APP_LINK_SCHEMES as readonly string[]).includes(protocol)) {
    return { ok: true };
  }
  if (protocol !== 'https:') {
    return { ok: false, reason: `Unsupported app link scheme: ${protocol}` };
  }
  const host = trimTrailingDots(parsed.hostname.toLowerCase());
  if (isNonPublicAppLinkHost(host)) {
    return { ok: false, reason: 'Private or local hosts are not allowed in app links' };
  }
  const own = ownHost ? trimTrailingDots(ownHost.toLowerCase()) : null;
  if ((APP_LINK_HTTPS_HOSTS as readonly string[]).includes(host) || (own !== null && host === own)) {
    return { ok: true };
  }
  return { ok: false, reason: `https host is not allowed for app links: ${host}` };
}

/** Hostname of a service launch URL, or null when it cannot be parsed. */
export function appLinkOwnHost(launchUrl: string | undefined): string | null {
  if (!launchUrl) {
    return null;
  }
  try {
    return new URL(launchUrl).hostname;
  } catch {
    return null;
  }
}

/**
 * Structural schema: scheme/credential/control-char checks that do not need
 * service context. The own-host allowance is enforced where the launch URL is known.
 */
export const ServiceAppLinkSchema = z.object({
  platform: AppLinkPlatformSchema,
  label: z.string().trim().min(1).max(32),
  url: z
    .string()
    .trim()
    .max(2048)
    .superRefine((value, ctx) => {
      const structural = validateAppLinkUrl(value, value.startsWith('https:') ? safeHost(value) : null);
      if (!structural.ok) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: structural.reason ?? 'Invalid app link URL' });
      }
    }),
});
export type ServiceAppLink = z.infer<typeof ServiceAppLinkSchema>;

function safeHost(value: string): string | null {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}
