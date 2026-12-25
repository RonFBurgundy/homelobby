const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

export interface SafeHrefOptions {
  /** Additional lowercase URL schemes with trailing colon (e.g. `APP_LINK_SCHEMES`) to allow beyond `http:`/`https:`. */
  readonly extraSchemes?: readonly string[];
}

/**
 * Validates an upstream or user-supplied URL before placing it in an `<a href>`.
 * Allows same-origin relative paths (`/` without `//` or `/\`), `http:` / `https:` URLs,
 * and any explicitly opted-in schemes in `options.extraSchemes`.
 * Rejects control characters and all other schemes (`javascript:`, `data:`, `vbscript:`, etc.).
 */
export function safeHref(raw: string | null | undefined, options?: SafeHrefOptions): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || CONTROL_CHARS_RE.test(trimmed)) {
    return undefined;
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
      return undefined;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      options?.extraSchemes?.includes(parsed.protocol)
    ) {
      return trimmed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
