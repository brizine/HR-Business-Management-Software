/** Uploaded images (employee photos, the company logo): up to 5 MB, JPEG/PNG/WebP only. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** The image type from the file's first bytes (not its name or claimed type), or null if it isn't one we accept. */
export function imageType(b: Buffer) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** A picture an email (or a web page) can show: JPEG, PNG or GIF, told from the file's first bytes. */
export function emailImageType(b: Buffer) {
  const t = imageType(b);
  if (t === "image/jpeg" || t === "image/png") return t;
  if (b.length > 6 && (b.toString("ascii", 0, 6) === "GIF87a" || b.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
  return null;
}

/** A JPEG's "which way up" mark (1 to 8) from its EXIF block; 1 when it has none. */
function jpegOrientation(b: Buffer): number {
  for (let i = 2; i + 4 < b.length && b[i] === 0xff;) {
    const marker = b[i + 1], len = b.readUInt16BE(i + 2);
    if (marker === 0xe1 && b.toString("ascii", i + 4, i + 8) === "Exif") {
      const tiff = i + 10;
      if (tiff + 8 > b.length) return 1;
      const le = b.toString("ascii", tiff, tiff + 2) === "II";
      const u16 = (at: number) => (at + 2 <= b.length ? (le ? b.readUInt16LE(at) : b.readUInt16BE(at)) : 0);
      const u32 = (at: number) => (at + 4 <= b.length ? (le ? b.readUInt32LE(at) : b.readUInt32BE(at)) : 0);
      const dir = tiff + u32(tiff + 4);
      const count = u16(dir);
      for (let n = 0; n < count && n < 200; n++) { const at = dir + 2 + n * 12; if (u16(at) === 0x0112) { const v = u16(at + 8); return v >= 1 && v <= 8 ? v : 1; } }
      return 1;
    }
    if (marker === 0xda || len < 2) break;
    i += 2 + len;
  }
  return 1;
}
/**
 * How big a JPEG, PNG or GIF is, in pixels, read from the file itself. A photo a phone saved on its side says so,
 * and is counted the way it's shown. Null when the file doesn't say.
 */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  const ok = (width: number, height: number) => (width > 0 && height > 0 && width < 65_536 && height < 65_536 ? { width, height } : null);
  const type = emailImageType(b);
  if (type === "image/png") return b.length >= 24 ? ok(b.readUInt32BE(16), b.readUInt32BE(20)) : null;
  if (type === "image/gif") return b.length >= 10 ? ok(b.readUInt16LE(6), b.readUInt16LE(8)) : null;
  if (type !== "image/jpeg") return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    // The frame headers carry the size (all but the tables that share their range).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = b.readUInt16BE(i + 5), width = b.readUInt16BE(i + 7);
      return jpegOrientation(b) >= 5 ? ok(height, width) : ok(width, height);
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
