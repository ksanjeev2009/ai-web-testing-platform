/**
 * Agent 14 — AI API Schema & Contract Testing Agent.
 * Validates JSON payloads against lightweight declarative schemas & detects breaking drift.
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface SimpleJsonSchema {
  type: "object" | "array" | "string" | "number" | "boolean";
  required?: string[];
  properties?: Record<string, SimpleJsonSchema>;
  items?: SimpleJsonSchema;
  enum?: Array<string | number | boolean>;
  min?: number;
  max?: number;
}

export interface SchemaViolation {
  path: string;
  message: string;
}

export interface SchemaContractInput {
  authorization: TargetAuthorization;
  payload: unknown;
  schema: SimpleJsonSchema;
  /** Optional previous schema to flag breaking changes (removed properties / newly required fields). */
  baselineSchema?: SimpleJsonSchema;
}

export interface SchemaContractResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  violations: SchemaViolation[];
  breakingDrift: string[];
  runError?: ApiSerializedError;
}

export const SCHEMA_CONTRACT_AGENT_DESCRIPTOR: AgentDescriptor = {
  id: "agent-14-schema-contract",
  name: "AI API Schema & Contract Testing Agent",
  version: "0.1.0",
  slot: 14,
  description: "Validates JSON payloads against typed API contracts and detects breaking schema drift against baseline schemas.",
  capabilities: ["json-contract-validation", "nested-object-array-check", "breaking-drift-detection"],
};

export function validateAgainstSchema(value: unknown, schema: SimpleJsonSchema, path = "$"): SchemaViolation[] {
  const errors: SchemaViolation[] = [];
  const actualType = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (actualType !== schema.type) {
    return [{ path, message: `Expected type "${schema.type}", got "${actualType}".` }];
  }
  if (schema.enum && !schema.enum.includes(value as string | number | boolean)) {
    errors.push({ path, message: `Value not in allowed enum [${schema.enum.join(", ")}].` });
  }
  if (schema.type === "number" && typeof value === "number") {
    if (schema.min !== undefined && value < schema.min) errors.push({ path, message: `Value ${value} < min ${schema.min}.` });
    if (schema.max !== undefined && value > schema.max) errors.push({ path, message: `Value ${value} > max ${schema.max}.` });
  }
  if (schema.type === "object" && value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const req of schema.required ?? []) {
      if (!(req in obj) || obj[req] === undefined) {
        errors.push({ path: `${path}.${req}`, message: "Missing required property." });
      }
    }
    for (const [key, propSchema] of Object.entries(schema.properties ?? {})) {
      if (key in obj && obj[key] !== undefined) {
        errors.push(...validateAgainstSchema(obj[key], propSchema, `${path}.${key}`));
      }
    }
  }
  if (schema.type === "array" && Array.isArray(value) && schema.items) {
    value.forEach((item, i) => errors.push(...validateAgainstSchema(item, schema.items!, `${path}[${i}]`)));
  }
  return errors;
}

export function detectBreakingDrift(baseline: SimpleJsonSchema, current: SimpleJsonSchema, path = "$"): string[] {
  const drift: string[] = [];
  if (baseline.type !== current.type) {
    drift.push(`${path}: type changed from "${baseline.type}" to "${current.type}"`);
    return drift;
  }
  const baseProps = baseline.properties ?? {};
  const currProps = current.properties ?? {};
  for (const key of Object.keys(baseProps)) {
    if (!(key in currProps)) drift.push(`${path}.${key}: property removed`);
    else drift.push(...detectBreakingDrift(baseProps[key]!, currProps[key]!, `${path}.${key}`));
  }
  const baseReq = new Set(baseline.required ?? []);
  for (const key of current.required ?? []) {
    if (!baseReq.has(key)) drift.push(`${path}.${key}: newly required property`);
  }
  return drift;
}

export class SchemaContractAgent implements SpecialistAgent<SchemaContractInput, SchemaContractResult> {
  readonly descriptor = SCHEMA_CONTRACT_AGENT_DESCRIPTOR;

  async run(input: SchemaContractInput): Promise<SchemaContractResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        violations: [],
        breakingDrift: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }
    const violations = validateAgainstSchema(input.payload, input.schema);
    const breakingDrift = input.baselineSchema ? detectBreakingDrift(input.baselineSchema, input.schema) : [];
    return {
      agent: this.descriptor,
      overallStatus: violations.length > 0 || breakingDrift.length > 0 ? "FAIL" : "PASS",
      violations,
      breakingDrift,
    };
  }
}
