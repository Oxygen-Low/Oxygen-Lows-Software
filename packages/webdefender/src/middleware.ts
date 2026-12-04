import { DefenderClient, IncomingRequest } from "./webdefender.js";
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

export function createExpressMiddleware(client: DefenderClient) {
  const config = client.getConfig();

  return async (req: any, res: any, next: any) => {
    try {
      const path = req.path || req.url || "/";
      if (isPathMatch(path, config.excludePaths)) {
        return next();
      }

      // Forwarding headers are client-controlled unless a trusted proxy is
      // explicitly configured. Otherwise use req.ip (which honours Express's own
      // "trust proxy" setting) or the verified socket peer.
      const hops = getTrustedProxyHops(config.trustProxy);
      const ip =
        pickForwardedIp(req.headers?.["x-forwarded-for"], hops) ||
        req.ip ||
        req.socket?.remoteAddress ||
        "unknown";
      const normalizedIp = normalizeIpString(String(ip));

      const skipBodyScan = isPathMatch(path, config.skipBodyScanPaths);
      let bodyStr = "";
      if (!skipBodyScan && req.body) {
        if (typeof req.body === "string") {
          bodyStr = req.body;
        } else if (Buffer.isBuffer(req.body)) {
          bodyStr = req.body.toString();
        } else if (typeof req.body === "object") {
          try {
            bodyStr = JSON.stringify(req.body);
          } catch (e) {}
        }
      }

      const defenderReq: IncomingRequest = {
        ip: normalizedIp,
        method: req.method || "GET",
        path,
        query: req.query || {},
        body: bodyStr,
        headers: req.headers || {},
        userAgent: req.headers["user-agent"] || "",
        skipBodyScan,
      };

      const result = await client.handleRequest(defenderReq);

      if (result.isDecoy) {
        if (result.decoyHeaders) {
          for (const [key, value] of Object.entries(result.decoyHeaders)) {
            res.setHeader(key, value);
          }
        }
        if (result.decoyContentType && !result.decoyHeaders?.["Content-Type"]) {
          res.setHeader("Content-Type", result.decoyContentType);
        }
        const status = result.statusCode || 200;
        if (req.method === "HEAD") {
          return res.status(status).end();
        }
        return res.status(status).send(result.decoyContent ?? "");
      }

      if (result.blocked) {
        const status = result.statusCode || 403;
        if (result.rateLimitInfo) {
          res.setHeader(
            "Retry-After",
            String(result.rateLimitInfo.retryAfterSeconds),
          );
          res.setHeader("RateLimit-Limit", String(result.rateLimitInfo.limit));
          res.setHeader(
            "RateLimit-Remaining",
            String(result.rateLimitInfo.remaining),
          );
          res.setHeader("RateLimit-Reset", String(result.rateLimitInfo.resetAt));
        }
        return res.status(status).json({
          blocked: true,
          reason: result.reason || "Request blocked by Defender",
        });
      }
    } catch (error) {
      // Fail closed on error
      console.error("[Defender] Express middleware error:", error);
      if (res.headersSent) return;
      return res.status(503).json({
        blocked: true,
        reason: "Request blocked: Defender unavailable",
      });
    }

    next();
  };
}
