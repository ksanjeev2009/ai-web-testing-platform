/**
 * Filename sanitization, path traversal defense, MIME/extension validation,
 * and harmless magic-byte format detection.
 */

import path from "node:path";
import { sanitizeText } from "../../../browser-testing/src/index.js";
import { ApiAgentError } from "../../../api-testing/src/index.js";

const EXTENSION_TO_MIMES: Record<string, readonly string[]> = {
  ".png": ["image/png"],
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".gif": ["image/gif"],
  ".webp": ["image/webp"],
  ".svg": ["image/svg+xml"],
  ".pdf": ["application/pdf"],
  ".txt": ["text/plain"],
  ".csv": ["text/csv", "text/plain"],
  ".json": ["application/json"],
  ".mp3": ["audio/mpeg", "audio/mp3"],
  ".wav": ["audio/wav", "audio/x-wav", "audio/wave"],
  ".ogg": ["audio/ogg", "video/ogg"],
  ".mp4": ["video/mp4"],
  ".webm": ["video/webm"],
};

export function hasPathTraversal(rawFilename: string): boolean {
  if (!rawFilename) return false;
  if (rawFilename.includes("\0")) return true;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(rawFilename)) return true;
  if (/^[a-zA-Z]:[\\/]/.test(rawFilename)) return true;
  if (rawFilename.startsWith("/") || rawFilename.startsWith("\\")) return true;
  if (/%2e%2e/i.test(rawFilename) || /%2f/i.test(rawFilename) || /%5c/i.test(rawFilename)) {
    return true;
  }
  return false;
}

/**
 * Produces a safe basename preserving legitimate Unicode letters, numbers, and spaces
 * while stripping traversal paths, separators, null bytes, and control characters.
 */
export function sanitizeUploadFilename(rawFilename: string, maxLength = 120): string {
  const withoutNulls = rawFilename.replace(/[\u0000-\u001F\u007F]/g, "");
  // Strip any Windows or POSIX directory components safely.
  const base = path.posix.basename(withoutNulls.replace(/\\/g, "/"));
  const cleaned = base
    .replace(/\.\.+/g, ".")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  const safe = sanitizeText(cleaned, maxLength);
  return safe.length > 0 ? safe : "upload.bin";
}

export function assertSafeFilename(rawFilename: string, allowTraversalForSecurityTest = false): string {
  if (typeof rawFilename !== "string" || rawFilename.trim().length === 0) {
    throw new ApiAgentError(
      "INVALID_FILENAME",
      "validation",
      "Upload file specification must include a non-empty filename."
    );
  }
  if (!allowTraversalForSecurityTest && hasPathTraversal(rawFilename)) {
    throw new ApiAgentError(
      "PATH_TRAVERSAL_BLOCKED",
      "security",
      `Filename "${sanitizeUploadFilename(rawFilename)}" contains prohibited path traversal or separator characters.`
    );
  }
  return sanitizeUploadFilename(rawFilename);
}

export function validateContentTypeHeader(contentType: string): string {
  const trimmed = (contentType ?? "").trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new ApiAgentError(
      "INVALID_CONTENT_TYPE",
      "validation",
      "Invalid or malformed MIME Content-Type (must be non-empty and free of CRLF/control characters)."
    );
  }
  // Require basic type/subtype structure (e.g., image/png or application/octet-stream)
  if (!/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+(\s*;.*)?$/.test(trimmed)) {
    throw new ApiAgentError(
      "INVALID_CONTENT_TYPE",
      "validation",
      `Malformed MIME Content-Type "${sanitizeText(trimmed, 80)}". Expected "type/subtype".`
    );
  }
  return trimmed;
}

export function getLowerExtension(filename: string): string {
  return path.posix.extname(sanitizeUploadFilename(filename)).toLowerCase();
}

export function checkMimeMatchesExtension(filename: string, declaredContentType: string): boolean {
  const ext = getLowerExtension(filename);
  const mime = declaredContentType.split(";")[0]!.trim().toLowerCase();
  const allowed = EXTENSION_TO_MIMES[ext];
  if (!allowed) {
    // Unknown extension cannot be proven consistent; report mismatch only when explicitly known.
    return false;
  }
  return allowed.includes(mime);
}

/**
 * Lightweight, non-executing magic-byte format sniffer for harmless media fixtures.
 */
export function detectFormatFromBytes(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return "empty";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif";
  }
  // PDF: %PDF-
  if (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }
  // WAV: RIFF....WAVE
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return "audio/wav";
  }
  // MP4: ....ftyp
  if (
    bytes.byteLength >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return "video/mp4";
  }
  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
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
  return "unknown/binary";
}
