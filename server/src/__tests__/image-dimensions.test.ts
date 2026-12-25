import { describe, expect, it } from 'vitest';
import { readImageDimensions } from '../lib/imageDimensions.js';

function buildJpegHeader(width: number, height: number, sofMarker = 0xc0): Buffer {
  // SOI + APP0 (length 16) + SOF(0/1/2) (length 11: 8-bit precision, H, W, 1 component)
  const buf = Buffer.alloc(2 + 2 + 16 + 2 + 11);
  let o = 0;
  buf[o++] = 0xff;
  buf[o++] = 0xd8; // SOI
  buf[o++] = 0xff;
  buf[o++] = 0xe0; // APP0
  buf.writeUInt16BE(16, o);
  o += 16;
  buf[o++] = 0xff;
  buf[o++] = sofMarker;
  buf.writeUInt16BE(11, o);
  buf[o + 2] = 8; // precision
  buf.writeUInt16BE(height, o + 3);
  buf.writeUInt16BE(width, o + 5);
  return buf;
}

function buildPngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function buildGifHeader(width: number, height: number, version: '87a' | '89a' = '89a'): Buffer {
  const buf = Buffer.alloc(10);
  buf.write(`GIF${version}`, 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function buildWebpVp8(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8 ', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf.writeUInt16LE(width & 0x3fff, 26);
  buf.writeUInt16LE(height & 0x3fff, 28);
  return buf;
}

function buildWebpVp8L(width: number, height: number): Buffer {
  const buf = Buffer.alloc(25);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(17, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8L', 12, 'ascii');
  buf.writeUInt32LE(5, 16);
  buf[20] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(packed >>> 0, 21);
  return buf;
}

function buildWebpVp8X(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

describe('readImageDimensions', () => {
  it('parses JPEG SOF0, SOF1, and SOF2 headers after skipping earlier segments', () => {
    expect(readImageDimensions(buildJpegHeader(340, 510, 0xc0))).toEqual({ width: 340, height: 510 });
    expect(readImageDimensions(buildJpegHeader(800, 600, 0xc1))).toEqual({ width: 800, height: 600 });
    expect(readImageDimensions(buildJpegHeader(1000, 1500, 0xc2))).toEqual({
      width: 1000,
      height: 1500,
    });
  });

  it('parses PNG IHDR dimensions', () => {
    expect(readImageDimensions(buildPngHeader(240, 360))).toEqual({ width: 240, height: 360 });
  });

  it('parses GIF87a and GIF89a dimensions', () => {
    expect(readImageDimensions(buildGifHeader(120, 180, '87a'))).toEqual({
      width: 120,
      height: 180,
    });
    expect(readImageDimensions(buildGifHeader(320, 480, '89a'))).toEqual({
      width: 320,
      height: 480,
    });
  });

  it('parses WebP VP8, VP8L, and VP8X dimensions', () => {
    expect(readImageDimensions(buildWebpVp8(340, 510))).toEqual({ width: 340, height: 510 });
    expect(readImageDimensions(buildWebpVp8L(400, 600))).toEqual({ width: 400, height: 600 });
    expect(readImageDimensions(buildWebpVp8X(1200, 1800))).toEqual({ width: 1200, height: 1800 });
  });

  it('returns null on truncated, empty, or garbage buffers without throwing', () => {
    expect(readImageDimensions(new Uint8Array(0))).toBeNull();
    expect(readImageDimensions(Buffer.from('not an image'))).toBeNull();
    expect(readImageDimensions(buildJpegHeader(340, 510).subarray(0, 10))).toBeNull();
    expect(readImageDimensions(buildPngHeader(240, 360).subarray(0, 20))).toBeNull();
    expect(readImageDimensions(buildGifHeader(120, 180).subarray(0, 8))).toBeNull();
    expect(readImageDimensions(buildWebpVp8(340, 510).subarray(0, 26))).toBeNull();
    expect(readImageDimensions(buildWebpVp8L(400, 600).subarray(0, 22))).toBeNull();
    expect(readImageDimensions(buildWebpVp8X(1200, 1800).subarray(0, 25))).toBeNull();
  });

  it('returns null for malformed segments or zero dimensions', () => {
    // JPEG with zero-length segment (segLen < 2)
    const badSeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0xff, 0xc0, 0x00, 0x0b]);
    expect(readImageDimensions(badSeg)).toBeNull();

    // JPEG hitting SOS before any SOF
    const sosOnly = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x00, 0x00]);
    expect(readImageDimensions(sosOnly)).toBeNull();

    // Zero dimensions
    expect(readImageDimensions(buildPngHeader(0, 100))).toBeNull();
    expect(readImageDimensions(buildGifHeader(100, 0))).toBeNull();
    expect(readImageDimensions(buildJpegHeader(0, 500))).toBeNull();
  });
});
