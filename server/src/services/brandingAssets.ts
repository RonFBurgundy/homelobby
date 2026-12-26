import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { BrandingResponse } from '@homelobby/shared';
import { deleteSetting, readSetting, writeSetting } from '../db/appSettings.js';

export const BRANDING_SETTINGS_KEY = 'branding';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_LOGIN_ART_BYTES = 10 * 1024 * 1024;

const StoredAssetSchema = z.object({
  file: z.string(),
  mime: z.string(),
});

const StoredSchema = z.object({
  logo: StoredAssetSchema.nullable(),
  loginArt: StoredAssetSchema.nullable(),
  logoScale: z.number().min(0.5).max(2.5).default(1),
});
type Stored = z.infer<typeof StoredSchema>;

export class BrandingAssetError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'BrandingAssetError';
    this.statusCode = statusCode;
  }
}

export interface BrandingAssets {
  logoUrl(): string | null;
  loginArtUrl(): string | null;
  logoScale(): number;
  setLogo(buffer: Buffer, mime: string): BrandingResponse;
  setLoginArt(buffer: Buffer, mime: string): BrandingResponse;
  setLogoScale(scale: number): BrandingResponse;
  resetLogo(): BrandingResponse;
  resetLoginArt(): BrandingResponse;
  asset(file: string): { buffer: Buffer; mime: string } | null;
}

export interface CreateBrandingAssetsOptions {
  readonly dataDir: string;
  readonly fallbackLogoUrl: string | undefined;
  readonly db?: Database.Database;
  readonly logger?: {
    warn(obj: object, msg: string): void;
  };
}

const ALLOWED_SVG_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'use',
  'filter',
  'feGaussianBlur',
  'feMerge',
  'feMergeNode',
  'style',
  'title',
  'desc',
  'animate',
  'animateTransform',
  'animateMotion',
  'set',
]);

const FORBIDDEN_SVG_ELEMENTS_LOWER = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
]);

const URL_ATTRS_LOWER = new Set(['href', 'xlink:href', 'src', 'data']);

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos|colon|tab|newline);/g, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'amp') return '&';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'colon') return ':';
    if (lower === 'tab') return '\t';
    if (lower === 'newline') return '\n';
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function hasDangerousScheme(rawValue: string): boolean {
  const decoded = decodeXmlEntities(rawValue);
  // Strip ASCII whitespace and control characters that browsers ignore in URL schemes.
  let normalized = '';
  for (let i = 0; i < decoded.length; i += 1) {
    const code = decoded.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) {
      normalized += decoded[i];
    }
  }
  const lower = normalized.toLowerCase();
  return (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('http://') ||
    lower.startsWith('https://')
  );
}

function hasDangerousCss(rawCss: string): boolean {
  const decoded = decodeXmlEntities(rawCss).toLowerCase();
  if (decoded.includes('javascript:') || decoded.includes('expression(') || decoded.includes('@import')) {
    return true;
  }
  const urlMatches = decoded.matchAll(/url\s*\(\s*(['"]?)([^)'"]*)\1\s*\)/g);
  for (const match of urlMatches) {
    const target = (match[2] ?? '').trim();
    if (target.length > 0 && !target.startsWith('#') && hasDangerousScheme(target)) {
      return true;
    }
  }
  return false;
}

interface ParsedAttr {
  readonly name: string;
  readonly value: string;
}

function parseAttributes(attrText: string): { ok: true; attrs: ParsedAttr[] } | { ok: false; reason: string } {
  const attrs: ParsedAttr[] = [];
  let i = 0;
  const len = attrText.length;

  while (i < len) {
    while (i < len && /\s/.test(attrText[i] ?? '')) i += 1;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrText[i] ?? '')) i += 1;
    const name = attrText.slice(nameStart, i);
    if (!name) break;

    while (i < len && /\s/.test(attrText[i] ?? '')) i += 1;
    let value = '';
    if (attrText[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(attrText[i] ?? '')) i += 1;
      const quote = attrText[i];
      if (quote === '"' || quote === "'") {
        i += 1;
        const valStart = i;
        while (i < len && attrText[i] !== quote) i += 1;
        if (i >= len) {
          return { ok: false, reason: `Unterminated attribute value for ${name}` };
        }
        value = attrText.slice(valStart, i);
        i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(attrText[i] ?? '')) i += 1;
        value = attrText.slice(valStart, i);
      }
    }

    attrs.push({ name, value });
  }

  return { ok: true, attrs };
}

function stripTagNamePrefix(tagName: string): string {
  const colonIdx = tagName.indexOf(':');
  return colonIdx >= 0 ? tagName.slice(colonIdx + 1) : tagName;
}

export function sanitizeSvg(input: Buffer): { ok: true; data: Buffer } | { ok: false; reason: string } {
  if (input.length === 0) {
    return { ok: false, reason: 'SVG is empty' };
  }
  if (input.includes(0)) {
    return { ok: false, reason: 'SVG contains NUL bytes' };
  }

  const raw = input.toString('utf8');
  const lowerRaw = raw.toLowerCase();
  if (lowerRaw.includes('<!doctype') || lowerRaw.includes('<!entity') || lowerRaw.includes('<![cdata[')) {
    return { ok: false, reason: 'SVG contains forbidden DOCTYPE, ENTITY, or CDATA declaration' };
  }

  // Strip XML comments and processing instructions (e.g. <?xml ...?>) before tokenizing tags.
  // Repeat until stable so nested sequences such as `<!<!---->-->` cannot reassemble into markup.
  let withoutCommentsAndPi = raw;
  let stable = false;
  for (let pass = 0; pass < 10; pass += 1) {
    const next = withoutCommentsAndPi
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\?[\s\S]*?\?>/g, '');
    if (next === withoutCommentsAndPi) {
      stable = true;
      break;
    }
    withoutCommentsAndPi = next;
  }
  if (!stable) {
    return { ok: false, reason: 'SVG contains nested comments or processing instructions' };
  }
  if (withoutCommentsAndPi.includes('<!--') || withoutCommentsAndPi.includes('<?')) {
    return { ok: false, reason: 'SVG contains an unterminated comment or processing instruction' };
  }

  const out: string[] = [];
  // Stack tracks whether each open element is being kept (true) or stripped (false).
  const stack: Array<{ tag: string; keep: boolean; isStyle: boolean }> = [];
  let hasRootSvg = false;
  let pos = 0;

  while (pos < withoutCommentsAndPi.length) {
    const lt = withoutCommentsAndPi.indexOf('<', pos);
    if (lt === -1) {
      const text = withoutCommentsAndPi.slice(pos);
      const top = stack[stack.length - 1];
      if (top?.keep) {
        if (top.isStyle && hasDangerousCss(text)) {
          return { ok: false, reason: 'SVG style contains forbidden URL or expression' };
        }
        out.push(text);
      }
      break;
    }

    if (lt > pos) {
      const text = withoutCommentsAndPi.slice(pos, lt);
      const top = stack[stack.length - 1];
      if (top?.keep) {
        if (top.isStyle && hasDangerousCss(text)) {
          return { ok: false, reason: 'SVG style contains forbidden URL or expression' };
        }
        out.push(text);
      }
    }

    // Find the closing '>' outside of quoted attribute values.
    let gt = -1;
    let inQuote: '"' | "'" | null = null;
    for (let i = lt + 1; i < withoutCommentsAndPi.length; i += 1) {
      const ch = withoutCommentsAndPi[i];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = i;
        break;
      }
    }
    if (gt === -1) {
      return { ok: false, reason: 'Malformed XML tag in SVG' };
    }

    const token = withoutCommentsAndPi.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!token) {
      return { ok: false, reason: 'Empty XML tag in SVG' };
    }

    if (token.startsWith('!')) {
      return { ok: false, reason: 'SVG contains forbidden declaration' };
    }

    if (token.startsWith('/')) {
      const closeName = stripTagNamePrefix(token.slice(1).trim());
      const top = stack.pop();
      if (!top || top.tag !== closeName) {
        return { ok: false, reason: `Mismatched closing tag </${closeName}>` };
      }
      if (top.keep) {
        out.push(`</${top.tag}>`);
      }
      continue;
    }

    const selfClosing = token.endsWith('/');
    const body = selfClosing ? token.slice(0, -1).trim() : token;
    const spaceIdx = body.search(/\s/);
    const rawTagName = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
    const attrText = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1);
    const tagName = stripTagNamePrefix(rawTagName);
    const tagLower = tagName.toLowerCase();

    if (FORBIDDEN_SVG_ELEMENTS_LOWER.has(tagLower)) {
      return { ok: false, reason: `SVG contains forbidden element <${tagName}>` };
    }

    const parsedAttrs = parseAttributes(attrText);
    if (!parsedAttrs.ok) {
      return { ok: false, reason: parsedAttrs.reason };
    }

    for (const attr of parsedAttrs.attrs) {
      const attrLower = attr.name.toLowerCase();
      if (attrLower.startsWith('on')) {
        return { ok: false, reason: `SVG contains forbidden event handler attribute ${attr.name}` };
      }
      if (URL_ATTRS_LOWER.has(attrLower)) {
        const decodedTrimmed = decodeXmlEntities(attr.value).trim();
        if (hasDangerousScheme(attr.value)) {
          return { ok: false, reason: `SVG contains forbidden URL scheme in ${attr.name}` };
        }
        if (tagLower === 'use' && !decodedTrimmed.startsWith('#')) {
          return { ok: false, reason: 'SVG <use> element must reference a local #fragment' };
        }
      }
      if (attrLower === 'style' && hasDangerousCss(attr.value)) {
        return { ok: false, reason: 'SVG inline style contains forbidden URL or expression' };
      }
    }

    const parentKept = stack.length === 0 || (stack[stack.length - 1]?.keep ?? false);
    const keep = parentKept && ALLOWED_SVG_ELEMENTS.has(tagName);

    if (keep) {
      if (tagName === 'svg') {
        hasRootSvg = true;
      }
      const attrOut = parsedAttrs.attrs
        .map((attr) => ` ${attr.name}="${escapeXmlAttr(decodeXmlEntities(attr.value))}"`)
        .join('');
      out.push(`<${tagName}${attrOut}${selfClosing ? ' /' : ''}>`);
    }

    if (!selfClosing) {
      stack.push({ tag: tagName, keep, isStyle: tagName === 'style' });
    }
  }

  if (stack.length > 0) {
    return { ok: false, reason: 'Unclosed XML element in SVG' };
  }
  if (!hasRootSvg) {
    return { ok: false, reason: 'Missing <svg> root element' };
  }

  return { ok: true, data: Buffer.from(out.join(''), 'utf8') };
}

function isSvgInput(buffer: Buffer, mime: string): boolean {
  if (mime.toLowerCase().split(';')[0]?.trim() === 'image/svg+xml') {
    return true;
  }
  const head = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  return head.startsWith('<svg') || head.startsWith('<?xml');
}

function detectRaster(buffer: Buffer): { ext: string; mime: string } | null {
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
    return { ext: '.gif', mime: 'image/gif' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

function validateAndNormalizeAsset(
  buffer: Buffer,
  mime: string,
  maxBytes: number,
): { buffer: Buffer; ext: string; mime: string } {
  if (buffer.length === 0) {
    throw new BrandingAssetError('Uploaded file is empty', 400);
  }
  if (buffer.length > maxBytes) {
    throw new BrandingAssetError(`Uploaded file exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`, 400);
  }
  if (isSvgInput(buffer, mime)) {
    const sanitized = sanitizeSvg(buffer);
    if (!sanitized.ok) {
      throw new BrandingAssetError(`Invalid SVG: ${sanitized.reason}`, 400);
    }
    return { buffer: sanitized.data, ext: '.svg', mime: 'image/svg+xml' };
  }
  const raster = detectRaster(buffer);
  if (!raster) {
    throw new BrandingAssetError('Unsupported image format; expected SVG, PNG, JPEG, GIF, or WebP', 400);
  }
  return { buffer, ext: raster.ext, mime: raster.mime };
}

function assetPublicUrl(file: string): string {
  return `/api/branding/asset/${encodeURIComponent(file)}`;
}

export function createBrandingAssets(opts: CreateBrandingAssetsOptions): BrandingAssets {
  const { dataDir, fallbackLogoUrl, db, logger } = opts;
  const brandingDir = path.resolve(dataDir, 'branding');
  fs.mkdirSync(brandingDir, { recursive: true });
  // Files already reported missing: one warning each per process, not one per page load.
  const warnedMissing = new Set<string>();

  const loaded = db
    ? readSetting(db, BRANDING_SETTINGS_KEY, StoredSchema, (err) => {
        logger?.warn({ component: 'branding', key: BRANDING_SETTINGS_KEY, err: err.message }, 'Ignoring unreadable branding settings');
      })
    : null;
  let state: Stored = loaded
    ? { ...loaded, logoScale: loaded.logoScale ?? 1 }
    : { logo: null, loginArt: null, logoScale: 1 };

  const currentResponse = (): BrandingResponse => ({
    logoUrl: state.logo ? assetPublicUrl(state.logo.file) : (fallbackLogoUrl ?? null),
    loginArtUrl: state.loginArt ? assetPublicUrl(state.loginArt.file) : null,
    logoScale: state.logoScale ?? 1,
  });

  const persist = (next: Stored): void => {
    if (!db) {
      state = next;
      return;
    }
    if (next.logo === null && next.loginArt === null && (next.logoScale ?? 1) === 1) {
      deleteSetting(db, BRANDING_SETTINGS_KEY);
    } else {
      writeSetting(db, BRANDING_SETTINGS_KEY, next);
    }
    state = next;
  };

  const removeIfUnused = (file: string | undefined, next: Stored): void => {
    if (!file) return;
    if (next.logo?.file === file || next.loginArt?.file === file) return;
    const target = path.resolve(brandingDir, file);
    if (!target.startsWith(brandingDir + path.sep)) return;
    try {
      fs.unlinkSync(target);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        logger?.warn(
          { component: 'branding', file, err: err instanceof Error ? err.message : 'Unknown error' },
          'Failed to remove previous branding asset',
        );
      }
    }
  };

  const setSlot = (
    slot: 'logo' | 'loginArt',
    buffer: Buffer,
    mime: string,
    maxBytes: number,
  ): BrandingResponse => {
    const validated = validateAndNormalizeAsset(buffer, mime, maxBytes);
    const sha = crypto.createHash('sha256').update(validated.buffer).digest('hex');
    const file = `${sha}${validated.ext}`;
    const target = path.resolve(brandingDir, file);
    if (!target.startsWith(brandingDir + path.sep)) {
      throw new BrandingAssetError('Invalid branding asset path', 400);
    }
    fs.writeFileSync(target, validated.buffer);

    const prevFile = state[slot]?.file;
    const next: Stored = {
      ...state,
      [slot]: { file, mime: validated.mime },
    };
    persist(next);
    if (prevFile && prevFile !== file) {
      removeIfUnused(prevFile, next);
    }
    return currentResponse();
  };

  const resetSlot = (slot: 'logo' | 'loginArt'): BrandingResponse => {
    const prevFile = state[slot]?.file;
    const next: Stored = {
      ...state,
      [slot]: null,
    };
    persist(next);
    removeIfUnused(prevFile, next);
    return currentResponse();
  };

  return {
    logoUrl: () => currentResponse().logoUrl,
    loginArtUrl: () => currentResponse().loginArtUrl,
    logoScale: () => currentResponse().logoScale,
    setLogo: (buffer, mime) => setSlot('logo', buffer, mime, MAX_LOGO_BYTES),
    setLoginArt: (buffer, mime) => setSlot('loginArt', buffer, mime, MAX_LOGIN_ART_BYTES),
    setLogoScale: (scale) => {
      persist({ ...state, logoScale: scale });
      return currentResponse();
    },
    resetLogo: () => resetSlot('logo'),
    resetLoginArt: () => resetSlot('loginArt'),
    asset(file) {
      if (!file || file.includes('..') || path.basename(file) !== file) {
        return null;
      }
      const match =
        state.logo?.file === file ? state.logo : state.loginArt?.file === file ? state.loginArt : null;
      if (!match) {
        return null;
      }
      const resolved = path.resolve(brandingDir, file);
      if (!resolved.startsWith(brandingDir + path.sep)) {
        return null;
      }
      try {
        const buffer = fs.readFileSync(resolved);
        return { buffer, mime: match.mime };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          if (!warnedMissing.has(file)) {
            warnedMissing.add(file);
            logger?.warn(
              { component: 'branding', file },
              'Branding file is missing from the data volume; re-upload it in Settings > Branding',
            );
          }
        } else {
          logger?.warn(
            { component: 'branding', file, code, err: message },
            'Failed to read branding asset from disk',
          );
        }
        return null;
      }
    },
  };
}
