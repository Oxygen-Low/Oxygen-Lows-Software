export const TRUSTPILOT_PLACEHOLDER = "__TRUSTPILOT_KEY__";

const TRUSTPILOT_START = "<!-- TRUSTPILOT_INTEGRATION_START -->";
const TRUSTPILOT_END = "<!-- TRUSTPILOT_INTEGRATION_END -->";

// Integration keys are opaque alphanumeric identifiers. Reject anything else
// so an environment value can never break out of the inline script context.
const TRUSTPILOT_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidTrustpilotKey(key: unknown): key is string {
  return typeof key === "string" && TRUSTPILOT_KEY_PATTERN.test(key);
}

/**
 * Injects the Trustpilot integration key into the index.html snippet at
 * request/serve time. When no valid key is configured, the snippet is removed
 * entirely so the third-party script is not loaded.
 */
export function injectTrustpilotIntegration(
  html: string,
  key: string | undefined,
): string {
  const trimmed = typeof key === "string" ? key.trim() : "";
  if (!isValidTrustpilotKey(trimmed)) {
    const blockPattern = new RegExp(
      `${escapeRegExp(TRUSTPILOT_START)}[\\s\\S]*?${escapeRegExp(TRUSTPILOT_END)}`,
      "g",
    );
    return html.replace(blockPattern, "");
  }

  return html.replaceAll(TRUSTPILOT_PLACEHOLDER, trimmed);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
