/**
 * Harmless deterministic binary fixtures for Agent 3 tests.
 * No real user files, no executable payloads, zero external dependencies.
 */

// Minimal valid 1x1 transparent PNG (68 bytes).
export const VALID_PNG_BYTES = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  )
);

// Minimal JPEG header bytes for MIME/magic-byte fixture tests.
export const VALID_JPEG_HEADER_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

// Minimal harmless PDF payload.
export const VALID_PDF_BYTES = new Uint8Array(
  Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "ascii")
);

// Minimal WAV header bytes (RIFF....WAVE).
export const VALID_WAV_HEADER_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
]);

// Minimal MP4 ftyp box header bytes.
export const VALID_MP4_HEADER_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
]);

// Harmless corrupted bytes claiming to be PNG.
export const CORRUPTED_PNG_BYTES = new Uint8Array(Buffer.from("not-a-real-png-binary", "utf8"));

// Empty file bytes.
export const EMPTY_FILE_BYTES = new Uint8Array(0);

// Harmless text bytes.
export const SAMPLE_TEXT_BYTES = new Uint8Array(Buffer.from("hello upload fixture", "utf8"));

// Create deterministic zero-filled buffer of exact size (boundary tests).
export function createSizedDummyBytes(sizeBytes: number): Uint8Array {
  return new Uint8Array(sizeBytes).fill(0x41);
}
