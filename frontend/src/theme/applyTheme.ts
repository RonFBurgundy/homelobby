import {
  ThemeColorsSchema,
  resolveThemeColors,
  THEME_COLOR_KEYS,
  type ThemeColorKey,
  type ThemeColors,
} from "@homelobby/shared";
import { fetchTheme } from "../services/themeApi";

export const THEME_CACHE_KEY = "homelobby.theme.v1";

export interface ThemeStyleTarget {
  readonly style: { setProperty(name: string, value: string): void };
}

export interface ThemeMetaTarget {
  setAttribute(name: string, value: string): void;
}

export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const HEX_PATTERN = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

/** Converts a six-digit hex colour to the space separated channel triple the `--c-*` tokens use. */
export function hexToChannels(hex: string): string | null {
  const match = HEX_PATTERN.exec(hex);
  if (!match) return null;
  return [match[1], match[2], match[3]]
    .map((part) => Number.parseInt(part ?? "0", 16))
    .join(" ");
}

/** True for a complete six-digit hex colour (what the server accepts). */
export function isHexColor(value: string): boolean {
  return HEX_PATTERN.test(value);
}

/** Sets every `--c-*` token on the root element (CSSOM, so it stays CSP-safe) and the PWA theme-color meta. */
export function applyThemeColors(
  colors: Readonly<Record<ThemeColorKey, string>>,
  root: ThemeStyleTarget,
  meta: ThemeMetaTarget | null,
): void {
  for (const key of THEME_COLOR_KEYS) {
    const channels = hexToChannels(colors[key]);
    if (channels !== null) root.style.setProperty(`--c-${key}`, channels);
  }
  if (meta !== null) meta.setAttribute("content", colors.canvas);
}

/** Applies admin overrides merged over the defaults. */
export function applyThemeOverrides(
  overrides: ThemeColors,
  root: ThemeStyleTarget,
  meta: ThemeMetaTarget | null,
): void {
  applyThemeColors(resolveThemeColors(overrides), root, meta);
}

/** Reads the cached overrides; anything malformed is dropped (and logged) rather than applied. */
export function readCachedTheme(
  storage: ThemeStorage | null,
): ThemeColors | null {
  if (storage === null) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(THEME_CACHE_KEY);
  } catch (error) {
    console.warn(
      "theme cache unreadable",
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = ThemeColorsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    console.warn("theme cache ignored: invalid colours");
  } catch (error) {
    console.warn(
      "theme cache ignored: invalid JSON",
      error instanceof Error ? error.message : "",
    );
  }
  return null;
}

export function writeCachedTheme(
  storage: ThemeStorage | null,
  overrides: ThemeColors,
): void {
  if (storage === null) return;
  try {
    if (Object.keys(overrides).length === 0) {
      storage.removeItem(THEME_CACHE_KEY);
    } else {
      storage.setItem(THEME_CACHE_KEY, JSON.stringify(overrides));
    }
  } catch (error) {
    console.warn(
      "theme cache not saved",
      error instanceof Error ? error.message : "unknown error",
    );
  }
}

export interface ThemeBootEnvironment {
  readonly root: ThemeStyleTarget;
  readonly meta: ThemeMetaTarget | null;
  readonly storage: ThemeStorage | null;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Boot strategy: synchronously apply the cached overrides before first paint (no flash on repeat
 * visits), then fetch `/api/theme` and re-apply and re-cache so admin changes reach every device.
 * A failed fetch keeps whatever is already applied.
 */
export async function bootTheme(env: ThemeBootEnvironment): Promise<void> {
  const cached = readCachedTheme(env.storage);
  if (cached !== null) applyThemeOverrides(cached, env.root, env.meta);
  try {
    const theme = await fetchTheme(env.fetchImpl);
    applyThemeOverrides(theme.colors, env.root, env.meta);
    writeCachedTheme(env.storage, theme.colors);
  } catch (error) {
    console.warn(
      "theme fetch failed; keeping current colours",
      error instanceof Error ? error.message : "",
    );
  }
}

/** Browser wiring used by main.tsx. */
export function bootThemeInBrowser(): Promise<void> {
  let storage: ThemeStorage | null = null;
  try {
    storage = window.localStorage;
  } catch (error) {
    console.warn(
      "localStorage unavailable",
      error instanceof Error ? error.message : "",
    );
  }
  return bootTheme({
    root: document.documentElement,
    meta: document.querySelector('meta[name="theme-color"]'),
    storage,
  });
}
