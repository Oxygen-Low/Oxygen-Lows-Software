import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  injectTrustpilotIntegration,
  isValidTrustpilotKey,
} from "./trustpilot.ts";

const indexHtml = readFileSync(
  path.resolve(import.meta.dirname, "..", "index.html"),
  "utf-8",
);

describe("Trustpilot integration injection", () => {
  it("injects the integration key into the snippet", () => {
    const html = injectTrustpilotIntegration(indexHtml, "TestKey_123");
    expect(html).toContain('tp("register", "TestKey_123")');
    expect(html).not.toContain("__TRUSTPILOT_KEY__");
    expect(html).toContain("TRUSTPILOT_INTEGRATION_START");
  });

  it("trims surrounding whitespace from the key", () => {
    const html = injectTrustpilotIntegration(indexHtml, "  TestKey_123\n");
    expect(html).toContain('tp("register", "TestKey_123")');
  });

  it("removes the snippet entirely when the key is missing", () => {
    const html = injectTrustpilotIntegration(indexHtml, undefined);
    expect(html).not.toContain("tp.min.js");
    expect(html).not.toContain("TRUSTPILOT_INTEGRATION_START");
    expect(html).not.toContain("__TRUSTPILOT_KEY__");
  });

  it.each([
    "",
    "   ",
    "bad key",
    'bad"key',
    "bad</script><script>alert(1)</script>",
    "a".repeat(129),
  ])("rejects unsafe or invalid key %j", (key) => {
    expect(isValidTrustpilotKey(key)).toBe(false);
    const html = injectTrustpilotIntegration(indexHtml, key);
    expect(html).not.toContain("tp.min.js");
    expect(html).not.toContain("__TRUSTPILOT_KEY__");
  });

  it("keeps index.html free of a hardcoded key", () => {
    expect(indexHtml).toContain("__TRUSTPILOT_KEY__");
    expect(indexHtml).not.toContain("ZVbcbGpkS9CtKYOJ");
  });
});
