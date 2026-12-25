export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
}

function readUInt16BE(buf: Uint8Array, offset: number): number {
  return ((buf[offset] ?? 0) << 8) | (buf[offset + 1] ?? 0);
}

function readUInt16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] ?? 0) | ((buf[offset + 1] ?? 0) << 8);
}

function readUInt32BE(buf: Uint8Array, offset: number): number {
  return (
    (((buf[offset] ?? 0) << 24) |
      ((buf[offset + 1] ?? 0) << 16) |
      ((buf[offset + 2] ?? 0) << 8) |
      (buf[offset + 3] ?? 0)) >>>
    0
  );
}

function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] ?? 0) |
      ((buf[offset + 1] ?? 0) << 8) |
      ((buf[offset + 2] ?? 0) << 16) |
      ((buf[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function matchesBytes(buf: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (offset + expected.length > buf.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (buf[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

function validDimensions(width: number, height: number): ImageDimensions | null {
  if (width > 0 && height > 0) {
    return { width, height };
  }
  return null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const IHDR_TAG = [0x49, 0x48, 0x44, 0x52] as const;

function readPngDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 24) {
    return null;
  }
  if (!matchesBytes(buf, 0, PNG_SIGNATURE) || !matchesBytes(buf, 12, IHDR_TAG)) {
    return null;
  }
  const width = readUInt32BE(buf, 16);
  const height = readUInt32BE(buf, 20);
  return validDimensions(width, height);
}

const GIF87A = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const;
const GIF89A = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const;

function readGifDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 10) {
    return null;
  }
  if (!matchesBytes(buf, 0, GIF87A) && !matchesBytes(buf, 0, GIF89A)) {
    return null;
  }
  const width = readUInt16LE(buf, 6);
  const height = readUInt16LE(buf, 8);
  return validDimensions(width, height);
}

const RIFF_TAG = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_TAG = [0x57, 0x45, 0x42, 0x50] as const;
const VP8_TAG = [0x56, 0x50, 0x38, 0x20] as const;
const VP8L_TAG = [0x56, 0x50, 0x38, 0x4c] as const;
const VP8X_TAG = [0x56, 0x50, 0x38, 0x58] as const;

function readWebpDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 20) {
    return null;
  }
  if (!matchesBytes(buf, 0, RIFF_TAG) || !matchesBytes(buf, 8, WEBP_TAG)) {
    return null;
  }

  // VP8 lossy bitstream
  if (matchesBytes(buf, 12, VP8_TAG)) {
    if (buf.length < 30) {
      return null;
    }
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) {
      return null;
    }
    const width = readUInt16LE(buf, 26) & 0x3fff;
    const height = readUInt16LE(buf, 28) & 0x3fff;
    return validDimensions(width, height);
  }

  // VP8L lossless bitstream
  if (matchesBytes(buf, 12, VP8L_TAG)) {
    if (buf.length < 25 || buf[20] !== 0x2f) {
      return null;
    }
    const bits = readUInt32LE(buf, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return validDimensions(width, height);
  }

  // VP8X extended container
  if (matchesBytes(buf, 12, VP8X_TAG)) {
    if (buf.length < 30) {
      return null;
    }
    const width =
      ((buf[24] ?? 0) | ((buf[25] ?? 0) << 8) | ((buf[26] ?? 0) << 16)) + 1;
    const height =
      ((buf[27] ?? 0) | ((buf[28] ?? 0) << 8) | ((buf[29] ?? 0) << 16)) + 1;
    return validDimensions(width, height);
  }

  return null;
}

function readJpegDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 2 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }

  let offset = 2;
  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      return null;
    }
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buf.length) {
      return null;
    }

    const marker = buf[offset] ?? 0;
    offset += 1;

    if (marker === 0x00) {
      return null;
    }

    // EOI or SOS (entropy-coded scan data follows, no more frame headers)
    if (marker === 0xd9 || marker === 0xda) {
      return null;
    }

    // Standalone markers without a length field (RST0..RST7, SOI, TEM)
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }

    if (offset + 2 > buf.length) {
      return null;
    }
    const segLen = readUInt16BE(buf, offset);
    if (segLen < 2 || offset + segLen > buf.length) {
      return null;
    }

    // SOF0 (Baseline), SOF1 (Extended sequential), SOF2 (Progressive)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) {
        return null;
      }
      const height = readUInt16BE(buf, offset + 3);
      const width = readUInt16BE(buf, offset + 5);
      return validDimensions(width, height);
    }

    offset += segLen;
  }

  return null;
}

/**
 * Parses only the image header of JPEG, PNG, WebP, or GIF buffers to extract pixel dimensions.
 * Returns null for unsupported, truncated, or malformed inputs without throwing.
 */
export function readImageDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 4) {
    return null;
  }

  if (buf[0] === 0xff && buf[1] === 0xd8) {
    return readJpegDimensions(buf);
  }
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    return readPngDimensions(buf);
  }
  if (buf[0] === 0x47 && buf[1] === 0x49) {
    return readGifDimensions(buf);
  }
  if (buf[0] === 0x52 && buf[1] === 0x49) {
    return readWebpDimensions(buf);
  }

  return null;
}
