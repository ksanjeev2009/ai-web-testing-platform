/**
 * Secret redaction and untrusted-content sanitization utilities.
 * Ensures API keys, tokens, cookies, credentials, and control characters
 * never appear in logs, reports, or AI analysis prompts.
 */

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "auth",
  "authorization",
  "apikey",
  "api_key",
  "api-key",
  "key",
  "secret",
  "client_secret",
  "password",
  "passwd",
  "pwd",
  "pass",
  "session",
  "sessionid",
  "session_id",
  "sid",
  "sig",
  "signature",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
  "code",
  "jwt",
  "cookie",
]);

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  // Authorization Bearer/Basic headers
  [/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi, "$1 [REDACTED]"],
  // Cookie / Set-Cookie header snippets
  [/\b(Cookie|Set-Cookie)\s*[:=]\s*[^\r\n;]+/gi, "$1: [REDACTED]"],
  // JWT-shaped strings
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]"],
  // Common provider API key prefixes
  [/\b(sk|pk|rk)_[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_KEY]"],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, "[REDACTED_GOOGLE_KEY]"],
  [/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\bgsk_[A-Za-z0-9]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  // Inline key=value / key: value secrets
  [
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret|auth[_-]?token|token)\b(\s*[:=]\s*["']?)([^\s"',;&}]+)/gi,
    "$1$2[REDACTED]",
  ],
];

/**
 * Removes ASCII control characters (except standard whitespace) and truncates safely.
 */
export function sanitizeText(input: string, maxLength = 500): string {
  const withoutControls = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  const redacted = redactSecrets(withoutControls);
  if (redacted.length <= maxLength) {
    return redacted;
  }
  return `${redacted.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * Redacts common secret patterns and credential formats from any string.
 */
export function redactSecrets(input: string): string {
  let output = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

/**
 * Strips embedded credentials and redacts sensitive query parameters from a URL string.
 */
export function sanitizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "REDACTED");
      }
    }
    if (parsed.hash && parsed.hash.length > 1) {
      const hashContent = parsed.hash.slice(1);
      if (/access_token=|id_token=|token=|secret=|api_key=/i.test(hashContent)) {
        parsed.hash = "#REDACTED";
      }
    }
    return redactSecrets(parsed.toString());
  } catch {
    return sanitizeText(rawUrl, 300);
  }
}

/**
 * Produces a filesystem-safe slug for artifact filenames.
 */
export function toSafeFilename(input: string, maxLength = 60): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
  const truncated = cleaned.slice(0, maxLength);
  return truncated.length > 0 ? truncated : "item";
}
