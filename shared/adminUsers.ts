export const adminUserProviderFilters = [
  "all",
  "github",
  "google",
  "both",
  "none",
] as const;
export const adminUserStatusFilters = ["all", "active", "suspended"] as const;
export const adminUserActivityFilters = [
  "all",
  "activeToday",
  "active7d",
  "active30d",
  "inactive30d",
  "never",
] as const;
export const adminUserRanges = ["7", "30", "90"] as const;
export const adminUserSorts = [
  "created_desc",
  "created_asc",
  "last_seen_desc",
  "last_seen_asc",
  "visits_desc",
  "page_views_desc",
  "last_login_desc",
  "last_login_asc",
  "username_asc",
  "username_desc",
] as const;
export const adminUserSearchLimit = 200;

export type AdminUserRange = (typeof adminUserRanges)[number];
export type AdminUserActivityFilter = (typeof adminUserActivityFilters)[number];

export interface AdminUserProvider {
  linked: boolean;
  email?: string;
  login?: string;
  linked_at?: string;
}

export interface AdminUser {
  id: string;
  username: string;
  email: string | null;
  role: "admin" | "user";
  status: "active" | "suspended";
  created_at: string | null;
  last_login_at: string | null;
  last_login_method: string | null;
  /** Latest tracked site visit, authenticated app request, or sign-in. */
  last_seen_at: string | null;
  last_page_view_at: string | null;
  last_api_activity_at: string | null;
  last_page: string | null;
  /** Totals within the selected range. */
  visit_count: number;
  page_view_count: number;
  active_days: number;
  top_page: string | null;
  login_count: number;
  oauth: Record<"github" | "google", AdminUserProvider>;
}

export interface AdminUserDailyPoint {
  date: string;
  activeUsers: number;
  pageViews: number;
  visits: number;
  signIns: number;
}

export interface AdminUserDailyActivity {
  date: string;
  pageViews: number;
  visits: number;
  signIns: number;
  active: boolean;
}

export interface AdminUserActivityEvent {
  type: "page_view" | "sign_in" | "api_activity";
  at: string;
  path?: string;
  method?: string;
}

export interface AdminUserActivitySummary {
  last_seen_at: string | null;
  last_login_at: string | null;
  last_page_view_at: string | null;
  last_api_activity_at: string | null;
  last_page: string | null;
  login_count: number;
  sign_ins: number;
  page_views: number;
  visits: number;
  active_days: number;
  top_page: string | null;
}

export interface AdminUserActivityResponse {
  tracking_since: string;
  rangeDays: number;
  daily: AdminUserDailyActivity[];
  recent: AdminUserActivityEvent[];
  summary: AdminUserActivitySummary;
}

export interface AdminUsersResponse {
  users: AdminUser[];
  total: number;
  page: number;
  pageSize: number;
  rangeDays: number;
  tracking_since: string;
  daily: AdminUserDailyPoint[];
  stats: {
    totalUsers: number;
    newLast7Days: number;
    activeToday: number;
    activeLast7Days: number;
    activeLast30Days: number;
    neverActive: number;
    pageViewsInRange: number;
    visitsInRange: number;
    signInsInRange: number;
    githubConnected: number;
    googleConnected: number;
    bothConnected: number;
  };
}
