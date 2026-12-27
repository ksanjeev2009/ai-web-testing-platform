/**
 * Safe response parsing and JSON path lookup utilities.
 * Protects against prototype-pollution keys and treats all response data as untrusted.
 */

import type { JsonValueType } from "../types.js";

const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface JsonParseOutcome {
  ok: boolean;
  value?: unknown;
  errorMessage?: string;
}

export function parseJsonSafely(bodyText: string): JsonParseOutcome {
  if (bodyText.trim().length === 0) {
    return { ok: false, errorMessage: "Response body is empty." };
  }
  try {
    return { ok: true, value: JSON.parse(bodyText) as unknown };
  } catch (err) {
    return {
      ok: false,
      errorMessage: err instanceof Error ? err.message : "Malformed JSON response.",
    };
  }
}

export function getJsonPath(root: unknown, pathExpr: string): { found: boolean; value: unknown } {
  const segments = pathExpr
    .split(".")
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return { found: false, value: undefined };
  }

  let current: unknown = root;
  for (const segment of segments) {
    if (FORBIDDEN_PATH_KEYS.has(segment)) {
      return { found: false, value: undefined };
    }
    if (current === null || current === undefined || typeof current !== "object") {
      return { found: false, value: undefined };
    }
    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[idx];
      continue;
    }
    const record = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, segment)) {
      return { found: false, value: undefined };
    }
    current = record[segment];
  }

  return { found: current !== undefined, value: current };
}

export function detectJsonValueType(value: unknown): JsonValueType {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "object";
}
