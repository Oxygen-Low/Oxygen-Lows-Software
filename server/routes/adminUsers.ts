import { Hono } from "hono";
import { resolveUserFromToken } from "../lib/auth.ts";
import { getAllUserIds, getUserById } from "../lib/dataStore.ts";
import {
  dateKeysForRange,
  getActivityTrackingSince,
  getDailyActivity,
  getRecentActivityInRange,
  getUserActivity,
  startOfUtcDayMs,
  summarizeActivity,
} from "../lib/userActivity.ts";
import {
  adminUserActivityFilters,
  adminUserProviderFilters,
  adminUserRanges,
  adminUserSearchLimit,
  adminUserSorts,
  adminUserStatusFilters,
  type AdminUser,
  type AdminUserDailyPoint,
  type AdminUserProvider,
  type AdminUsersResponse,
} from "../../shared/adminUsers.ts";

export const adminUsersRouter = new Hono();

const dayMs = 24 * 60 * 60 * 1000;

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

function filterRange(value: string | undefined): string {
  return adminUserRanges.find((option) => option === value) ?? "30";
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

function bearerToken(c: { req: { header: (name: string) => string | undefined } }) {
  return c.req.header("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
}

adminUsersRouter.get("/", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const token = bearerToken(c);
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
  const activityFilter = filterValue(
    c.req.query("activity"),
    adminUserActivityFilters,
  );
  const rangeDays = Number(filterRange(c.req.query("range")));
  const sort = filterValue(c.req.query("sort"), adminUserSorts);
  const pageSize = Math.min(positiveInteger(c.req.query("pageSize"), 25), 100);
  const requestedPage = positiveInteger(c.req.query("page"), 1);

  try {
    const now = Date.now();
    const cutoff7 = now - 7 * dayMs;
    const cutoff30 = now - 30 * dayMs;
    const todayCutoff = startOfUtcDayMs(now);
    const dailyMap = new Map<string, AdminUserDailyPoint>();
    for (const date of dateKeysForRange(rangeDays, now)) {
      dailyMap.set(date, {
        date,
        activeUsers: 0,
        pageViews: 0,
        visits: 0,
        signIns: 0,
      });
    }

    const stats: AdminUsersResponse["stats"] = {
      totalUsers: 0,
      newLast7Days: 0,
      activeToday: 0,
      activeLast7Days: 0,
      activeLast30Days: 0,
      neverActive: 0,
      pageViewsInRange: 0,
      visitsInRange: 0,
      signInsInRange: 0,
      githubConnected: 0,
      googleConnected: 0,
      bothConnected: 0,
    };
    const users: AdminUser[] = [];

    for (const id of getAllUserIds()) {
      const user = getUserById(id);
      if (!user) continue;
      const activity = getUserActivity(id);
      const summary = summarizeActivity(activity, rangeDays, now);
      const github = providerSummary(user.oauth?.github);
      const google = providerSummary(user.oauth?.google);
      const lastSeenMs = timestamp(activity.last_seen_at);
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
        last_seen_at: activity.last_seen_at,
        last_page_view_at: activity.last_page_view_at,
        last_api_activity_at: activity.last_api_activity_at,
        last_page: activity.last_page,
        visit_count: summary.visits,
        page_view_count: summary.pageViews,
        active_days: summary.activeDays,
        top_page: summary.topPage,
        login_count: activity.login_count,
        oauth: { github, google },
      };

      stats.totalUsers++;
      if (timestamp(row.created_at) >= cutoff7) stats.newLast7Days++;
      if (lastSeenMs >= todayCutoff) stats.activeToday++;
      if (lastSeenMs >= cutoff7) stats.activeLast7Days++;
      if (lastSeenMs >= cutoff30) stats.activeLast30Days++;
      if (!lastSeenMs) stats.neverActive++;
      stats.pageViewsInRange += summary.pageViews;
      stats.visitsInRange += summary.visits;
      stats.signInsInRange += summary.signIns;
      if (github.linked) stats.githubConnected++;
      if (google.linked) stats.googleConnected++;
      if (github.linked && google.linked) stats.bothConnected++;

      for (const [date, entry] of Object.entries(activity.daily)) {
        const point = dailyMap.get(date);
        if (!point) continue;
        point.pageViews += entry.pageViews;
        point.visits += entry.visits;
        point.signIns += entry.signIns;
        if (
          entry.pageViews > 0 ||
          entry.visits > 0 ||
          entry.signIns > 0 ||
          entry.apiActive
        ) {
          point.activeUsers++;
        }
      }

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
      if (activityFilter !== "all") {
        if (activityFilter === "activeToday" && lastSeenMs < todayCutoff)
          continue;
        if (activityFilter === "active7d" && lastSeenMs < cutoff7) continue;
        if (activityFilter === "active30d" && lastSeenMs < cutoff30) continue;
        if (
          activityFilter === "inactive30d" &&
          !(lastSeenMs > 0 && lastSeenMs < cutoff30)
        )
          continue;
        if (activityFilter === "never" && lastSeenMs) continue;
      }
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
        case "last_seen_desc":
          order = compareDates(a.last_seen_at, b.last_seen_at, false);
          break;
        case "last_seen_asc":
          order = compareDates(a.last_seen_at, b.last_seen_at, true);
          break;
        case "visits_desc":
          order = b.visit_count - a.visit_count;
          break;
        case "page_views_desc":
          order = b.page_view_count - a.page_view_count;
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
      rangeDays,
      tracking_since: getActivityTrackingSince(),
      daily: [...dailyMap.values()],
      stats,
    } satisfies AdminUsersResponse);
  } catch (error) {
    console.error("Failed to load admin user directory:", error);
    return c.json({ error: "Failed to load users" }, 500);
  }
});

adminUsersRouter.get("/:id/activity", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const token = bearerToken(c);
  const admin = token ? await resolveUserFromToken(token) : null;
  if (!admin) return c.json({ error: "Unauthorized" }, 401);
  if (admin.role !== "admin")
    return c.json({ error: "Forbidden: Admin access required" }, 403);

  const id = c.req.param("id");
  if (!id || !/^\d+$/.test(id)) {
    return c.json({ error: "User not found" }, 404);
  }
  const user = getUserById(id);
  if (!user) return c.json({ error: "User not found" }, 404);

  const rangeDays = Number(filterRange(c.req.query("range")));
  const now = Date.now();
  try {
    const activity = getUserActivity(id);
    const summary = summarizeActivity(activity, rangeDays, now);
    return c.json({
      tracking_since: getActivityTrackingSince(),
      rangeDays,
      daily: getDailyActivity(activity, rangeDays, now),
      recent: getRecentActivityInRange(activity, rangeDays, now),
      summary: {
        last_seen_at: activity.last_seen_at,
        last_login_at: activity.last_login_at,
        last_page_view_at: activity.last_page_view_at,
        last_api_activity_at: activity.last_api_activity_at,
        last_page: activity.last_page,
        login_count: activity.login_count,
        sign_ins: summary.signIns,
        page_views: summary.pageViews,
        visits: summary.visits,
        active_days: summary.activeDays,
        top_page: summary.topPage,
      },
    });
  } catch (error) {
    console.error("Failed to load user activity:", error);
    return c.json({ error: "Failed to load activity" }, 500);
  }
});
