import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { adminUsersRouter } from "./adminUsers.ts";

const { getAllUserIds, activities } = vi.hoisted(() => {
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const dateKey = (value: number) => new Date(value).toISOString().slice(0, 10);
  const recent = new Date(now).toISOString();
  const tenDaysAgo = new Date(now - 10 * dayMs).toISOString();
  const sixtyDaysAgo = new Date(now - 60 * dayMs).toISOString();
  const today = dateKey(now);
  const twoDaysAgo = dateKey(now - 2 * dayMs);
  const tenDaysKey = dateKey(now - 10 * dayMs);
  const sixtyDaysKey = dateKey(now - 60 * dayMs);
  const emptyDaily = {
    pageViews: 0,
    visits: 0,
    signIns: 0,
    apiActive: false,
    pages: {},
  };
  return {
    getAllUserIds: vi.fn(() => ["1", "2", "3", "4", "5"]),
    activities: new Map<string, any>([
      [
        "1",
        {
          version: 2,
          last_login_at: null,
          last_login_method: null,
          login_count: 0,
          last_seen_at: null,
          last_api_activity_at: null,
          last_page_view_at: null,
          last_page: null,
          page_view_count: 0,
          visit_count: 0,
          daily: {},
          recent: [],
        },
      ],
      [
        "2",
        {
          version: 2,
          last_login_at: recent,
          last_login_method: "github",
          login_count: 2,
          last_seen_at: recent,
          last_api_activity_at: null,
          last_page_view_at: recent,
          last_page: "/apps/chatbot",
          page_view_count: 8,
          visit_count: 3,
          daily: {
            [today]: {
              pageViews: 5,
              visits: 2,
              signIns: 1,
              apiActive: true,
              pages: { "/apps/chatbot": 4, "/apps/a": 1 },
            },
            [twoDaysAgo]: {
              pageViews: 3,
              visits: 1,
              signIns: 1,
              apiActive: false,
              pages: { "/apps/a": 2, "/apps/chatbot": 1 },
            },
          },
          recent: [
            { type: "page_view", at: recent, path: "/apps/chatbot" },
            { type: "sign_in", at: recent, method: "github" },
          ],
        },
      ],
      [
        "3",
        {
          version: 2,
          last_login_at: null,
          last_login_method: null,
          login_count: 0,
          last_seen_at: tenDaysAgo,
          last_api_activity_at: tenDaysAgo,
          last_page_view_at: null,
          last_page: null,
          page_view_count: 0,
          visit_count: 0,
          daily: {
            [tenDaysKey]: { ...emptyDaily, apiActive: true },
          },
          recent: [{ type: "api_activity", at: tenDaysAgo }],
        },
      ],
      [
        "4",
        {
          version: 2,
          last_login_at: sixtyDaysAgo,
          last_login_method: "github",
          login_count: 1,
          last_seen_at: sixtyDaysAgo,
          last_api_activity_at: null,
          last_page_view_at: null,
          last_page: null,
          page_view_count: 0,
          visit_count: 0,
          daily: {
            [sixtyDaysKey]: { ...emptyDaily, signIns: 1 },
          },
          recent: [{ type: "sign_in", at: sixtyDaysAgo, method: "github" }],
        },
      ],
    ]),
  };
});

vi.mock("../lib/auth.ts", () => ({
  resolveUserFromToken: async (token: string) => {
    if (token === "admin") return { role: "admin" };
    if (token === "user") return { role: "user" };
    return null;
  },
}));

vi.mock("../lib/dataStore.ts", () => {
  const recent = new Date().toISOString();
  const github = {
    id: "private-github-id",
    login: "alice-gh",
    token: "private-oauth-token",
  };
  const google = { id: "private-google-id", email: "provider@example.com" };
  const users: Record<string, object> = {
    "1": { role: "admin", username: "Owner", created_at: "2020-01-01" },
    "2": {
      username: "Alice",
      email: "alice@example.com",
      created_at: recent,
      auth_verifier: "secret",
      auth_salt: "salt",
      oauth: { github, google },
    },
    "3": { username: "Bob", status: "suspended", oauth: { google } },
    "4": { username: "Carol", oauth: { github } },
  };
  return { getAllUserIds, getUserById: (id: string) => users[id] };
});

vi.mock("../lib/userActivity.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/userActivity.ts")>();
  return {
    ...actual,
    getUserActivity: (id: string) => activities.get(id) ?? actual.getUserActivity(id),
  };
});

const app = new Hono();
app.route("/api/admin/users", adminUsersRouter);
const adminRequest = (query = "") =>
  app.request(`/api/admin/users${query}`, {
    headers: { Authorization: "Bearer admin" },
  });

describe("Admin user directory", () => {
  it("checks authorization before enumerating accounts and requires a bearer header", async () => {
    getAllUserIds.mockClear();
    expect((await app.request("/api/admin/users")).status).toBe(401);
    expect((await app.request("/api/admin/users?token=admin")).status).toBe(
      401,
    );
    expect(
      (
        await app.request("/api/admin/users", {
          headers: { Authorization: "Bearer user" },
        })
      ).status,
    ).toBe(403);
    expect(getAllUserIds).not.toHaveBeenCalled();
  });

  it("returns directory, range activity, trend, and stats without caching or leaking secrets", async () => {
    const response = await adminRequest("?q=ALICE@EXAMPLE.COM&range=30");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const data = await response.json();
    expect(data.total).toBe(1);
    expect(data.rangeDays).toBe(30);
    expect(typeof data.tracking_since).toBe("string");
    expect(data.daily).toHaveLength(30);
    expect(data.users[0]).toMatchObject({
      id: "2",
      username: "Alice",
      email: "alice@example.com",
      login_count: 2,
      visit_count: 3,
      page_view_count: 8,
      active_days: 2,
      top_page: "/apps/chatbot",
      last_page: "/apps/chatbot",
      oauth: {
        github: { linked: true, login: "alice-gh" },
        google: { linked: true },
      },
    });
    expect(data.users[0].last_seen_at).toEqual(expect.any(String));
    expect(data.users[0].last_page_view_at).toEqual(expect.any(String));
    const serialized = JSON.stringify(data);
    for (const secret of [
      "auth_verifier",
      "auth_salt",
      "private-github-id",
      "private-google-id",
      "private-oauth-token",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(data.stats).toEqual({
      totalUsers: 4,
      newLast7Days: 1,
      activeToday: 1,
      activeLast7Days: 1,
      activeLast30Days: 2,
      neverActive: 1,
      pageViewsInRange: 8,
      visitsInRange: 3,
      signInsInRange: 2,
      githubConnected: 2,
      googleConnected: 2,
      bothConnected: 1,
    });
    expect(data.daily[data.daily.length - 1]).toMatchObject({
      activeUsers: 1,
      pageViews: 5,
      visits: 2,
      signIns: 1,
    });
  });

  it("uses the selected range when computing per-user and global totals", async () => {
    const legacy = await (await adminRequest("?q=1")).json();
    expect(legacy.rangeDays).toBe(30);
    expect(legacy.daily).toHaveLength(30);

    const data = await (await adminRequest("?q=2&range=7")).json();
    expect(data.rangeDays).toBe(7);
    expect(data.daily).toHaveLength(7);
    expect(data.users[0]).toMatchObject({
      visit_count: 3,
      page_view_count: 8,
      active_days: 2,
      top_page: "/apps/chatbot",
    });
    expect(data.stats.pageViewsInRange).toBe(8);
  });

  it.each([
    ["?provider=both", ["2"]],
    ["?provider=google&status=suspended", ["3"]],
    ["?provider=github&sort=username_desc", ["4", "2"]],
    ["?provider=none", ["1"]],
    ["?sort=created_asc", ["1", "2", "3", "4"]],
    ["?sort=last_login_asc", ["4", "2", "1", "3"]],
    ["?sort=last_seen_desc", ["2", "3", "4", "1"]],
    ["?sort=visits_desc", ["2", "1", "3", "4"]],
    ["?sort=username_asc&page=2&pageSize=2", ["4", "1"]],
    ["?q=3", ["3"]],
    ["?activity=activeToday", ["2"]],
    ["?activity=active7d", ["2"]],
    ["?activity=active30d", ["2", "3"]],
    ["?activity=inactive30d", ["4"]],
    ["?activity=never", ["1"]],
  ])("filters and sorts %s", async (query, expected) => {
    const { users } = await (await adminRequest(query)).json();
    expect(users.map((user: { id: string }) => user.id)).toEqual(expected);
  });

  it("caps page size and handles legacy records without activity or provider metadata", async () => {
    const data = await (await adminRequest("?q=1&page=50&pageSize=300")).json();
    expect(data).toMatchObject({
      page: 1,
      pageSize: 100,
      users: [
        {
          last_login_at: null,
          last_seen_at: null,
          last_page_view_at: null,
          visit_count: 0,
          page_view_count: 0,
          top_page: null,
          email: null,
          oauth: { github: { linked: false }, google: { linked: false } },
        },
      ],
    });
  });
});

describe("Admin user activity detail", () => {
  const detail = (path: string, token = "admin") =>
    app.request(path, { headers: { Authorization: `Bearer ${token}` } });

  it("requires an admin bearer token", async () => {
    expect((await app.request("/api/admin/users/2/activity")).status).toBe(401);
    expect((await detail("/api/admin/users/2/activity", "user")).status).toBe(
      403,
    );
    expect((await detail("/api/admin/users/999/activity")).status).toBe(404);
    expect((await detail("/api/admin/users/not-a-number/activity")).status).toBe(
      404,
    );
  });

  it("returns a zero-filled daily series, recent events, and a range summary", async () => {
    const response = await detail("/api/admin/users/2/activity?range=30");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const data = await response.json();
    expect(data.rangeDays).toBe(30);
    expect(data.daily).toHaveLength(30);
    expect(data.daily[data.daily.length - 1]).toMatchObject({
      pageViews: 5,
      visits: 2,
      signIns: 1,
      active: true,
    });
    expect(data.recent[0]).toMatchObject({
      type: "page_view",
      path: "/apps/chatbot",
    });
    expect(data.summary).toMatchObject({
      page_views: 8,
      visits: 3,
      sign_ins: 2,
      active_days: 2,
      top_page: "/apps/chatbot",
      last_page: "/apps/chatbot",
    });
  });
});
