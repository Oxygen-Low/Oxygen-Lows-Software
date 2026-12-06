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
import type { AdminUsersResponse } from "@shared/adminUsers";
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

const result: AdminUsersResponse = {
  users: [
    {
      id: "2",
      username: "Alice",
      email: "alice@example.com",
      role: "user",
      status: "active",
      created_at: "2026-01-01T00:00:00Z",
      last_active_at: null,
      last_login_at: null,
      last_login_method: null,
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
  stats: {
    totalUsers: 1,
    activeLast7Days: 0,
    newLast7Days: 0,
    noRecordedSignIn: 1,
    githubConnected: 1,
    googleConnected: 0,
    bothConnected: 0,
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

it("shows account email and provider badges, and searches with the admin bearer token", async () => {
  const fetchUsers = vi
    .fn()
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(Response.json({ ...result, users: [], total: 0 }));
  vi.stubGlobal("fetch", fetchUsers);
  renderPage();

  expect(await screen.findByText("alice@example.com")).toBeTruthy();
  expect(screen.getByTitle("alice-gh").textContent).toBe("Connected");
  expect(screen.getByText("Not connected")).toBeTruthy();
  expect(screen.getAllByText("Not recorded")).toHaveLength(3);

  fireEvent.change(screen.getByLabelText("Search users"), {
    target: { value: "missing@example.com" },
  });
  await waitFor(() =>
    expect(fetchUsers).toHaveBeenLastCalledWith(
      expect.stringContaining("q=missing%40example.com"),
      expect.objectContaining({
        headers: { Authorization: "Bearer admin-token" },
      }),
    ),
  );
  expect(await screen.findByText("No users found.")).toBeTruthy();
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
