/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type {
  AdminUserActivityResponse,
  AdminUsersResponse,
} from "@shared/adminUsers";
import AdminUsers from "./AdminUsers";

vi.mock("@/components/Layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { access_token: "admin-token" } }),
}));
vi.mock("@/contexts/LanguageContext", async () => {
  const { createTranslator } = await import("@/lib/i18n");
  const { en } = await import("@/locales");
  const t = createTranslator(en, en);
  return { useTranslation: () => ({ t, languageCode: "en" }) };
});

const nowIso = new Date().toISOString();
const today = nowIso.slice(0, 10);

const result: AdminUsersResponse = {
  users: [
    {
      id: "2",
      username: "Alice",
      email: "alice@example.com",
      role: "user",
      status: "active",
      created_at: "2026-01-01T00:00:00Z",
      last_seen_at: nowIso,
      last_page_view_at: nowIso,
      last_api_activity_at: null,
      last_page: "/apps/chatbot",
      last_login_at: null,
      last_login_method: null,
      visit_count: 3,
      page_view_count: 8,
      active_days: 2,
      top_page: "/apps/chatbot",
      login_count: 0,
      oauth: {
        github: { linked: true, login: "alice-gh" },
        google: { linked: false },
      },
    },
  ],
  page: 1,
  pageSize: 25,
  total: 1,
  rangeDays: 30,
  tracking_since: "2026-12-23T00:00:00.000Z",
  daily: [
    { date: today, activeUsers: 1, pageViews: 5, visits: 2, signIns: 1 },
  ],
  stats: {
    totalUsers: 1,
    newLast7Days: 0,
    activeToday: 1,
    activeLast7Days: 1,
    activeLast30Days: 1,
    neverActive: 0,
    pageViewsInRange: 5,
    visitsInRange: 2,
    signInsInRange: 1,
    githubConnected: 1,
    googleConnected: 0,
    bothConnected: 0,
  },
};

const detail: AdminUserActivityResponse = {
  tracking_since: result.tracking_since,
  rangeDays: 30,
  daily: [
    { date: today, pageViews: 5, visits: 2, signIns: 1, active: true },
  ],
  recent: [
    { type: "page_view", at: nowIso, path: "/apps/chatbot" },
    { type: "sign_in", at: nowIso, method: "github" },
  ],
  summary: {
    last_seen_at: nowIso,
    last_login_at: null,
    last_page_view_at: nowIso,
    last_api_activity_at: null,
    last_page: "/apps/chatbot",
    login_count: 0,
    sign_ins: 1,
    page_views: 5,
    visits: 2,
    active_days: 1,
    top_page: "/apps/chatbot",
  },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPage() {
  render(
    <MemoryRouter>
      <AdminUsers />
    </MemoryRouter>,
  );
}

it("renders stats, trend, tracking notice, and directory rows; requests with the admin bearer token", async () => {
  const fetchUsers = vi.fn().mockResolvedValue(Response.json(result));
  vi.stubGlobal("fetch", fetchUsers);
  renderPage();

  expect(await screen.findByText("alice@example.com")).toBeTruthy();
  expect(screen.getByText("GitHub · Connected")).toBeTruthy();
  expect(screen.getByText("Google · Not connected")).toBeTruthy();
  expect(
    screen.getByText(/Activity tracking began on .*Earlier visits were not recorded\./),
  ).toBeTruthy();
  expect(screen.getByText("Page view")).toBeTruthy();
  expect(
    screen.getByRole("img", { name: "Daily active users and page views" }),
  ).toBeTruthy();
  expect(screen.getAllByText("Active today").length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Alice" })).toBeTruthy();

  const [url, init] = fetchUsers.mock.calls[0];
  expect(url).toContain("/api/admin/users?");
  expect(url).toContain("activity=all");
  expect(url).toContain("range=30");
  expect(url).toContain("sort=last_seen_desc");
  expect(init).toMatchObject({
    headers: { Authorization: "Bearer admin-token" },
  });
});

it("debounces search and updates range and activity filters", async () => {
  const fetchUsers = vi
    .fn()
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValue(
      Response.json({ ...result, users: [], total: 0, daily: [] }),
    );
  vi.stubGlobal("fetch", fetchUsers);
  renderPage();
  await screen.findByText("alice@example.com");

  fireEvent.change(screen.getByLabelText("Search users"), {
    target: { value: "missing@example.com" },
  });
  await waitFor(() =>
    expect(fetchUsers).toHaveBeenLastCalledWith(
      expect.stringContaining("q=missing%40example.com"),
      expect.anything(),
    ),
  );
  expect(await screen.findByText("No users found.")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Time range"), {
    target: { value: "7" },
  });
  await waitFor(() =>
    expect(fetchUsers).toHaveBeenLastCalledWith(
      expect.stringContaining("range=7"),
      expect.anything(),
    ),
  );

  fireEvent.change(screen.getByLabelText("Activity"), {
    target: { value: "active7d" },
  });
  await waitFor(() =>
    expect(fetchUsers).toHaveBeenLastCalledWith(
      expect.stringContaining("activity=active7d"),
      expect.anything(),
    ),
  );
});

it("opens a per-user activity drawer and loads its detail", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(Response.json(detail));
  vi.stubGlobal("fetch", fetchMock);
  renderPage();

  fireEvent.click(await screen.findByRole("button", { name: "Alice" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(fetchMock.mock.calls[1][0]).toBe(
    "/api/admin/users/2/activity?range=30",
  );
  expect(fetchMock.mock.calls[1][1]).toMatchObject({
    headers: { Authorization: "Bearer admin-token" },
  });
  expect(await screen.findByText("Activity for Alice")).toBeTruthy();
  expect(screen.getByText("Recent activity")).toBeTruthy();
  expect(screen.getByText("Viewed page · /apps/chatbot")).toBeTruthy();
  expect(screen.getByText("Signed in")).toBeTruthy();
});

it("can retry load errors and displays the forbidden state", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  );
  renderPage();

  expect((await screen.findByRole("alert")).textContent).toBe(
    "Unable to load users.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Administrator access is required",
  );
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});
