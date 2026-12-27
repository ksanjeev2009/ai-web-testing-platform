/**
 * Safe, bounded source file discovery with strict root-directory containment.
 *
 * Security guarantees:
 * - Resolves symlinks via `fs.realpath` and rejects anything escaping `rootDir`.
 * - Never reads `.env*` secret files (logs them only as skipped).
 * - Excludes `.git`, `node_modules`, `dist`, `artifacts`, binary files, and `.gitignore` matches.
 * - Enforces `maxFiles`, `maxFileBytes`, and `maxTotalBytes`.
 */

import { lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { ApiAgentError } from "../../../api-testing/src/index.js";
import type { ResolvedCodeAnalysisLimits, SkippedFileEntry } from "../types.js";

export const DEFAULT_EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  "artifacts",
  ".next",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
]);

export const DEFAULT_SUPPORTED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
]);

export const SECRET_SCAN_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".yml",
  ".yaml",
  ".toml",
  ".py",
  ".sh",
  ".txt",
  ".md",
]);

export interface DiscoveredFile {
  relativePath: string;
  absolutePath: string;
  extension: string;
  sizeBytes: number;
  content: string;
}

export interface DiscoveryResult {
  canonicalRoot: string;
  canonicalScope: string;
  files: DiscoveredFile[];
  skipped: SkippedFileEntry[];
  unsupportedExtensions: Record<string, number>;
  totalBytesRead: number;
}

function toPosixRelative(from: string, to: string): string {
  return path.relative(from, to).split(path.sep).join("/");
}

function isInsideRoot(candidate: string, root: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isSensitiveEnvFilename(basename: string): boolean {
  const lower = basename.toLowerCase();
  return lower === ".env" || lower.startsWith(".env.");
}

function matchesSimplePattern(relPosix: string, pattern: string, isDirectory = false): boolean {
  const normalized = pattern.trim().replace(/^\/+/, "");
  if (!normalized || normalized.startsWith("#") || normalized.startsWith("!")) return false;
  const dirOnly = normalized.endsWith("/");
  const clean = dirOnly ? normalized.slice(0, -1) : normalized;
  const segments = relPosix.split("/");
  const base = segments[segments.length - 1] ?? "";

  if (clean.includes("*")) {
    const escaped = clean
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "___GLOBSTAR___")
      .replace(/\*/g, "[^/]*")
      .replace(/___GLOBSTAR___/g, ".*");
    const regex = new RegExp(`^(?:.*/)?${escaped}(?:/.*)?$`);
    return regex.test(relPosix);
  }

  if (!clean.includes("/")) {
    if (dirOnly) {
      return (isDirectory && base === clean) || segments.slice(0, -1).includes(clean);
    }
    return segments.includes(clean) || base === clean;
  }
  return relPosix === clean || relPosix.startsWith(`${clean}/`);
}

async function loadGitignorePatterns(canonicalRoot: string): Promise<string[]> {
  try {
    const raw = await readFile(path.join(canonicalRoot, ".gitignore"), "utf8");
    return raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith("!"));
  } catch {
    return [];
  }
}

function looksBinary(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export async function discoverSourceFiles(params: {
  rootDir: string;
  scopeSubpath?: string;
  limits: ResolvedCodeAnalysisLimits;
  includeExtensions?: string[];
  excludePatterns?: string[];
  respectGitignore: boolean;
}): Promise<DiscoveryResult> {
  const { rootDir, scopeSubpath, limits, includeExtensions, excludePatterns, respectGitignore } = params;

  if (!rootDir || !rootDir.trim()) {
    throw new ApiAgentError("INVALID_CONFIG", "validation", "rootDir is required.");
  }

  let canonicalRoot: string;
  try {
    const resolved = path.resolve(rootDir);
    const rootStat = await stat(resolved);
    if (!rootStat.isDirectory()) {
      throw new ApiAgentError("INVALID_CONFIG", "validation", "rootDir must be a directory.");
    }
    canonicalRoot = await realpath(resolved);
  } catch (err) {
    if (err instanceof ApiAgentError) throw err;
    throw new ApiAgentError(
      "INVALID_CONFIG",
      "validation",
      "rootDir does not exist or is not accessible."
    );
  }

  let canonicalScope = canonicalRoot;
  if (scopeSubpath && scopeSubpath.trim()) {
    if (path.isAbsolute(scopeSubpath) || scopeSubpath.includes("..")) {
      throw new ApiAgentError(
        "SCOPE_VIOLATION",
        "security",
        "scopeSubpath must be a relative path inside rootDir without '..' segments."
      );
    }
    const candidate = path.resolve(canonicalRoot, scopeSubpath);
    if (!isInsideRoot(candidate, canonicalRoot)) {
      throw new ApiAgentError(
        "SCOPE_VIOLATION",
        "security",
        "scopeSubpath escapes the authorized rootDir."
      );
    }
    try {
      canonicalScope = await realpath(candidate);
    } catch {
      throw new ApiAgentError("INVALID_CONFIG", "validation", "scopeSubpath does not exist inside rootDir.");
    }
    if (!isInsideRoot(canonicalScope, canonicalRoot)) {
      throw new ApiAgentError(
        "SCOPE_VIOLATION",
        "security",
        "scopeSubpath symlink escapes the authorized rootDir."
      );
    }
  }

  const allowedExts =
    includeExtensions && includeExtensions.length > 0
      ? new Set(includeExtensions.map((e) => (e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`)))
      : DEFAULT_SUPPORTED_EXTENSIONS;

  const gitignorePatterns = respectGitignore ? await loadGitignorePatterns(canonicalRoot) : [];
  const allExcludes = [...gitignorePatterns, ...(excludePatterns ?? [])];

  const files: DiscoveredFile[] = [];
  const skipped: SkippedFileEntry[] = [];
  const unsupportedExtensions: Record<string, number> = {};
  let totalBytesRead = 0;

  async function walk(dirPath: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dirPath, { withFileTypes: true });
    } catch {
      skipped.push({ filePath: toPosixRelative(canonicalRoot, dirPath) || ".", reason: "directory-unreadable" });
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      const relPosix = toPosixRelative(canonicalRoot, fullPath);

      if (isSensitiveEnvFilename(entry.name)) {
        skipped.push({ filePath: relPosix, reason: "sensitive-env-file-excluded" });
        continue;
      }

      if (entry.isDirectory() && DEFAULT_EXCLUDED_DIRS.has(entry.name)) {
        skipped.push({ filePath: relPosix, reason: "excluded-directory" });
        continue;
      }

      if (allExcludes.some((p) => matchesSimplePattern(relPosix, p, entry.isDirectory()))) {
        skipped.push({ filePath: relPosix, reason: "excluded-by-pattern" });
        continue;
      }

      // Check symlink safety explicitly
      let entryStat;
      try {
        entryStat = await lstat(fullPath);
      } catch {
        skipped.push({ filePath: relPosix, reason: "stat-failed" });
        continue;
      }

      if (entryStat.isSymbolicLink()) {
        try {
          const targetReal = await realpath(fullPath);
          if (!isInsideRoot(targetReal, canonicalRoot)) {
            skipped.push({ filePath: relPosix, reason: "symlink-escapes-root" });
            continue;
          }
          // Skip symlinked directories to avoid cycles
          const targetStat = await stat(targetReal);
          if (targetStat.isDirectory()) {
            skipped.push({ filePath: relPosix, reason: "symlink-directory-skipped" });
            continue;
          }
        } catch {
          skipped.push({ filePath: relPosix, reason: "broken-symlink" });
          continue;
        }
      }

      if (entry.isDirectory()) {
        await walk(fullPath);
        continue;
      }

      if (!entry.isFile() && !entryStat.isSymbolicLink()) {
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (!allowedExts.has(ext) && !SECRET_SCAN_EXTENSIONS.has(ext)) {
        const label = ext || "(no-ext)";
        unsupportedExtensions[label] = (unsupportedExtensions[label] ?? 0) + 1;
        skipped.push({ filePath: relPosix, reason: "unsupported-extension" });
        continue;
      }

      if (files.length >= limits.maxFiles) {
        skipped.push({ filePath: relPosix, reason: "max-files-limit-reached" });
        continue;
      }

      if (entryStat.size > limits.maxFileBytes) {
        skipped.push({ filePath: relPosix, reason: "exceeds-max-file-bytes" });
        continue;
      }

      if (totalBytesRead + entryStat.size > limits.maxTotalBytes) {
        skipped.push({ filePath: relPosix, reason: "exceeds-max-total-bytes" });
        continue;
      }

      let rawBuf: Buffer;
      try {
        rawBuf = await readFile(fullPath);
      } catch {
        skipped.push({ filePath: relPosix, reason: "file-read-error" });
        continue;
      }

      if (looksBinary(rawBuf)) {
        skipped.push({ filePath: relPosix, reason: "binary-content-skipped" });
        continue;
      }

      totalBytesRead += rawBuf.length;
      files.push({
        relativePath: relPosix,
        absolutePath: fullPath,
        extension: ext,
        sizeBytes: rawBuf.length,
        content: rawBuf.toString("utf8"),
      });
    }
  }

  await walk(canonicalScope);

  return {
    canonicalRoot,
    canonicalScope,
    files,
    skipped,
    unsupportedExtensions,
    totalBytesRead,
  };
}
