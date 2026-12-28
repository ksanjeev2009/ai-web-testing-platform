/**
 * Permission-aware, tenant-scoped retrieval over real runs, findings, registry, and docs.
 */

import { redactSecrets } from "../../browser-testing/src/index.js";
import type { AgentDescriptor, AssistantCitation, AssistantRunSnapshot } from "./types.js";

export interface DocSnippet {
  id: string;
  keywords: string[];
  title: string;
  content: string;
}

export const PLATFORM_DOCS: DocSnippet[] = [
  {
    id: "doc-live-scan",
    keywords: ["scan", "website", "run", "test", "start", "url", "how to"],
    title: "Running a live website scan",
    content: "Use `npm run scan:website -- --url https://your-site --authorized` or POST `/api/scans` with `targetUrl` and `confirmedAuthorized: true`. It launches one Playwright Chromium pass and coordinates Agents 1, 5, 6, 8, 9, 11, 12, 13, 17, 18, 19, 21, 24, and 32.",
  },
  {
    id: "doc-perf-intel",
    keywords: ["slow", "latency", "performance", "ttfb", "lcp", "fcp", "cls", "bottleneck"],
    title: "Website Performance Intelligence (Agent 38)",
    content: "Agent 38 (`agent-38-website-performance-intel`) measures synthetic lab Navigation Timing (DNS, TCP, TLS, TTFB, download), FCP, LCP, CLS, long tasks, slow/repeated/failed resources, and cold/warm cache comparisons. INP requires real user interactions and backend DB latency requires authorized telemetry.",
  },
  {
    id: "doc-security",
    keywords: ["security", "csp", "hsts", "cookie", "cors", "privacy", "secret", "vulnerability"],
    title: "Security & Privacy checks (Agent 6)",
    content: "Agent 6 runs passive, non-destructive security checks (CSP, HSTS, X-Content-Type-Options, framing, cookies, CORS reflection, SRI, mixed content, secret patterns, RBAC/cross-user checks). Passing checks do not guarantee full security against active exploitation.",
  },
  {
    id: "doc-datasets",
    keywords: ["dataset", "huggingface", "coco", "benchmark", "sample", "licence", "license"],
    title: "Remote Dataset Registry",
    content: "Register approved remote datasets via `/api/datasets` with `licenceApproved: true`. Hugging Face rows are fetched in bounded pages (max 50 rows) so large datasets never fill laptop RAM.",
  },
  {
    id: "doc-cicd",
    keywords: ["ci", "cd", "github", "deploy", "workflow", "rollback", "pr"],
    title: "Automated CI/CD & Rollback",
    content: "GitHub Actions runs typecheck, build, full automated tests, and dependency checks on pushes/PRs. Production deployments use manual/tag-gated `release-deploy.yml` with post-deploy smoke checks and backward-compatible expand-and-contract migrations.",
  },
];

export function retrieveTenantRun(
  tenantId: string,
  runs: readonly AssistantRunSnapshot[] | undefined,
  selectedRunId?: string
): { run?: AssistantRunSnapshot; deniedOrMissing: boolean } {
  if (!runs || runs.length === 0) return { deniedOrMissing: Boolean(selectedRunId) };
  // STRICT tenant isolation: never return another tenant's run!
  const scoped = runs.filter((r) => r.tenantId === tenantId);
  if (selectedRunId) {
    const match = scoped.find((r) => r.runId === selectedRunId);
    return match ? { run: match, deniedOrMissing: false } : { deniedOrMissing: true };
  }
  const latest = [...scoped].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return latest ? { run: latest, deniedOrMissing: false } : { deniedOrMissing: false };
}

export function retrieveDocs(query: string): { snippets: DocSnippet[]; citations: AssistantCitation[] } {
  const lower = query.toLowerCase();
  const hits = PLATFORM_DOCS.filter((d) => d.keywords.some((k) => lower.includes(k))).slice(0, 3);
  return {
    snippets: hits,
    citations: hits.map((h) => ({ type: "doc", id: h.id, label: h.title })),
  };
}

export function matchAgentsForQuery(query: string, agents: readonly AgentDescriptor[]): AgentDescriptor[] {
  const tokens = query.toLowerCase().split(/\W+/).filter((t) => t.length >= 3);
  return agents
    .filter((a) => {
      const hay = `${a.id} ${a.name} ${a.description} ${a.capabilities.join(" ")}`.toLowerCase();
      return tokens.some((t) => hay.includes(t));
    })
    .slice(0, 5);
}

export function safeContextText(run?: AssistantRunSnapshot): string {
  if (!run) return "No matching tenant run available.";
  const findingLines = run.findings
    .slice(0, 15)
    .map((f) => `- [${f.id}] (${f.severity}, ${f.verificationStatus ?? "unverified"}) ${f.title}: ${f.evidence ?? "no evidence"}`)
    .join("\n");
  return redactSecrets(
    `Run ${run.runId} | Target: ${run.targetUrl} | Status: ${run.status} | ReleaseGate: ${run.releaseDecision ?? "n/a"} | TTFB=${run.ttfbMs ?? "n/a"}ms | LCP=${run.lcpMs ?? "n/a"}ms\nFindings:\n${findingLines || "(none)"}`
  );
}
