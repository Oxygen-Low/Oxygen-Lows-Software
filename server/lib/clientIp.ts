import type { Context } from "hono";
import { isIP } from "node:net";

/**
 * Client IP resolution with an explicit trust boundary.
 *
 * Forwarding headers (CF-Connecting-IP, X-Forwarded-For, X-Real-IP) are
 * caller-controlled unless a trusted reverse proxy strips and overwrites them.
 * They are therefore only honoured when the operator opts in by setting
 * TRUST_PROXY=true|1. Otherwise the TCP connection peer is used.
 *
 * When no connection information exists at all (non-Node runtimes such as
 * Cloudflare Workers, where the platform edge always overwrites
 * CF-Connecting-IP), only CF-Connecting-IP is honoured.
 *
 * Every returned address is validated; malformed values are discarded.
 */

export const UNKNOWN_CLIENT_IP = "unknown";

function isTrustProxyEnabled(): boolean {
  const v = process.env.TRUST_PROXY?.trim().toLowerCase();
  return v === "true" || v === "1";
}

function normalizeIp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value || value.length > 45) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  if (mapped) value = mapped[1];
  return isIP(value) ? value : null;
}

function getPeerIp(c: Context): string | null {
  const env = (c as any)?.env;
  const addr = env?.incoming?.socket?.remoteAddress;
  return typeof addr === "string" ? normalizeIp(addr) : null;
}

function hasConnectionInfo(c: Context): boolean {
  return !!(c as any)?.env?.incoming?.socket;
}

/**
 * Returns a validated client IP, or "unknown" when none can be established.
 */
export function getClientIp(c: Context): string {
  const peer = getPeerIp(c);

  if (hasConnectionInfo(c) && !isTrustProxyEnabled()) {
    return peer ?? UNKNOWN_CLIENT_IP;
  }

  const cf = normalizeIp(c.req.header("cf-connecting-ip"));
  if (cf) return cf;

  if (isTrustProxyEnabled()) {
    // The trusted proxy appends the address it saw, so the rightmost entry is
    // the one it vouches for; earlier entries are caller-supplied.
    const chain = c.req.header("x-forwarded-for")?.split(",");
    const xff = normalizeIp(
      chain && chain.length > 0 ? chain[chain.length - 1] : null,
    );
    if (xff) return xff;
    const real = normalizeIp(c.req.header("x-real-ip"));
    if (real) return real;
  }

  return peer ?? UNKNOWN_CLIENT_IP;
}

/**
 * True for addresses that must never be placed on an automated ban list
 * (unknown, loopback, unspecified), since they would affect the host or a
 * local reverse proxy rather than the offending client.
 */
export function isBannableIp(ip: string | undefined | null): boolean {
  const n = normalizeIp(ip);
  if (!n) return false;
  if (n === "::1" || n === "::" || n === "0.0.0.0") return false;
  if (n.startsWith("127.")) return false;
  return true;
}
