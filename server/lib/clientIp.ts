import type { Context } from "hono";
import { isIP } from "node:net";

/**
 * Client IP resolution with an explicit trust boundary.
 *
 * Forwarding headers (CF-Connecting-IP, X-Forwarded-For, X-Real-IP) are
 * caller-controlled unless a trusted reverse proxy strips and overwrites them.
 * TRUST_PROXY=true|1 enables them unconditionally; TRUST_PROXY=false|0 always
 * uses the TCP connection peer. When unset, headers are honoured only if the
 * direct peer is loopback or private, which covers the normal deployment
 * behind a local reverse proxy without trusting headers from public clients.
 *
 * When no connection information exists at all (non-Node runtimes such as
 * Cloudflare Workers, where the platform edge always overwrites
 * CF-Connecting-IP), only CF-Connecting-IP is honoured.
 *
 * Every returned address is validated; malformed values are discarded.
 */

export const UNKNOWN_CLIENT_IP = "unknown";

function getTrustProxyMode(): "on" | "off" | "auto" {
  const v = process.env.TRUST_PROXY?.trim().toLowerCase();
  if (v === "true" || v === "1") return "on";
  if (v === "false" || v === "0") return "off";
  return "auto";
}

/**
 * True when the direct connection peer is a local reverse proxy rather than an
 * internet client. Loopback, RFC1918, link-local and IPv6 ULA addresses are
 * treated as trusted infrastructure.
 */
export function isTrustedProxyPeer(ip: string | undefined | null): boolean {
  const n = normalizeIp(ip);
  if (!n) return false;
  if (n === "::1" || n.startsWith("127.")) return true;
  if (n === "::" || n === "0.0.0.0") return false;
  if (
    n.startsWith("10.") ||
    n.startsWith("192.168.") ||
    n.startsWith("169.254.")
  ) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(n)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(n)) return true; // fc00::/7 unique local
  if (/^fe[89ab][0-9a-f]:/i.test(n)) return true; // fe80::/10 link-local
  return false;
}

function rightmostForwardedFor(c: Context): string | null {
  // The trusted proxy appends the address it saw, so the rightmost entry is
  // the one it vouches for; earlier entries are caller-supplied.
  const chain = c.req.header("x-forwarded-for")?.split(",");
  return normalizeIp(chain && chain.length > 0 ? chain[chain.length - 1] : null);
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
  const hasConn = hasConnectionInfo(c);
  const mode = getTrustProxyMode();

  if (!hasConn) {
    // Non-Node runtime: the platform edge sets CF-Connecting-IP itself.
    const cf = normalizeIp(c.req.header("cf-connecting-ip"));
    if (cf) return cf;
    if (mode === "on") {
      const xff = rightmostForwardedFor(c);
      if (xff) return xff;
      const real = normalizeIp(c.req.header("x-real-ip"));
      if (real) return real;
    }
    return UNKNOWN_CLIENT_IP;
  }

  const trustHeaders =
    mode === "on" || (mode === "auto" && isTrustedProxyPeer(peer));
  if (!trustHeaders) return peer ?? UNKNOWN_CLIENT_IP;

  // A local proxy forwards a caller-supplied CF-Connecting-IP unchanged, so it
  // is only honoured when the operator has explicitly opted in.
  if (mode === "on") {
    const cf = normalizeIp(c.req.header("cf-connecting-ip"));
    if (cf) return cf;
  }

  const xff = rightmostForwardedFor(c);
  if (xff) return xff;
  const real = normalizeIp(c.req.header("x-real-ip"));
  if (real) return real;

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
