/**
 * URL validation and SSRF / target-safety enforcement.
 *
 * Enforces:
 * - http/https schemes only
 * - No embedded URL credentials (user:pass@host)
 * - Explicit target authorization confirmation
 * - Optional host / origin allowlists
 * - Blocking of loopback, private RFC1918, link-local, CGNAT, multicast,
 *   reserved, IPv6 ULA/loopback/mapped IPv4, and cloud metadata targets
 * - DNS lookup verification against resolved IPs (DNS rebinding protection)
 * - Explicit opt-in flag for loopback-only local test fixtures (default: false)
 */

import dns from "node:dns/promises";
import net from "node:net";
import { BrowserAgentError, type TargetAuthorization } from "../types.js";
import { sanitizeUrl } from "../diagnostics/redactor.js";

const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".svc.cluster.local",
];

export interface UrlValidationOptions {
  /** Required authorization object for initial target checks. */
  authorization?: TargetAuthorization;
  /** Origin of the approved primary test target (used for redirect/navigation scoping). */
  primaryOrigin?: string;
  /** Restrict hostname/origin to the authorized allowlist (default: true when primaryOrigin set). */
  enforceOriginScope?: boolean;
  /**
   * Explicitly allow loopback targets (`127.0.0.1` / `[::1]`) ONLY for controlled local
   * test fixtures. Must remain `false` in production/server deployments.
   */
  allowLoopbackForLocalTesting?: boolean;
  /** Skip DNS lookup (useful only for offline unit checks). Default: false. */
  skipDnsLookup?: boolean;
  /** Label used in error messages (e.g., "target URL", "redirect target"). */
  contextLabel?: string;
}

export interface ValidatedUrlResult {
  url: URL;
  sanitized: string;
  origin: string;
  hostname: string;
  resolvedAddresses: string[];
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function classifyIpv4(octets: number[]): "loopback" | "metadata" | "private" | "public" {
  const a = octets[0]!;
  const b = octets[1]!;

  // Cloud metadata endpoint (AWS/GCP/Azure/OpenStack/DO)
  if (a === 169 && b === 254 && octets[2] === 169 && octets[3] === 254) {
    return "metadata";
  }
  // Loopback 127.0.0.0/8
  if (a === 127) return "loopback";
  // Unspecified 0.0.0.0/8
  if (a === 0) return "private";
  // RFC1918 Private ranges
  if (a === 10) return "private";
  if (a === 172 && b >= 16 && b <= 31) return "private";
  if (a === 192 && b === 168) return "private";
  // Link-local 169.254.0.0/16
  if (a === 169 && b === 254) return "private";
  // CGNAT 100.64.0.0/10
  if (a === 100 && b >= 64 && b <= 127) return "private";
  // IETF / benchmarking / multicast / reserved
  if (a === 192 && b === 0 && octets[2] === 0) return "private";
  if (a === 192 && b === 0 && octets[2] === 2) return "private";
  if (a === 198 && (b === 18 || b === 19)) return "private";
  if (a === 198 && b === 51 && octets[2] === 100) return "private";
  if (a === 203 && b === 0 && octets[2] === 113) return "private";
  if (a >= 224) return "private";

  return "public";
}

function normalizeIpv6(ip: string): string {
  return ip.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
}

function expandIpv4MappedIpv6(ip: string): string | null {
  const lower = normalizeIpv6(ip);
  // Canonical expansion of any IPv6 string (including "::") into 8 16-bit hextets.
  const withoutZone = lower.split("%")[0] ?? "";
  let working = withoutZone;

  // Handle dotted-quad tail like ::ffff:127.0.0.1
  const dottedTailMatch = working.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (dottedTailMatch) {
    const [, prefix, a, b, c, d] = dottedTailMatch;
    const nums = [Number(a), Number(b), Number(c), Number(d)];
    if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((nums[0]! << 8) | nums[1]!).toString(16);
    const lo = ((nums[2]! << 8) | nums[3]!).toString(16);
    working = `${prefix}${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) return null;

  let hextets: string[];
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
    const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    hextets = [...left, ...Array<string>(missing).fill("0"), ...right];
  } else {
    hextets = working.split(":");
    if (hextets.length !== 8) return null;
  }

  const nums = hextets.map((h) => parseInt(h, 16));
  if (nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;

  // IPv4-mapped IPv6 ::ffff:0:0/96 -> first 5 hextets 0, 6th hextet 0xffff
  const isMapped =
    nums[0] === 0 &&
    nums[1] === 0 &&
    nums[2] === 0 &&
    nums[3] === 0 &&
    nums[4] === 0 &&
    nums[5] === 0xffff;

  // IPv4-compatible IPv6 ::/96 (deprecated, e.g. ::127.0.0.1) except :: and ::1
  const isCompat =
    nums[0] === 0 &&
    nums[1] === 0 &&
    nums[2] === 0 &&
    nums[3] === 0 &&
    nums[4] === 0 &&
    nums[5] === 0 &&
    !(nums[6] === 0 && (nums[7] === 0 || nums[7] === 1));

  if (!isMapped && !isCompat) return null;

  const hi = nums[6]!;
  const lo = nums[7]!;
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function classifyIpAddress(rawIp: string): "loopback" | "metadata" | "private" | "public" {
  const ip = normalizeIpv6(rawIp);
  const ipVersion = net.isIP(ip);

  if (ipVersion === 4) {
    const octets = parseIpv4(ip);
    return octets ? classifyIpv4(octets) : "private";
  }

  if (ipVersion === 6) {
    const mappedV4 = expandIpv4MappedIpv6(ip);
    if (mappedV4) {
      const octets = parseIpv4(mappedV4);
      return octets ? classifyIpv4(octets) : "private";
    }
    // AWS IPv6 metadata endpoint fd00:ec2::254
    if (ip === "fd00:ec2::254") return "metadata";
    // Loopback ::1
    if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return "loopback";
    // Unspecified ::
    if (ip === "::" || ip === "0:0:0:0:0:0:0:0") return "private";
    // Link-local fe80::/10
    if (/^fe[89ab][0-9a-f]?:/.test(ip) || ip.startsWith("fe80:")) return "private";
    // Unique local fc00::/7 (fc00..fdff)
    if (/^f[cd][0-9a-f]{0,2}:/.test(ip)) return "private";
    // Multicast ff00::/8
    if (/^ff[0-9a-f]{0,2}:/.test(ip)) return "private";
    // NAT64 well-known prefix 64:ff9b::/96 (can embed private IPv4)
    if (ip.startsWith("64:ff9b:")) return "private";
    return "public";
  }

  return "private";
}

function isBlockedHostname(hostname: string, allowLoopback: boolean): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  if (!lower) return true;

  if (lower === "localhost" || lower.endsWith(".localhost")) {
    return !allowLoopback;
  }
  if (BLOCKED_EXACT_HOSTS.has(lower)) {
    return true;
  }
  for (const suffix of BLOCKED_HOST_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether caller confirmed explicit authorization to test targets.
 */
export function assertTargetAuthorization(authorization: TargetAuthorization | undefined): void {
  if (!authorization || authorization.confirmed !== true) {
    throw new BrowserAgentError(
      "AUTHORIZATION_REQUIRED",
      "Target testing requires explicit authorization confirmation (authorization.confirmed = true). Only test websites you own or have permission to test."
    );
  }
}

function matchesAllowlist(url: URL, options: UrlValidationOptions): boolean {
  const auth = options.authorization;
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const origin = url.origin.toLowerCase();

  const hasExplicitOrigins = Boolean(auth?.allowedOrigins && auth.allowedOrigins.length > 0);
  const hasExplicitHosts = Boolean(auth?.allowedHosts && auth.allowedHosts.length > 0);

  if (hasExplicitOrigins) {
    const allowed = auth!.allowedOrigins!.some((item) => {
      try {
        return new URL(item).origin.toLowerCase() === origin;
      } catch {
        return false;
      }
    });
    if (!allowed) return false;
  }

  if (hasExplicitHosts) {
    const allowed = auth!.allowedHosts!.some(
      (item) => item.trim().toLowerCase().replace(/^\[|\]$/g, "") === hostname
    );
    if (!allowed) return false;
  }

  if (!hasExplicitOrigins && !hasExplicitHosts && options.enforceOriginScope && options.primaryOrigin) {
    return origin === options.primaryOrigin.toLowerCase();
  }

  return true;
}

/**
 * Validates a URL syntactically, against SSRF/private-network rules, authorization rules,
 * and (optionally) DNS resolution results.
 */
export async function validateTargetUrl(
  rawUrl: string,
  options: UrlValidationOptions = {}
): Promise<ValidatedUrlResult> {
  const label = options.contextLabel ?? "target URL";
  const allowLoopback = options.allowLoopbackForLocalTesting === true;

  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new BrowserAgentError("INVALID_URL", `Missing or empty ${label}.`);
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    throw new BrowserAgentError("INVALID_URL", `${label} exceeds maximum allowed length (2048).`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BrowserAgentError("INVALID_URL", `Invalid ${label}: "${sanitizeUrl(trimmed)}".`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BrowserAgentError(
      "TARGET_BLOCKED",
      `Unsupported protocol "${parsed.protocol}" in ${label}. Only http: and https: are permitted.`,
      { details: { protocol: parsed.protocol } }
    );
  }

  if (parsed.username || parsed.password) {
    throw new BrowserAgentError(
      "TARGET_BLOCKED",
      `Embedded credentials in ${label} are prohibited.`,
      { details: { url: sanitizeUrl(trimmed) } }
    );
  }

  const rawHostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!rawHostname) {
    throw new BrowserAgentError("INVALID_URL", `Missing hostname in ${label}.`);
  }

  // Enforce explicit authorization if validating the primary target
  if (options.authorization !== undefined && options.primaryOrigin === undefined) {
    assertTargetAuthorization(options.authorization);
  }

  const literalIpVersion = net.isIP(rawHostname);
  const resolvedAddresses: string[] = [];

  if (literalIpVersion !== 0) {
    const classification = classifyIpAddress(rawHostname);
    resolvedAddresses.push(rawHostname);
    if (classification === "metadata") {
      throw new BrowserAgentError(
        "TARGET_BLOCKED",
        `${label} targets a cloud metadata endpoint and is blocked.`
      );
    }
    if (classification === "private") {
      throw new BrowserAgentError(
        "TARGET_BLOCKED",
        `${label} targets a private or reserved IP address and is blocked.`,
        { details: { hostname: rawHostname } }
      );
    }
    if (classification === "loopback" && !allowLoopback) {
      throw new BrowserAgentError(
        "TARGET_BLOCKED",
        `${label} targets a loopback address and is blocked. Localhost testing requires explicit opt-in for local fixtures.`,
        { details: { hostname: rawHostname } }
      );
    }
  } else {
    if (isBlockedHostname(rawHostname, allowLoopback)) {
      throw new BrowserAgentError(
        "TARGET_BLOCKED",
        `${label} hostname "${rawHostname}" is prohibited.`,
        { details: { hostname: rawHostname } }
      );
    }

    // Check origin/host allowlist before DNS lookup so unauthorized external redirect
    // hosts are rejected immediately with REDIRECT_BLOCKED without extra DNS queries.
    if (!matchesAllowlist(parsed, options)) {
      throw new BrowserAgentError(
        options.primaryOrigin ? "REDIRECT_BLOCKED" : "TARGET_BLOCKED",
        `${label} "${sanitizeUrl(parsed.toString())}" is outside the authorized scope.`,
        { details: { origin: parsed.origin } }
      );
    }

    if (!options.skipDnsLookup) {
      let lookups: Array<{ address: string; family: number }>;
      try {
        lookups = await dns.lookup(rawHostname, { all: true, verbatim: true });
      } catch (err) {
        throw new BrowserAgentError(
          "DNS_RESOLUTION_FAILED",
          `Could not resolve hostname "${rawHostname}" for ${label}.`,
          { retryable: true, cause: err }
        );
      }

      if (lookups.length === 0) {
        throw new BrowserAgentError(
          "DNS_RESOLUTION_FAILED",
          `DNS lookup returned no addresses for "${rawHostname}".`
        );
      }

      for (const entry of lookups) {
        const classification = classifyIpAddress(entry.address);
        resolvedAddresses.push(entry.address);
        if (classification === "metadata") {
          throw new BrowserAgentError(
            "TARGET_BLOCKED",
            `${label} resolved to a cloud metadata endpoint and is blocked.`
          );
        }
        if (classification === "private") {
          throw new BrowserAgentError(
            "TARGET_BLOCKED",
            `${label} resolved to a private or reserved IP address and is blocked.`,
            { details: { hostname: rawHostname } }
          );
        }
        if (classification === "loopback" && !allowLoopback) {
          throw new BrowserAgentError(
            "TARGET_BLOCKED",
            `${label} resolved to a loopback address and is blocked.`,
            { details: { hostname: rawHostname } }
          );
        }
      }
    }
  }

  // Check allowlist / origin scoping after SSRF checks so metadata/private blocks
  // always surface as TARGET_BLOCKED rather than generic REDIRECT_BLOCKED.
  if (!matchesAllowlist(parsed, options)) {
    throw new BrowserAgentError(
      options.primaryOrigin ? "REDIRECT_BLOCKED" : "TARGET_BLOCKED",
      `${label} "${sanitizeUrl(parsed.toString())}" is outside the authorized scope.`,
      { details: { origin: parsed.origin } }
    );
  }

  return {
    url: parsed,
    sanitized: sanitizeUrl(parsed.toString()),
    origin: parsed.origin,
    hostname: rawHostname,
    resolvedAddresses,
  };
}
