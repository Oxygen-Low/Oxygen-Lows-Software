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

export function createNextDefender(config: DefenderConfig) {
  const client = new DefenderClient(config);
  // Fire-and-forget init
  client.init().catch(console.error);

  return async (request: any, NextResponse: any) => {
    try {
      const url = new URL(request.url);
      if (isPathMatch(url.pathname, config.excludePaths)) {
        return NextResponse.next();
      }

      // Forwarding headers are client-controlled unless a trusted proxy is
      // explicitly configured; otherwise use the platform-provided peer address.
      const hops = getTrustedProxyHops(config.trustProxy);
      const ip =
        pickForwardedIp(request.headers.get("x-forwarded-for"), hops) ||
        request.ip ||
        "unknown";
      const normalizedIp = normalizeIpString(String(ip));

      const skipBodyScan = isPathMatch(url.pathname, config.skipBodyScanPaths);
      let bodyStr = "";
      if (!skipBodyScan && request.method !== "GET" && request.method !== "HEAD") {
        try {
          bodyStr = await request.clone().text();
        } catch (e) {}
      }

      const queryParams: Record<string, string> = {};
      url.searchParams.forEach((val, key) => {
        queryParams[key] = val;
      });

      const headersObj: Record<string, string> = {};
      request.headers.forEach((val: string, key: string) => {
        headersObj[key] = val;
      });

      const reqInfo = {
        ip: normalizedIp,
        method: request.method,
        path: url.pathname,
        query: queryParams,
        body: bodyStr,
        headers: headersObj,
        userAgent: request.headers.get("user-agent") || "",
        skipBodyScan,
      };

      const result = await client.handleRequest(reqInfo);

      if (result.isDecoy) {
        const headers: Record<string, string> = { ...(result.decoyHeaders || {}) };
        if (result.decoyContentType && !headers["Content-Type"]) {
          headers["Content-Type"] = result.decoyContentType;
        }
        const body = request.method === "HEAD" ? null : (result.decoyContent ?? "");
        return new NextResponse(body, {
          status: result.statusCode || 200,
          headers,
        });
      }

      if (result.blocked) {
        const status = result.statusCode || 403;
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
        return NextResponse.json(
          {
            blocked: true,
            reason: result.reason || "Request blocked by Defender",
          },
          { status, headers },
        );
      }

      return NextResponse.next();
    } catch (error) {
      console.error("[Defender] Next.js middleware error:", error);
      return NextResponse.json(
        { blocked: true, reason: "Request blocked: Defender unavailable" },
        { status: 503 },
      );
    }
  };
}
