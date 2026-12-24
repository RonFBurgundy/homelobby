import { ONBOARDING_BODY_MAX, ONBOARDING_TITLE_MAX } from '@homelobby/shared';

export const DEFAULT_ONBOARDING_LINK_HOSTS: readonly string[] = [
  'www.plexamp.com',
  'plexamp.com',
  'apps.apple.com',
  'play.google.com',
  'www.plex.tv',
  'listenbrainz.org',
  'www.amazon.com',
  'www.kobo.com',
  'help.kobo.com',
  'jellyfin.org',
  'emby.media',
];

export function resolveOnboardingLinkHosts(
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  const raw = env['ONBOARDING_LINK_HOSTS'];
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_ONBOARDING_LINK_HOSTS;
  }
  const hosts = raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
  return hosts.length > 0 ? hosts : DEFAULT_ONBOARDING_LINK_HOSTS;
}

export type ValidationResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

const INTERNAL_ROUTE = /^#\/[A-Za-z0-9/_\-.?=&:%#]*$/;
// eslint-disable-next-line no-control-regex -- deliberately rejects control characters in copy
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const LINK = /\[([^\]\n]+)\]\(([^)\s]*)\)/g;

/** Internal `#/...` route or https URL whose host is allowlisted, without credentials. */
export function validateOnboardingUrl(url: string, allowedHosts: readonly string[]): ValidationResult {
  if (url.startsWith('#/')) {
    return INTERNAL_ROUTE.test(url) && !url.includes('..')
      ? { ok: true }
      : { ok: false, error: 'Internal link contains invalid characters' };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: 'Link is not a valid URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Links must be https or an internal #/ route' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'Links must not contain credentials' };
  }
  if (!allowedHosts.includes(parsed.hostname.toLowerCase())) {
    return { ok: false, error: `Link host "${parsed.hostname}" is not on the allowlist` };
  }
  return { ok: true };
}

/** Internal `#/...` route or https URL without credentials. */
export function validateSafeUrl(url: string): ValidationResult {
  if (url.startsWith('#/')) {
    return INTERNAL_ROUTE.test(url) && !url.includes('..')
      ? { ok: true }
      : { ok: false, error: 'Internal link contains invalid characters' };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: 'Link is not a valid URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Links must be https or an internal #/ route' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'Links must not contain credentials' };
  }
  return { ok: true };
}

/**
 * Accepts a small markdown subset: paragraphs, **bold**, *italic*, "- " lists
 * and [text](url). Raw HTML, images, and any other link target are rejected.
 */
export function validateOnboardingBody(
  body: string,
  allowedHosts: readonly string[],
  maxLength: number = ONBOARDING_BODY_MAX,
): ValidationResult {
  if (body.trim().length === 0) {
    return { ok: false, error: 'Body must not be empty' };
  }
  if (body.length > maxLength) {
    return { ok: false, error: `Body must be at most ${maxLength} characters` };
  }
  if (/[<>]/.test(body)) {
    return { ok: false, error: 'HTML is not allowed in onboarding copy' };
  }
  if (CONTROL_CHARS.test(body)) {
    return { ok: false, error: 'Body contains control characters' };
  }
  if (/!\[/.test(body)) {
    return { ok: false, error: 'Images are not allowed in onboarding copy' };
  }
  for (const match of body.matchAll(LINK)) {
    const url = match[2] ?? '';
    const result = validateOnboardingUrl(url, allowedHosts);
    if (!result.ok) {
      return result;
    }
  }
  // After removing well-formed links, a leftover "](" means a malformed link.
  if (body.replace(LINK, '').includes('](')) {
    return { ok: false, error: 'Malformed link; use [text](url)' };
  }
  return { ok: true };
}

/**
 * Accepts a small markdown subset: paragraphs, **bold**, *italic*, "- " lists
 * and [text](url) for any safe URL. Raw HTML, images, and any other link target are rejected.
 */
export function validateSafeOnboardingBody(
  body: string,
  maxLength: number = ONBOARDING_BODY_MAX,
): ValidationResult {
  if (body.trim().length === 0) {
    return { ok: false, error: 'Body must not be empty' };
  }
  if (body.length > maxLength) {
    return { ok: false, error: `Body must be at most ${maxLength} characters` };
  }
  if (/[<>]/.test(body)) {
    return { ok: false, error: 'HTML is not allowed in onboarding copy' };
  }
  if (CONTROL_CHARS.test(body)) {
    return { ok: false, error: 'Body contains control characters' };
  }
  if (/!\[/.test(body)) {
    return { ok: false, error: 'Images are not allowed in onboarding copy' };
  }
  for (const match of body.matchAll(LINK)) {
    const url = match[2] ?? '';
    const result = validateSafeUrl(url);
    if (!result.ok) {
      return result;
    }
  }
  // After removing well-formed links, a leftover "](" means a malformed link.
  if (body.replace(LINK, '').includes('](')) {
    return { ok: false, error: 'Malformed link; use [text](url)' };
  }
  return { ok: true };
}

export function validateOnboardingTitle(title: string): ValidationResult {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Title must not be empty' };
  }
  if (trimmed.length > ONBOARDING_TITLE_MAX) {
    return { ok: false, error: `Title must be at most ${ONBOARDING_TITLE_MAX} characters` };
  }
  if (/[<>]/.test(trimmed) || CONTROL_CHARS.test(trimmed)) {
    return { ok: false, error: 'Title must be plain text' };
  }
  return { ok: true };
}
