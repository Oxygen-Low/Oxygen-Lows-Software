import { Hono } from "hono";
import { resolveUserFromToken } from "../lib/auth.ts";
import { getAllUserIds, getUserById } from "../lib/dataStore.ts";
import { getUserActivity } from "../lib/userActivity.ts";
import {
  adminUserProviderFilters,
  adminUserSearchLimit,
  adminUserSorts,
  adminUserStatusFilters,
  type AdminUser,
  type AdminUserProvider,
  type AdminUsersResponse,
} from "../../shared/adminUsers.ts";

export const adminUsersRouter = new Hono();

function providerSummary(
  info:
    | { id?: string; email?: string; login?: string; linked_at?: string }
    | undefined,
): AdminUserProvider {
  if (!info?.id) return { linked: false };
  return {
    linked: true,
    email: info.email,
    login: info.login,
    linked_at: info.linked_at,
  };
}

function filterValue<T extends string>(
  value: string | undefined,
  options: readonly T[],
): T {
  return options.find((option) => option === value) ?? options[0];
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function timestamp(value: string | null): number {
  return Date.parse(value ?? "") || 0;
}

function compareDates(
  a: string | null,
  b: string | null,
  ascending: boolean,
): number {
  const first = timestamp(a);
  const second = timestamp(b);
  if (!first || !second)
    return Number(Boolean(second)) - Number(Boolean(first));
  return ascending ? first - second : second - first;
}

adminUsersRouter.get("/", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const token = c.req.header("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const admin = token ? await resolveUserFromToken(token) : null;
  if (!admin) return c.json({ error: "Unauthorized" }, 401);
  if (admin.role !== "admin")
    return c.json({ error: "Forbidden: Admin access required" }, 403);

  const query = (c.req.query("q") ?? "")
    .trim()
    .slice(0, adminUserSearchLimit)
    .toLowerCase();
  const provider = filterValue(
    c.req.query("provider"),
    adminUserProviderFilters,
  );
  const status = filterValue(c.req.query("status"), adminUserStatusFilters);
  const sort = filterValue(c.req.query("sort"), adminUserSorts);
  const pageSize = Math.min(positiveInteger(c.req.query("pageSize"), 25), 100);
  const requestedPage = positiveInteger(c.req.query("page"), 1);

  try {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const stats: AdminUsersResponse["stats"] = {
      totalUsers: 0,
      newLast7Days: 0,
      activeLast7Days: 0,
      noRecordedSignIn: 0,
      githubConnected: 0,
      googleConnected: 0,
      bothConnected: 0,
    };
    const users: AdminUser[] = [];

    for (const id of getAllUserIds()) {
      const user = getUserById(id);
      if (!user) continue;
      const activity = getUserActivity(id);
      const github = providerSummary(user.oauth?.github);
      const google = providerSummary(user.oauth?.google);
      const row: AdminUser = {
        id,
        username: user.username || "",
        email: user.email || null,
        role: user.role === "admin" ? "admin" : "user",
        status:
          user.suspended || user.status === "suspended"
            ? "suspended"
            : "active",
        created_at: user.created_at ?? null,
        last_login_at: activity.last_login_at,
        last_login_method: activity.last_login_method,
        last_active_at: activity.last_active_at ?? activity.last_login_at,
        login_count: activity.login_count,
        oauth: { github, google },
      };

      stats.totalUsers++;
      if (timestamp(row.created_at) >= cutoff) stats.newLast7Days++;
      if (timestamp(row.last_active_at) >= cutoff) stats.activeLast7Days++;
      if (!row.last_login_at) stats.noRecordedSignIn++;
      if (github.linked) stats.githubConnected++;
      if (google.linked) stats.googleConnected++;
      if (github.linked && google.linked) stats.bothConnected++;

      if (status !== "all" && row.status !== status) continue;
      if (provider === "both" && !(github.linked && google.linked)) continue;
      if (provider === "none" && (github.linked || google.linked)) continue;
      if (
        (provider === "github" || provider === "google") &&
        !row.oauth[provider].linked
      )
        continue;
      if (
        query &&
        id !== query &&
        !row.username.toLowerCase().includes(query) &&
        !row.email?.toLowerCase().includes(query)
      )
        continue;
      users.push(row);
    }

    users.sort((a, b) => {
      let order: number;
      switch (sort) {
        case "username_asc":
          order = a.username.localeCompare(b.username);
          break;
        case "username_desc":
          order = b.username.localeCompare(a.username);
          break;
        case "last_active_desc":
          order = compareDates(a.last_active_at, b.last_active_at, false);
          break;
        case "last_login_asc":
        case "last_login_desc":
          order = compareDates(
            a.last_login_at,
            b.last_login_at,
            sort === "last_login_asc",
          );
          break;
        default:
          order = compareDates(
            a.created_at,
            b.created_at,
            sort === "created_asc",
          );
      }
      return (
        order ||
        (sort === "created_desc"
          ? Number(b.id) - Number(a.id)
          : Number(a.id) - Number(b.id))
      );
    });

    const total = users.length;
    const page = Math.min(
      requestedPage,
      Math.max(1, Math.ceil(total / pageSize)),
    );
    const start = (page - 1) * pageSize;
    return c.json({
      users: users.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      stats,
    } satisfies AdminUsersResponse);
  } catch (error) {
    console.error("Failed to load admin user directory:", error);
    return c.json({ error: "Failed to load users" }, 500);
  }
});
