/**
 * Shared helpers for user-activity tracking. The same path normalizer runs in
 * the browser before reporting and on the server before storing, so arbitrary
 * URLs, query strings, ticket IDs, and usernames never reach activity storage.
 */

export const userActivityVisitGapMs = 30 * 60 * 1000;
export const userActivityRetentionDays = 90;
export const userActivityRecentLimit = 50;

const APP_SLUG = /^[a-zA-Z0-9_-]{1,60}$/;

const STATIC_PATHS = new Set([
  "/",
  "/apps",
  "/games",
  "/agents",
  "/banned-ips",
  "/webdefender/banned-ips",
  "/storage",
  "/account",
  "/security",
  "/customize",
  "/characters",
  "/support",
  "/contenttest",
  "/notifications",
  "/download",
  "/privacy",
  "/terms",
  "/eula",
  "/dmca",
  "/acceptable-use",
  "/legal",
  "/license",
]);

const SKIPPED_PREFIXES = ["/auth", "/oauth", "/admin"];

/**
 * Convert a browser pathname into a safe, stable route label for analytics.
 * Returns null for pages that should not be tracked (auth, admin, static
 * assets, unknown routes).
 */
export function normalizeActivityPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  let pathname = rawPath.trim();
  if (!pathname || pathname.length > 300) return null;

  // Never trust a caller-supplied query string or hash. Strip both defensively.
  const queryIndex = pathname.search(/[?#]/);
  if (queryIndex !== -1) pathname = pathname.slice(0, queryIndex);
  if (!pathname.startsWith("/")) return null;
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, "");

  for (const prefix of SKIPPED_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return null;
  }
  if (STATIC_PATHS.has(pathname)) return pathname;

  const appMatch = pathname.match(/^\/apps\/([^/]+)$/);
  if (appMatch && APP_SLUG.test(appMatch[1])) {
    return `/apps/${appMatch[1]}`;
  }
  const gameMatch = pathname.match(/^\/games\/([^/]+)$/);
  if (gameMatch && APP_SLUG.test(gameMatch[1])) {
    return `/games/${gameMatch[1]}`;
  }
  if (/^\/users\/[^/]+$/.test(pathname)) return "/users/:username";
  if (/^\/support\/[^/]+$/.test(pathname)) return "/support/:id";

  // Anything else is either a 404 or a route we don't want to store.
  return null;
}

export function toUtcDateKey(timestamp: number | string): string {
  const date = typeof timestamp === "string" ? new Date(timestamp) : new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}
