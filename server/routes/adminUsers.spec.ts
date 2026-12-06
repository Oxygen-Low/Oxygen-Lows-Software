import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { adminUsersRouter } from "./adminUsers.ts";

const { getAllUserIds } = vi.hoisted(() => ({
  getAllUserIds: vi.fn(() => ["1", "2", "3", "4", "5"]),
}));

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

vi.mock("../lib/userActivity.ts", () => ({
  getUserActivity: (id: string) => ({
    last_login_at: id === "2" ? new Date().toISOString() : null,
    last_login_method: id === "2" ? "github" : null,
    last_active_at: id === "3" ? new Date().toISOString() : null,
    login_count: id === "2" ? 2 : 0,
  }),
}));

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

  it("returns only directory fields with global statistics and no caching", async () => {
    const response = await adminRequest("?q=ALICE@EXAMPLE.COM");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const data = await response.json();
    expect(data.total).toBe(1);
    expect(data.users[0]).toMatchObject({
      id: "2",
      username: "Alice",
      email: "alice@example.com",
      login_count: 2,
      oauth: {
        github: { linked: true, login: "alice-gh" },
        google: { linked: true },
      },
    });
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
      activeLast7Days: 2,
      noRecordedSignIn: 3,
      githubConnected: 2,
      googleConnected: 2,
      bothConnected: 1,
    });
  });

  it.each([
    ["?provider=both", ["2"]],
    ["?provider=google&status=suspended", ["3"]],
    ["?provider=github&sort=username_desc", ["4", "2"]],
    ["?provider=none", ["1"]],
    ["?sort=created_asc", ["1", "2", "3", "4"]],
    ["?sort=last_login_asc", ["2", "1", "3", "4"]],
    ["?sort=username_asc&page=2&pageSize=2", ["4", "1"]],
    ["?q=3", ["3"]],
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
          last_active_at: null,
          email: null,
          oauth: { github: { linked: false }, google: { linked: false } },
        },
      ],
    });
  });
});
