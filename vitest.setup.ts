import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterAll } from "vitest";

// Give every test file its own data directory. Several suites exercise server
// routes that read/write shared global tables (agent accounts, registrations,
// defender apps, ...); running them against the same Data/ directory in
// parallel workers causes cross-file flakiness and pollutes the repo.
const testDataDir = path.join(
  os.tmpdir(),
  "oxylow-vitest-data",
  `${process.pid}-${crypto.randomUUID()}`,
);

process.env.OXYGEN_DATA_DIR = testDataDir;

afterAll(() => {
  try {
    fs.rmSync(testDataDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup; never fail a suite because temp cleanup failed.
  }
});
