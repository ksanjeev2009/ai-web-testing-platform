/**
 * Mobile and Cross-Device Testing Agent.
 * Audits responsive viewport matrices & touch-target sizes (44x44px WCAG target).
 * Explicitly distinguishes browser viewport emulation from native Android/iOS devices!
 */

import { ApiAgentError, serializeApiError } from "../../api-testing/src/index.js";
import type {
  AgentDescriptor,
  ApiOverallStatus,
  ApiSerializedError,
  SpecialistAgent,
  TargetAuthorization,
} from "../../api-testing/src/types.js";

export interface ViewportSnapshot {
  device: string;
  width: number;
  height: number;
  scrollWidth: number;
  touchTargets: Array<{ label: string; width: number; height: number }>;
}

export interface MobileDeviceInput {
  authorization: TargetAuthorization;
  mode: "web_viewport" | "native_android" | "native_ios";
  snapshots?: ViewportSnapshot[];
  minTouchTargetPx?: number;
}

export interface MobileDeviceResult {
  agent: AgentDescriptor;
  overallStatus: ApiOverallStatus;
  executionMode: "emulated_viewport" | "native_device_unavailable";
  overflowDevices: string[];
  undersizedTargets: Array<{ device: string; label: string; width: number; height: number }>;
  limitations: string[];
  runError?: ApiSerializedError;
}

export const MOBILE_DEVICE_DESCRIPTOR: AgentDescriptor = {
  id: "agent-ext-mobile-device",
  name: "Mobile and Cross-Device Testing Agent",
  version: "0.1.0",
  slot: 32,
  description: "Checks responsive viewport overflow & 44px touch targets; reports native Android/iOS adapters honestly as unavailable.",
  capabilities: ["responsive-viewport-matrix", "touch-target-audit", "honest-native-adapter-boundary"],
};

export class MobileDeviceTestingAgent implements SpecialistAgent<MobileDeviceInput, MobileDeviceResult> {
  readonly descriptor = MOBILE_DEVICE_DESCRIPTOR;

  async run(input: MobileDeviceInput): Promise<MobileDeviceResult> {
    if (!input.authorization?.confirmed) {
      return {
        agent: this.descriptor,
        overallStatus: "ERROR",
        executionMode: "emulated_viewport",
        overflowDevices: [],
        undersizedTargets: [],
        limitations: [],
        runError: serializeApiError(new ApiAgentError("AUTHORIZATION_REQUIRED", "security", "authorization.confirmed=true is required.")),
      };
    }

    if (input.mode === "native_android" || input.mode === "native_ios") {
      return {
        agent: this.descriptor,
        overallStatus: "SKIPPED",
        executionMode: "native_device_unavailable",
        overflowDevices: [],
        undersizedTargets: [],
        limitations: [
          `Native ${input.mode} execution requires Appium or an authorized device-farm adapter, which is not configured in this environment.`,
          "Viewport emulation is NOT reported as native mobile device verification.",
        ],
      };
    }

    const minPx = Math.max(input.minTouchTargetPx ?? 44, 24);
    const overflowDevices: string[] = [];
    const undersizedTargets: MobileDeviceResult["undersizedTargets"] = [];

    for (const snap of input.snapshots ?? []) {
      if (snap.scrollWidth > snap.width) overflowDevices.push(snap.device);
      for (const t of snap.touchTargets) {
        if (t.width < minPx || t.height < minPx) {
          undersizedTargets.push({ device: snap.device, ...t });
        }
      }
    }

    return {
      agent: this.descriptor,
      overallStatus: overflowDevices.length > 0 || undersizedTargets.length > 0 ? "FAIL" : "PASS",
      executionMode: "emulated_viewport",
      overflowDevices,
      undersizedTargets,
      limitations: ["Results cover web viewport metrics only, not native Android/iOS physical devices."],
    };
  }
}
