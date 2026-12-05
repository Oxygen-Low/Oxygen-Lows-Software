import { getTableRows } from "./dataStore.ts";

export const SERVICE_SCAN_TYPES = [
  "pentest",
  "dependencies",
  "code",
  "crypto",
] as const;
export type ServiceScanType = (typeof SERVICE_SCAN_TYPES)[number];

export const SERVICE_STATUSES = [
  "pending",
  "in_progress",
  "completed",
  "rejected",
  "cancelled",
] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const SERVICE_REPORT_CHANNELS = ["email", "github"] as const;
export type ServiceReportChannel =
  (typeof SERVICE_REPORT_CHANNELS)[number];

export const GITHUB_REPORT_TYPES = ["issues", "advisories"] as const;
export type GithubReportType = (typeof GITHUB_REPORT_TYPES)[number];

export const MAX_SERVICE_AGENTS = 300;
export const HOURLY_SERVICE_LIMIT = 4;
export const SERVICE_HOUR_MS = 60 * 60 * 1000;

/**
 * Status changes an admin is allowed to make. Completed/rejected/cancelled
 * requests are terminal so a finished report cannot be silently reopened.
 */
export const ADMIN_STATUS_TRANSITIONS: Record<
  ServiceStatus,
  readonly ServiceStatus[]
> = {
  pending: ["in_progress", "rejected", "cancelled"],
  in_progress: ["completed", "rejected", "cancelled"],
  completed: [],
  rejected: [],
  cancelled: [],
};

export function isServiceScanType(value: unknown): value is ServiceScanType {
  return (
    typeof value === "string" &&
    (SERVICE_SCAN_TYPES as readonly string[]).includes(value)
  );
}

export function isServiceStatus(value: unknown): value is ServiceStatus {
  return (
    typeof value === "string" &&
    (SERVICE_STATUSES as readonly string[]).includes(value)
  );
}

export function isServiceReportChannel(
  value: unknown,
): value is ServiceReportChannel {
  return (
    typeof value === "string" &&
    (SERVICE_REPORT_CHANNELS as readonly string[]).includes(value)
  );
}

export function isGithubReportType(value: unknown): value is GithubReportType {
  return (
    typeof value === "string" &&
    (GITHUB_REPORT_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Accepts root GitHub repository URLs only. The raw client URL is never
 * trusted or stored; the normalized URL is rebuilt from validated segments.
 */
export function parseGithubRepo(
  raw: string,
): { owner: string; name: string; url: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }

  const segments = parsed.pathname
    .replace(/^\/+|\/+$/g, "")
    .split("/");
  if (segments.length !== 2) return null;

  const owner = segments[0];
  let name = segments[1];
  if (name.toLowerCase().endsWith(".git")) {
    name = name.slice(0, -4);
  }

  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) {
    return null;
  }
  if (name === "." || name === "..") {
    return null;
  }

  return {
    owner,
    name,
    url: `https://github.com/${owner}/${name}`,
  };
}

/**
 * Target URLs are only stored for the admin team to use from their own
 * devices. The platform never fetches them, so private/LAN targets are safe
 * to accept here; credentials in URLs are still rejected.
 */
export function normalizeTargetUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (!parsed.hostname || parsed.href.length > 2048) {
    return null;
  }
  return parsed.href;
}

export function isValidReportEmail(email: string): boolean {
  return (
    email.length > 0 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

export function getServiceRateLimit(
  userId: string,
  now = Date.now(),
): { count: number; retryAfter: number } {
  const recent = getTableRows("service_requests", userId).filter((row) => {
    const createdAt = Date.parse(row?.created_at);
    return Number.isFinite(createdAt) && now - createdAt < SERVICE_HOUR_MS;
  });

  if (recent.length === 0) {
    return { count: 0, retryAfter: 0 };
  }

  const oldest = Math.min(
    ...recent.map((row) => Date.parse(row.created_at)).filter(Number.isFinite),
  );
  return {
    count: recent.length,
    retryAfter: Math.max(
      1,
      Math.ceil((oldest + SERVICE_HOUR_MS - now) / 1000),
    ),
  };
}

/**
 * Whitelisted shape returned to both the owner and admins. Internal
 * bookkeeping fields such as status_updated_by are never exposed.
 */
export function serializeServiceRequest(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    user_id: row.user_id,
    service: row.service,
    scan_type: row.scan_type,
    repo_url: row.repo_url,
    repo_owner: row.repo_owner,
    repo_name: row.repo_name,
    github_login: row.github_login || null,
    github_profile_url: row.github_profile_url || null,
    github_email: row.github_email || null,
    target_url: row.target_url || null,
    agent_mode: row.agent_mode === "auto" ? "auto" : "manual",
    agent_count:
      typeof row.agent_count === "number" ? row.agent_count : null,
    model_provider: row.model_provider || null,
    model_id: row.model_id || null,
    model_name: row.model_name || row.model_id || null,
    report_channel: row.report_channel,
    report_email: row.report_email || null,
    github_report_type: row.github_report_type || null,
    status: row.status || "pending",
    authorization_confirmed_at: row.authorization_confirmed_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    started_at: row.started_at || null,
    completed_at: row.completed_at || null,
    rejected_at: row.rejected_at || null,
    cancelled_at: row.cancelled_at || null,
  };
}
