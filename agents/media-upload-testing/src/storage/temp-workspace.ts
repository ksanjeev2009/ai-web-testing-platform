/**
 * Isolated per-run temporary artifact storage with safe boundary-checked cleanup.
 * Guarantees cleanup never touches any file outside the run's own temp directory.
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toSafeFilename } from "../../../browser-testing/src/index.js";

export interface TempWorkspace {
  readonly rootDir: string;
  readonly runDir: string;
  created: boolean;
  removed: boolean;
  ensureDir(): Promise<string>;
  writeTempFile(nameHint: string, data: Uint8Array): Promise<string>;
  cleanup(): Promise<void>;
}

export function createTempWorkspace(runId: string, customRootDir?: string): TempWorkspace {
  const rootDir = path.resolve(customRootDir ?? path.join(os.tmpdir(), "ai-web-testing-agent3"));
  const safeRunDirName = `run-${toSafeFilename(runId, 48)}`;
  const runDir = path.resolve(rootDir, safeRunDirName);

  // Defensive containment assertion before any filesystem mutation.
  if (!runDir.startsWith(rootDir + path.sep)) {
    throw new Error("Refusing to create temp workspace outside designated root directory.");
  }

  const workspace: TempWorkspace = {
    rootDir,
    runDir,
    created: false,
    removed: false,

    async ensureDir(): Promise<string> {
      await fs.mkdir(runDir, { recursive: true });
      workspace.created = true;
      return runDir;
    },

    async writeTempFile(nameHint: string, data: Uint8Array): Promise<string> {
      await workspace.ensureDir();
      const safeName = `${Date.now()}-${toSafeFilename(nameHint, 60)}`;
      const fullPath = path.resolve(runDir, safeName);
      if (!fullPath.startsWith(runDir + path.sep)) {
        throw new Error("Refusing to write temp artifact outside run workspace.");
      }
      await fs.writeFile(fullPath, data);
      return fullPath;
    },

    async cleanup(): Promise<void> {
      if (!workspace.created) {
        workspace.removed = true;
        return;
      }
      if (!runDir.startsWith(rootDir + path.sep)) {
        return;
      }
      try {
        await fs.rm(runDir, { recursive: true, force: true });
        workspace.removed = true;
      } catch {
        workspace.removed = false;
      }
    },
  };

  return workspace;
}
