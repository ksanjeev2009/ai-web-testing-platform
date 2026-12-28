import {
  WEBSITE_PERF_INTEL_DESCRIPTOR,
  runWebsitePerformanceIntelligence,
} from "./runner.js";
import type { PerfIntelInput, PerfIntelRunResult, SpecialistAgent } from "./types.js";

export class WebsitePerformanceIntelligenceAgent
  implements SpecialistAgent<PerfIntelInput, PerfIntelRunResult>
{
  readonly descriptor = WEBSITE_PERF_INTEL_DESCRIPTOR;

  async run(input: PerfIntelInput): Promise<PerfIntelRunResult> {
    return runWebsitePerformanceIntelligence(input);
  }
}

export { WEBSITE_PERF_INTEL_DESCRIPTOR, runWebsitePerformanceIntelligence };
export { DEFAULT_PERF_BUDGET, diagnoseBottlenecks, median, percentile95 } from "./diagnosis.js";
export { comparePerfIntelRuns } from "./compare.js";
export type {
  AuthorizedBackendTelemetry,
  BaselineComparisonSummary,
  BottleneckFinding,
  CacheMode,
  DiagnosisLabel,
  LatencyBreakdown,
  PerfIntelBudget,
  PerfIntelInput,
  PerfIntelRepetitionSample,
  PerfIntelRunResult,
  ResourceTimingEntry,
  WebVitalsSnapshot,
} from "./types.js";
