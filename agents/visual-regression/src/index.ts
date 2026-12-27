/**
 * Visual Regression Testing Agent.
 * Real pixel-level RGBA comparison with dynamic mask regions, threshold checks,
 * dimension mismatch handling, and explicit baseline approval (NEVER auto-overwrites baselines).
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface RgbaImageBuffer {
  width: number;
  height: number;
  /** Length must equal width * height * 4 (RGBA). */
  data: Uint8Array;
}

export interface MaskRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  reason?: string;
}

export interface VisualRegressionInput {
  authorization: TargetAuthorization;
  pageId: string;
  baselineVersion: string;
  baseline?: RgbaImageBuffer;
  current: RgbaImageBuffer;
  /** Max allowed fraction of differing unmasked pixels (0–1, default: 0.01 = 1%). */
  maxDiffRatio?: number;
  /** Per-channel tolerance (0–255, default: 8) to ignore minor font/rendering anti-aliasing. */
  channelTolerance?: number;
  masks?: MaskRegion[];
  /** Explicit auditable approval flag required to accept a new baseline (default: false). */
  baselineApproved?: boolean;
}

export interface VisualRegressionResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  pageId: string;
  baselineVersion: string;
  baselineMissing: boolean;
  baselineUpdated: false;
  dimensionMismatch: boolean;
  totalPixelsCompared: number;
  maskedPixels: number;
  diffPixels: number;
  diffRatio: number;
  changedBounds?: { minX: number; minY: number; maxX: number; maxY: number };
  reliabilityNote: string;
  runError?: ApiSerializedError;
}

export const VISUAL_REGRESSION_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-visual-regression",
  name: "Visual Regression Testing Agent",
  version: "0.1.0",
  slot: 26,
  description: "Compares RGBA screenshot buffers against versioned baselines with masks, tolerances, and explicit approval rules.",
  capabilities: ["pixel-diff-comparison", "dynamic-region-masking", "threshold-gating", "baseline-safety"],
};

function inMask(x: number, y: number, masks: readonly MaskRegion[]): boolean {
  for (const m of masks) {
    if (x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height) return true;
  }
  return false;
}

export class VisualRegressionAgent implements SpecialistAgent<VisualRegressionInput, VisualRegressionResult> {
  readonly descriptor = VISUAL_REGRESSION_DESCRIPTOR;

  async run(input: VisualRegressionInput): Promise<VisualRegressionResult> {
    const empty = (err: unknown): VisualRegressionResult => ({
      agent: this.descriptor,
      overallStatus: "ERROR",
      pageId: input.pageId ?? "unknown",
      baselineVersion: input.baselineVersion ?? "unknown",
      baselineMissing: !input.baseline,
      baselineUpdated: false,
      dimensionMismatch: false,
      totalPixelsCompared: 0,
      maskedPixels: 0,
      diffPixels: 0,
      diffRatio: 0,
      reliabilityNote: "Comparison did not run.",
      runError: serializeApiError(err),
    });

    if (!input.authorization?.confirmed) {
      return empty(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required."));
    }
    const curr = input.current;
    if (!curr || curr.width <= 0 || curr.height <= 0 || curr.data.length !== curr.width * curr.height * 4) {
      return empty(new ApiAgentError("INVALID_IMAGE", "validation", "Invalid current RGBA buffer dimensions or byte length."));
    }
    if (!input.baseline) {
      return {
        agent: this.descriptor,
        overallStatus: "SKIPPED",
        pageId: input.pageId,
        baselineVersion: input.baselineVersion,
        baselineMissing: true,
        baselineUpdated: false,
        dimensionMismatch: false,
        totalPixelsCompared: 0,
        maskedPixels: 0,
        diffPixels: 0,
        diffRatio: 0,
        reliabilityNote: input.baselineApproved
          ? "No baseline existed; explicit approval flag present for external baseline persistence."
          : "Baseline missing; explicit human approval required before storing a new baseline.",
      };
    }
    const base = input.baseline;
    if (base.width <= 0 || base.height <= 0 || base.data.length !== base.width * base.height * 4) {
      return empty(new ApiAgentError("INVALID_IMAGE", "validation", "Invalid baseline RGBA buffer dimensions or byte length."));
    }
    if (base.width !== curr.width || base.height !== curr.height) {
      return {
        agent: this.descriptor,
        overallStatus: "FAIL",
        pageId: input.pageId,
        baselineVersion: input.baselineVersion,
        baselineMissing: false,
        baselineUpdated: false,
        dimensionMismatch: true,
        totalPixelsCompared: 0,
        maskedPixels: 0,
        diffPixels: 0,
        diffRatio: 1,
        reliabilityNote: `Viewport mismatch: baseline ${base.width}x${base.height} vs current ${curr.width}x${curr.height}.`,
      };
    }

    const tol = Math.min(Math.max(input.channelTolerance ?? 8, 0), 255);
    const maxRatio = Math.min(Math.max(input.maxDiffRatio ?? 0.01, 0), 1);
    const masks = input.masks ?? [];
    let maskedPixels = 0;
    let compared = 0;
    let diffPixels = 0;
    let minX = curr.width;
    let minY = curr.height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < curr.height; y++) {
      for (let x = 0; x < curr.width; x++) {
        if (inMask(x, y, masks)) {
          maskedPixels += 1;
          continue;
        }
        compared += 1;
        const idx = (y * curr.width + x) * 4;
        const dr = Math.abs(base.data[idx]! - curr.data[idx]!);
        const dg = Math.abs(base.data[idx + 1]! - curr.data[idx + 1]!);
        const db = Math.abs(base.data[idx + 2]! - curr.data[idx + 2]!);
        const da = Math.abs(base.data[idx + 3]! - curr.data[idx + 3]!);
        if (dr > tol || dg > tol || db > tol || da > tol) {
          diffPixels += 1;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    const diffRatio = compared === 0 ? 0 : Math.round((diffPixels / compared) * 10000) / 10000;
    const failed = diffRatio > maxRatio;
    return {
      agent: this.descriptor,
      overallStatus: failed ? "FAIL" : "PASS",
      pageId: input.pageId,
      baselineVersion: input.baselineVersion,
      baselineMissing: false,
      baselineUpdated: false,
      dimensionMismatch: false,
      totalPixelsCompared: compared,
      maskedPixels,
      diffPixels,
      diffRatio,
      changedBounds: diffPixels > 0 ? { minX, minY, maxX, maxY } : undefined,
      reliabilityNote: compared === 0 ? "Low reliability: 100% of image masked." : `Compared ${compared} unmasked pixel(s) with tolerance=${tol}.`,
    };
  }
}
