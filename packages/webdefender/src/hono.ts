import { DefenderClient } from "./webdefender.js";
import { DefenderConfig } from "./types.js";
import {
  getTrustedProxyHops,
  normalizeIpString,
  pickForwardedIp,
} from "./clientIp.js";

function isPathMatch(path: string, patterns?: (string | RegExp)[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((p) => {
    if (typeof p === "string") return path.startsWith(p);
    if (p instanceof RegExp) return p.test(path);
    return false;
  });
}

/**
 * Builds the Hono middleware for an already-constructed client. Use this when
 * the caller needs to read state back from the client (see
 * DefenderClient#getAppConfig) or share one client between routes.
 */
export function createHonoDefenderMiddleware(
  client: DefenderClient,
  config: DefenderConfig,
): (c: any, next: any) => Promise<any> {
  return async (c: any, next: any) => {
    try {
      const pathname = new URL(c.req.url).pathname;
      if (isPathMatch(pathname, config.excludePaths)) {
        return next();
      }

      // Forwarding headers are client-controlled unless a trusted proxy is
      // explicitly configured; otherwise use the transport peer address.
      const hops = getTrustedProxyHops(config.trustProxy);
      const peerIp =
        c.env?.incoming?.socket?.remoteAddress ||
        c.env?.remoteAddr?.hostname ||
        c.env?.ip?.address;
      const forwardedIp =
        pickForwardedIp(c.req.header("x-forwarded-for"), hops) ||
        (hops > 0 ? c.req.header("cf-connecting-ip")?.trim() : undefined);
      const normalizedIp = normalizeIpString(
        String(forwardedIp || peerIp || "unknown"),
      );

      const skipBodyScan = isPathMatch(pathname, config.skipBodyScanPaths);
      let bodyStr = "";
      if (!skipBodyScan) {
        try {
          if (["POST", "PUT", "PATCH"].includes(c.req.method.toUpperCase())) {
            const raw = c.req.raw.clone();
            const text = await raw.text();
            bodyStr = text || "";
          }
        } catch (e) {
          // Can't read body, ignore
        }
      }

      // Hono parses query as Record<string, string | string[]>
      const query = c.req.queries() || {};

      const reqInfo = {
        ip: normalizedIp,
        method: c.req.method,
        path: pathname,
        query: query,
        body: bodyStr,
        headers: c.req.header(),
        userAgent: c.req.header("user-agent") || "",
        skipBodyScan,
      };

      const result = await client.handleRequest(reqInfo);

      if (result.isDecoy) {
        const headers: Record<string, string> = { ...(result.decoyHeaders || {}) };
        if (result.decoyContentType && !headers["Content-Type"]) {
          headers["Content-Type"] = result.decoyContentType;
        }
        const body = c.req.method === "HEAD" ? "" : (result.decoyContent ?? "");
        return c.body(body, result.statusCode || 200, headers);
      }

      if (result.blocked) {
        const status = (result.statusCode || 403) as any;
        const headers: Record<string, string> = {};
        if (result.rateLimitInfo) {
          headers["Retry-After"] = String(
            result.rateLimitInfo.retryAfterSeconds,
          );
          headers["RateLimit-Limit"] = String(result.rateLimitInfo.limit);
          headers["RateLimit-Remaining"] = String(
            result.rateLimitInfo.remaining,
          );
          headers["RateLimit-Reset"] = String(result.rateLimitInfo.resetAt);
        }
        return c.json(
          {
            blocked: true,
            reason: result.reason || "Request blocked by Defender",
          },
          status,
          headers,
        );
      }
    } catch (error) {
      // Fail closed on error
      console.error("[Defender] Hono middleware error:", error);
      return c.json(
        { blocked: true, reason: "Request blocked: Defender unavailable" },
        503,
      );
    }

    await next();
  };
}

export async function createDefender(
  config: DefenderConfig,
  app?: any,
): Promise<any> {
  const client = new DefenderClient(config);
  await client.init(app);
  return createHonoDefenderMiddleware(client, config);
}
