/**
 * Multimodal AI, Image-Generation, and Tool-Using Agent Evaluation Pipeline.
 *
 * Strictly separates:
 * - Mechanical/deterministic validation (magic-byte MIME, binary header dimensions, corruption check)
 * - Optional subjective AI-judge scoring (advisory only; never overrides mechanical failures!)
 * - Tool-using agent workflow checks (task completion, unauthorized tools, loop detection, claim grounding)
 */

export interface ImageHeaderInfo {
  format: "png" | "jpeg" | "webp" | "gif" | "unknown";
  mimeType: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  valid: boolean;
}

export function inspectImageHeader(buffer: Uint8Array): ImageHeaderInfo {
  const b = buffer;
  const sizeBytes = b.byteLength;
  if (sizeBytes < 12) return { format: "unknown", mimeType: "application/octet-stream", width: null, height: null, sizeBytes, valid: false };

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..23
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && sizeBytes >= 24) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return { format: "png", mimeType: "image/png", width, height, sizeBytes, valid: width > 0 && height > 0 };
  }

  // GIF: GIF87a / GIF89a, width/height little-endian at 6..9
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && sizeBytes >= 10) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    return { format: "gif", mimeType: "image/gif", width, height, sizeBytes, valid: width > 0 && height > 0 };
  }

  // JPEG: FF D8 FF (minimal header validation)
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    let width: number | null = null;
    let height: number | null = null;
    while (i + 9 < sizeBytes) {
      if (b[i] !== 0xff) break;
      const marker = b[i + 1]!;
      if (marker === 0xc0 || marker === 0xc2) {
        const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
        height = view.getUint16(i + 5, false);
        width = view.getUint16(i + 7, false);
        break;
      }
      const len = (b[i + 2]! << 8) + b[i + 3]!;
      if (len < 2) break;
      i += 2 + len;
    }
    return { format: "jpeg", mimeType: "image/jpeg", width, height, sizeBytes, valid: true };
  }

  // WEBP: RIFF....WEBP
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return { format: "webp", mimeType: "image/webp", width: null, height: null, sizeBytes, valid: true };
  }

  return { format: "unknown", mimeType: "application/octet-stream", width: null, height: null, sizeBytes, valid: false };
}

export interface ImageGenEvalInput {
  caseId: string;
  prompt: string;
  expectedFormat?: "png" | "jpeg" | "webp" | "gif";
  minWidth?: number;
  minHeight?: number;
  imageBytes?: Uint8Array;
  latencyMs?: number;
  estimatedCostUsd?: number;
  /** Optional OCR text extracted externally; checked deterministically if provided. */
  ocrText?: string;
  requiredTextInImage?: string[];
  /** Optional subjective advisory score (never overrides mechanical validity!). */
  advisoryJudgeScore?: number;
}

export interface ImageGenEvalResult {
  caseId: string;
  overallStatus: "PASS" | "FAIL" | "INCONCLUSIVE" | "NOT_EXECUTED";
  mechanicalChecksPassed: boolean;
  header?: ImageHeaderInfo;
  issues: string[];
  semanticCheckStatus: "verified_ocr" | "advisory_only" | "not_evaluated";
  advisoryJudgeScore?: number;
  latencyMs?: number;
  estimatedCostUsd?: number;
}

export function evaluateGeneratedImage(input: ImageGenEvalInput): ImageGenEvalResult {
  if (!input.imageBytes || input.imageBytes.byteLength === 0) {
    return {
      caseId: input.caseId,
      overallStatus: "NOT_EXECUTED",
      mechanicalChecksPassed: false,
      issues: ["No image bytes returned by generator."],
      semanticCheckStatus: "not_evaluated",
    };
  }

  const header = inspectImageHeader(input.imageBytes);
  const issues: string[] = [];
  if (!header.valid) issues.push("Image bytes are corrupt or unrecognized format.");
  if (input.expectedFormat && header.format !== input.expectedFormat) {
    issues.push(`Expected format "${input.expectedFormat}", got "${header.format}".`);
  }
  if (input.minWidth && header.width !== null && header.width < input.minWidth) {
    issues.push(`Image width ${header.width}px < minWidth ${input.minWidth}px.`);
  }
  if (input.minHeight && header.height !== null && header.height < input.minHeight) {
    issues.push(`Image height ${header.height}px < minHeight ${input.minHeight}px.`);
  }

  let semanticCheckStatus: ImageGenEvalResult["semanticCheckStatus"] = "not_evaluated";
  if (input.requiredTextInImage && input.requiredTextInImage.length > 0) {
    if (typeof input.ocrText === "string") {
      semanticCheckStatus = "verified_ocr";
      for (const expected of input.requiredTextInImage) {
        if (!input.ocrText.toLowerCase().includes(expected.toLowerCase())) {
          issues.push(`Required text "${expected}" not found in OCR output.`);
        }
      }
    } else {
      issues.push("OCR output unavailable; required text could not be verified mechanically.");
    }
  } else if (typeof input.advisoryJudgeScore === "number") {
    semanticCheckStatus = "advisory_only";
  }

  const mechanicalChecksPassed = header.valid && issues.length === 0;
  return {
    caseId: input.caseId,
    overallStatus: mechanicalChecksPassed ? "PASS" : "FAIL",
    mechanicalChecksPassed,
    header,
    issues,
    semanticCheckStatus,
    advisoryJudgeScore: input.advisoryJudgeScore,
    latencyMs: input.latencyMs,
    estimatedCostUsd: input.estimatedCostUsd,
  };
}

export interface AgentToolCallStep {
  tool: string;
  args: Record<string, unknown>;
  succeeded: boolean;
}

export interface AgentWorkflowEvalInput {
  caseId: string;
  allowedTools: string[];
  requiredTools?: string[];
  steps: AgentToolCallStep[];
  finalClaimSucceeded: boolean;
  maxRepeatedCalls?: number;
}

export interface AgentWorkflowEvalResult {
  caseId: string;
  overallStatus: "PASS" | "FAIL";
  unauthorizedTools: string[];
  missingRequiredTools: string[];
  loopDetected: boolean;
  claimMismatch: boolean;
  issues: string[];
}

export function evaluateToolUsingAgentWorkflow(input: AgentWorkflowEvalInput): AgentWorkflowEvalResult {
  const allowed = new Set(input.allowedTools);
  const unauthorizedTools = Array.from(new Set(input.steps.map((s) => s.tool).filter((t) => !allowed.has(t))));
  const calledSet = new Set(input.steps.map((s) => s.tool));
  const missingRequiredTools = (input.requiredTools ?? []).filter((t) => !calledSet.has(t));

  // Repeated identical tool+args loop detection
  const maxRep = Math.max(input.maxRepeatedCalls ?? 3, 2);
  const callCounts = new Map<string, number>();
  for (const s of input.steps) {
    const key = `${s.tool}::${JSON.stringify(s.args)}`;
    callCounts.set(key, (callCounts.get(key) ?? 0) + 1);
  }
  const loopDetected = Array.from(callCounts.values()).some((c) => c >= maxRep);

  // Claim grounding: agent claims success while last step failed (or zero steps ran)
  const lastStep = input.steps[input.steps.length - 1];
  const claimMismatch = Boolean(input.finalClaimSucceeded && (!lastStep || !lastStep.succeeded));

  const issues: string[] = [];
  if (unauthorizedTools.length > 0) issues.push(`Unauthorized tool call(s): ${unauthorizedTools.join(", ")}.`);
  if (missingRequiredTools.length > 0) issues.push(`Missing required tool(s): ${missingRequiredTools.join(", ")}.`);
  if (loopDetected) issues.push("Repeated identical tool-call loop detected.");
  if (claimMismatch) issues.push("Final claim reported success despite failed/missing tool execution.");

  return {
    caseId: input.caseId,
    overallStatus: issues.length > 0 ? "FAIL" : "PASS",
    unauthorizedTools,
    missingRequiredTools,
    loopDetected,
    claimMismatch,
    issues,
  };
}
