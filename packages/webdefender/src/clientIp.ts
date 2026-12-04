/**
 * Client IP resolution shared by the framework adapters.
 *
 * Forwarding headers (X-Forwarded-For, CF-Connecting-IP, ...) are supplied by
 * the client unless a trusted reverse proxy overwrites them. They are therefore
 * only consulted when the integrator explicitly opts in through
 * `DefenderConfig.trustProxy`. Otherwise the address of the transport peer is
 * used.
 */

/** Normalizes IPv4-mapped IPv6 addresses (::ffff:1.2.3.4) to plain IPv4. */
export function normalizeIpString(value: string): string {
  const trimmed = value.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
  return mapped ? mapped[1] : trimmed;
}

/**
 * Number of trusted proxy hops that append to X-Forwarded-For, or 0 when
 * forwarding headers must not be trusted.
 */
export function getTrustedProxyHops(
  trustProxy: boolean | number | undefined,
): number {
  if (trustProxy === true) return 1;
  if (
    typeof trustProxy === "number" &&
    Number.isInteger(trustProxy) &&
    trustProxy > 0
  ) {
    return trustProxy;
  }
  return 0;
}

/**
 * Selects the client address from an X-Forwarded-For value. Entries to the
 * left of the trusted hops can be forged by the client, so the entry appended
 * by the outermost trusted proxy (counted from the right) is used.
 */
export function pickForwardedIp(
  headerValue: string | string[] | null | undefined,
  hops: number,
): string | undefined {
  if (!headerValue || hops <= 0) return undefined;
  const joined = Array.isArray(headerValue)
    ? headerValue.join(",")
    : String(headerValue);
  const entries = joined
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.length === 0) return undefined;
  return normalizeIpString(entries[Math.max(0, entries.length - hops)]);
}
