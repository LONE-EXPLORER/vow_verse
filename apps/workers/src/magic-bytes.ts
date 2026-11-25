import { createHash } from "node:crypto";
import type { AllowedPhotoMime } from "@vowverse/contracts";

const HEIF_BRANDS = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "mif1",
  "msf1",
]);

/**
 * Inspect actual file magic bytes rather than trusting client-supplied MIME
 * headers or filename extensions. Blocks spoofed HTML/SVG/script uploads.
 */
export function detectImageMagicBytes(
  bytes: Uint8Array,
): AllowedPhotoMime | null {
  if (!bytes || bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // HEIC / HEIF: ISO BMFF "ftyp" at byte offset 4 with compatible brand
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const majorBrand = Buffer.from(bytes.subarray(8, 12)).toString("ascii");
    if (HEIF_BRANDS.has(majorBrand)) {
      return majorBrand.startsWith("hei") ? "image/heic" : "image/heif";
    }
    // Check compatible brands inside the ftyp box (up to first 64 bytes)
    const boxSize = Math.min(bytes.length, 64);
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
      const brand = Buffer.from(bytes.subarray(offset, offset + 4)).toString(
        "ascii",
      );
      if (HEIF_BRANDS.has(brand)) {
        return brand.startsWith("hei") ? "image/heic" : "image/heif";
      }
    }
  }

  return null;
}

export function isCompatiblePhotoMime(
  declared: AllowedPhotoMime,
  detected: AllowedPhotoMime,
): boolean {
  if (declared === detected) return true;
  // HEIC and HEIF share the same ISO BMFF container family across iOS/Android
  if (
    (declared === "image/heic" || declared === "image/heif") &&
    (detected === "image/heic" || detected === "image/heif")
  ) {
    return true;
  }
  return false;
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function extensionForMime(mime: AllowedPhotoMime): string {
  switch (mime) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "image/heif":
      return "heif";
  }
}
