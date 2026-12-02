type PhotoMime = "image/png" | "image/jpeg" | "image/webp";
type Dimensions = { width: number; height: number };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

export function detectPhoto(name: string, bytes: Buffer): PhotoMime | undefined {
  if (name.endsWith(".png") && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  if (/\.jpe?g$/.test(name) && bytes.subarray(0, 3).equals(JPEG_SIGNATURE)) return "image/jpeg";
  if (name.endsWith(".webp") && bytes.toString("latin1", 0, 4) === "RIFF" &&
      bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
}

function pngDimensions(bytes: Buffer): Dimensions | undefined {
  // The first chunk must be the 13-byte IHDR (plus its length, name and CRC).
  if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString("latin1", 12, 16) !== "IHDR") return;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width > 0x7fffffff || height > 0x7fffffff) return;
  return { width, height };
}

function jpegDimensions(bytes: Buffer): Dimensions | undefined {
  // Walk the segments after SOI. SOF markers are C0–CF except DHT, JPG and DAC.
  let offset = 2;
  while (bytes[offset++] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0x01) continue; // TEM has no length field.
    if (marker === undefined || marker === 0x00 || (marker >= 0xd0 && marker <= 0xda)) return;
    if (offset + 2 > bytes.length) return;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8) return;
      const components = bytes[offset + 7]!;
      if (!components || length !== 8 + 3 * components) return;
      return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
}

function webpDimensions(bytes: Buffer): Dimensions | undefined {
  if (bytes.length < 20) return;
  const end = bytes.readUInt32LE(4) + 8;
  const size = bytes.readUInt32LE(16);
  // In each WebP variant the first chunk carries the dimensions.
  if (end > bytes.length || 20 + size + (size % 2) > end) return;
  switch (bytes.toString("latin1", 12, 16)) {
    case "VP8 ": // Lossy keyframe: frame tag, 3-byte start code, 14-bit dimensions.
      if (size < 10 || (bytes[20]! & 1) || bytes.readUIntLE(23, 3) !== 0x2a019d) return;
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    case "VP8L": { // Lossless: signature and packed 14-bit dimensions minus one.
      if (size < 5 || bytes[20] !== 0x2f) return;
      const bits = bytes.readUInt32LE(21);
      if (bits >>> 29) return; // Unsupported version.
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case "VP8X": // Extended: canvas dimensions as 24-bit integers minus one.
      if (size !== 10) return;
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
}

/** Reads only the dimension header; never decodes the compressed pixels. */
export function photoDimensions(bytes: Buffer, mime: PhotoMime): Dimensions | undefined {
  const dimensions = mime === "image/png" ? pngDimensions(bytes)
    : mime === "image/jpeg" ? jpegDimensions(bytes) : webpDimensions(bytes);
  return dimensions?.width && dimensions.height ? dimensions : undefined;
}
