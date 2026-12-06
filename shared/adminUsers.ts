export const adminUserProviderFilters = [
  "all",
  "github",
  "google",
  "both",
  "none",
] as const;
export const adminUserStatusFilters = ["all", "active", "suspended"] as const;
export const adminUserSorts = [
  "created_desc",
  "created_asc",
  "last_active_desc",
  "last_login_desc",
  "last_login_asc",
  "username_asc",
  "username_desc",
] as const;
export const adminUserSearchLimit = 200;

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
  last_active_at: string | null;
  login_count: number;
  oauth: Record<"github" | "google", AdminUserProvider>;
}

export interface AdminUsersResponse {
  users: AdminUser[];
  total: number;
  page: number;
  pageSize: number;
  stats: {
    totalUsers: number;
    newLast7Days: number;
    activeLast7Days: number;
    noRecordedSignIn: number;
    githubConnected: number;
    googleConnected: number;
    bothConnected: number;
  };
}
