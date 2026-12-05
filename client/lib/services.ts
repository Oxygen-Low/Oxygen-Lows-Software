export type ServiceScanType =
  | "pentest"
  | "dependencies"
  | "code"
  | "crypto";

export type ServiceStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "rejected"
  | "cancelled";

export type ServiceReportChannel = "email" | "github";
export type GithubReportType = "issues" | "advisories";

export interface ServiceRequest {
  id: string;
  user_id: string;
  service: "security";
  scan_type: ServiceScanType;
  repo_url: string;
  repo_owner: string;
  repo_name: string;
  github_login: string | null;
  github_profile_url: string | null;
  github_email: string | null;
  target_url: string | null;
  agent_mode: "auto" | "manual";
  agent_count: number | null;
  model_provider: string | null;
  model_id: string | null;
  model_name: string | null;
  report_channel: ServiceReportChannel;
  report_email: string | null;
  github_report_type: GithubReportType | null;
  status: ServiceStatus;
  authorization_confirmed_at: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
  rejected_at: string | null;
  cancelled_at: string | null;
  profiles?: {
    user_id?: string;
    username?: string;
    avatar_url?: string;
  } | null;
}

export const SCAN_TYPE_OPTIONS: {
  value: ServiceScanType;
  titleKey: string;
  defaultTitle: string;
  descKey: string;
  defaultDesc: string;
}[] = [
  {
    value: "pentest",
    titleKey: "services.typePentest",
    defaultTitle: "Full pentesting",
    descKey: "services.typePentestDesc",
    defaultDesc:
      "Test the service running on another device, usually a website.",
  },
  {
    value: "dependencies",
    titleKey: "services.typeDependencies",
    defaultTitle: "Dependency scanning",
    descKey: "services.typeDependenciesDesc",
    defaultDesc:
      "Find vulnerable or outdated dependencies and suggest updates.",
  },
  {
    value: "code",
    titleKey: "services.typeCode",
    defaultTitle: "Code scanning",
    descKey: "services.typeCodeDesc",
    defaultDesc:
      "Review the codebase for potential security vulnerabilities.",
  },
  {
    value: "crypto",
    titleKey: "services.typeCrypto",
    defaultTitle: "Cryptography scanning",
    descKey: "services.typeCryptoDesc",
    defaultDesc:
      "Find weak protocols, certificates, keys, and algorithms.",
  },
];

export const SERVICE_STATUS_OPTIONS: ServiceStatus[] = [
  "pending",
  "in_progress",
  "completed",
  "rejected",
  "cancelled",
];

export const SERVICE_STATUS_META: Record<
  ServiceStatus,
  { labelKey: string; defaultLabel: string; className: string }
> = {
  pending: {
    labelKey: "services.statusPending",
    defaultLabel: "Pending",
    className: "bg-amber-100 text-amber-800 border-amber-200",
  },
  in_progress: {
    labelKey: "services.statusInProgress",
    defaultLabel: "In progress",
    className: "bg-blue-100 text-blue-800 border-blue-200",
  },
  completed: {
    labelKey: "services.statusCompleted",
    defaultLabel: "Completed",
    className: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  rejected: {
    labelKey: "services.statusRejected",
    defaultLabel: "Rejected",
    className: "bg-rose-100 text-rose-800 border-rose-200",
  },
  cancelled: {
    labelKey: "services.statusCancelled",
    defaultLabel: "Cancelled",
    className: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

export const ADMIN_STATUS_TRANSITIONS: Record<
  ServiceStatus,
  ServiceStatus[]
> = {
  pending: ["in_progress", "rejected", "cancelled"],
  in_progress: ["completed", "rejected", "cancelled"],
  completed: [],
  rejected: [],
  cancelled: [],
};

export function getScanTypeOption(scanType: string) {
  return (
    SCAN_TYPE_OPTIONS.find((option) => option.value === scanType) ||
    SCAN_TYPE_OPTIONS[0]
  );
}

export function getServiceStatusMeta(status: string) {
  return (
    SERVICE_STATUS_META[status as ServiceStatus] ||
    SERVICE_STATUS_META.pending
  );
}

export async function serviceFetch<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error: any = new Error(
      (data as any)?.error || "Something went wrong",
    );
    error.status = response.status;
    error.code = (data as any)?.code;
    error.retryAfter = (data as any)?.retryAfter;
    error.allowed = (data as any)?.allowed;
    throw error;
  }

  return data as T;
}
