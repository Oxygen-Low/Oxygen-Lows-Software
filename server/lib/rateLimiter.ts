import { Context, Next } from "hono";
import { getClientIp } from "./clientIp.ts";

/**
 * Lightweight in-memory sliding-window rate limiter.
 *
 * Suitable for Cloudflare Workers where each isolate has its own memory.
 * State resets on cold starts, which is acceptable for basic abuse prevention.
 */

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateLimitEntry>();

// Clean up expired entries periodically to prevent memory growth
let lastCleanup = Date.now();
const CLEANUP_INTERVAL_MS = 60_000;

function cleanup() {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;
  for (const [key, entry] of buckets) {
    if (now > entry.resetAt) {
      buckets.delete(key);
    }
  }
}

/**
 * Clears in-memory rate limit buckets. Intended for tests that exercise
 * rate-limited routes many times from the same simulated client address.
 */
export function resetRateLimiters(prefix?: string): void {
  if (!prefix) {
    buckets.clear();
    lastCleanup = Date.now();
    return;
  }
  const keyPrefix = `${prefix}:`;
  for (const key of buckets.keys()) {
    if (key.startsWith(keyPrefix)) {
      buckets.delete(key);
    }
  }
}

/**
 * Creates a rate limiting middleware.
 *
 * @param maxRequests - Maximum number of requests allowed within the window
 * @param windowMs   - Time window in milliseconds
 * @param prefix     - Namespace prefix to isolate different limiters
 */
export function rateLimiter(
  maxRequests: number,
  windowMs: number,
  prefix = "global",
  customError?: (retryAfter: number, c: Context) => any,
) {
  return async (c: Context, next: Next) => {
    cleanup();

    const clientIp = getClientIp(c);
    const key = `${prefix}:${clientIp}`;
    const now = Date.now();

    let entry = buckets.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }

    entry.count++;

    if (entry.count > maxRequests) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      c.header("Retry-After", String(retryAfter));
      if (customError) {
        return c.json(customError(retryAfter, c), 429);
      }
      return c.json(
        { error: "Too many requests. Please try again later." },
        429,
      );
    }

    await next();
  };
}
