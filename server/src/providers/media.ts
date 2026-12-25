/** Image types a proxied cover or art response may be served as. SVG is deliberately excluded. */
export const SAFE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
]);

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The body is already closed or errored; there is nothing left to release.
  }
}

function sniffRasterImageType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buffer.length >= 6) {
    const gifHeader = buffer.toString('ascii', 0, 6);
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
      return 'image/gif';
    }
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const boxSize = buffer.readUInt32BE(0);
    if (boxSize === 0 || boxSize >= 12) {
      const majorBrand = buffer.toString('ascii', 8, 12);
      if (majorBrand === 'avif' || majorBrand === 'avis') {
        return 'image/avif';
      }
      const ftypEnd = boxSize === 0 ? buffer.length : Math.min(buffer.length, boxSize);
      for (let offset = 16; offset + 4 <= ftypEnd; offset += 4) {
        const brand = buffer.toString('ascii', offset, offset + 4);
        if (brand === 'avif' || brand === 'avis') {
          return 'image/avif';
        }
      }
    }
  }
  return null;
}

export interface ImageResponse {
  readonly buffer: Buffer;
  readonly contentType: string;
  readonly etag?: string;
  readonly lastModified?: string;
}

/**
 * Reads an upstream image response into memory. Returns null (and releases the body) when the
 * content type is not a safe raster image (sniffing magic bytes when content-type is empty or
 * `application/octet-stream`), the declared length exceeds `maxBytes`, or the body is empty or
 * larger than `maxBytes`.
 */
export async function readImageResponse(
  response: Response,
  maxBytes: number,
): Promise<ImageResponse | null> {
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const needsSniff = contentType === '' || contentType === 'application/octet-stream';
  if (!needsSniff && !SAFE_IMAGE_TYPES.has(contentType)) {
    await discardBody(response);
    return null;
  }
  const declared = Number.parseInt(response.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discardBody(response);
    return null;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength === 0 || buffer.byteLength > maxBytes) {
    return null;
  }
  const etag = response.headers.get('etag')?.trim();
  const lastModified = response.headers.get('last-modified')?.trim();
  const cacheMeta = {
    ...(etag ? { etag } : {}),
    ...(lastModified ? { lastModified } : {}),
  };
  if (needsSniff) {
    const sniffed = sniffRasterImageType(buffer);
    if (!sniffed) {
      return null;
    }
    return { buffer, contentType: sniffed, ...cacheMeta };
  }
  return { buffer, contentType, ...cacheMeta };
}

/** Builds an `attachment` Content-Disposition value that is valid for any filename. */
export function contentDisposition(filename: string, fallback = 'download'): string {
  const stripped = filename.replace(/[\r\n\0]/g, '');
  const ascii = stripped.replace(/[^\x20-\x7e]/g, '_').replace(/["\\/;]/g, '_').trim();
  const encoded = encodeURIComponent(stripped).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii.length > 0 ? ascii : fallback}"; filename*=UTF-8''${encoded}`;
}
