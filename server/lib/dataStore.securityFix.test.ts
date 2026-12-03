import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  DATA_DIR,
  initUserFolder,
  matchesFilter,
} from "./dataStore.ts";

describe("Data store security fixes", () => {
  const userA = "secfix-a";
  const userB = "secfix-b";
  const userC = "secfix-c";
  const dirs = [userA, userB, userC].map((id) => path.join(DATA_DIR, id));

  beforeEach(() => {
    for (const d of dirs) if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
    initUserFolder(userA, { username: "SecFixA", email: "secfixa@example.com" });
    initUserFolder(userB, { username: "SecFixB", email: "secfixb@example.com" });
    initUserFolder(userC, { username: "SecFixC", email: "secfixc@example.com" });
  });
  afterEach(() => {
    for (const d of dirs) if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  });

  it("treats like/ilike values as literal text (no regex injection / ReDoS)", () => {
    expect(matchesFilter({ name: "Alice" }, { field: "name", operator: "like", value: "Ali%" })).toBe(true);
    expect(matchesFilter({ name: "Bob" }, { field: "name", operator: "like", value: "Ali%" })).toBe(false);
    expect(matchesFilter({ name: "Alice" }, { field: "name", operator: "like", value: "A.ice%" })).toBe(false);
    expect(
      matchesFilter({ name: "a".repeat(50) }, { field: "name", operator: "like", value: "a+$" }),
    ).toBe(false);
    expect(matchesFilter({ name: "a+$" }, { field: "name", operator: "like", value: "a+$" })).toBe(true);
    expect(matchesFilter({ name: "ALICE" }, { field: "name", operator: "ilike", value: "ali%" })).toBe(true);
  });
});
