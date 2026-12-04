import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Cross-file lock for test suites that mutate the global agent JSON tables.
 *
 * Vitest runs test files in parallel, and `saveTableRows("agent_*", ...)` in
 * one file can wipe rows another file is using. Both agent suites acquire this
 * process-wide (filesystem-backed) lock so they execute one after the other.
 * Test-only helper; not used by the server.
 */

const LOCK_DIR = path.join(os.tmpdir(), "oxygen-agent-tables-test.lock");
const STALE_MS = 120_000;

function removeStaleLock(): void {
  try {
    const stat = fs.statSync(LOCK_DIR);
    if (Date.now() - stat.mtimeMs > STALE_MS) {
      fs.rmdirSync(LOCK_DIR);
    }
  } catch {
    // Lock disappeared or cannot be inspected; retry normally.
  }
}

export async function acquireAgentTablesLock(
  timeoutMs = 30_000,
): Promise<() => void> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    try {
      fs.mkdirSync(LOCK_DIR);
      break;
    } catch (error: any) {
      if (error?.code !== "EEXIST") throw error;
      removeStaleLock();
      if (Date.now() >= deadline) {
        throw new Error("Timed out waiting for the agent tables test lock");
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      fs.rmdirSync(LOCK_DIR);
    } catch {
      // Another stale-lock cleanup already removed it.
    }
  };
}