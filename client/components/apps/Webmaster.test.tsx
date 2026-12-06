// @vitest-environment jsdom
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { WebmasterApp } from "./Webmaster";
import * as authHook from "@/hooks/useAuth";

const translations: Record<string, string> = {
  "apps.webmasterDomainsTitle": "Domains",
  "apps.webmasterMyDomains": "My Domains",
  "apps.webmasterAllDomains": "All Domains",
  "apps.webmasterMyDomainsDesc":
    "Domains owned by your account. Verify DNS records, trigger crawls, and review indexed pages.",
  "apps.webmasterAllDomainsDesc":
    "All domains stored on this server, including domains submitted by other users.",
  "apps.webmasterNoOwnedDomains": "You haven't added any domains yet",
  "apps.webmasterNoOwnedDomainsDesc":
    "Use the submission form above or the Add Domain button to register one.",
  "apps.webmasterNoDomains": "No domains stored yet",
  "apps.webmasterNoDomainsDesc":
    "Domains submitted by any user will appear here.",
};

vi.mock("@/hooks/useAuth");
vi.mock("@/contexts/LanguageContext", () => ({
  useTranslation: () => ({
    t: (key: string, _params?: unknown, defaultVal?: string) =>
      defaultVal || translations[key] || key,
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("WebmasterApp", () => {
  beforeEach(() => {
    vi.mocked(authHook.useAuth).mockReturnValue({
      session: { user: { id: "test-user-id" }, access_token: "test-token" },
      loading: false,
      error: null,
      signIn: vi.fn(),
      signUp: vi.fn(),
      signOut: vi.fn(),
    } as any);

    // Mock fetch for stats and sites
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/webmaster/sites")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ sites: [] }),
        });
      }
      if (url.includes("/api/webmaster/stats")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              totalSites: 0,
              totalPagesIndexed: 5,
              globalIndexCount: 5,
              botUserAgent: "oxylow-search/1.0",
              botContactEmail: "support@oxygenlow.com",
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    }) as any;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the webmaster console with bot compliance information", async () => {
    render(<WebmasterApp />);
    expect(screen.getByText("Webmaster Console")).toBeDefined();
    expect(screen.getByText(/support@oxygenlow.com/i)).toBeDefined();
    expect(screen.getByPlaceholderText("https://example.com")).toBeDefined();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("displays Crawling badge for actively crawling sites and Queued ([position]) for queued sites", async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/webmaster/sites")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              sites: [
                {
                  id: "site-1",
                  userId: "test-user-id",
                  url: "https://first-site.org",
                  domain: "first-site.org",
                  status: "crawling",
                  verified: true,
                  verificationToken: "token-1",
                  pageCount: 0,
                  createdAt: new Date().toISOString(),
                  logs: [],
                  queuePosition: null,
                },
                {
                  id: "site-2",
                  userId: "test-user-id",
                  url: "https://second-site.org",
                  domain: "second-site.org",
                  status: "pending",
                  verified: true,
                  verificationToken: "token-2",
                  pageCount: 0,
                  createdAt: new Date().toISOString(),
                  logs: [],
                  queuePosition: 1,
                },
              ],
            }),
        });
      }
      if (url.includes("/api/webmaster/stats")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              totalSites: 2,
              totalPagesIndexed: 0,
              globalIndexCount: 0,
              botUserAgent: "oxylow-search/1.0",
              botContactEmail: "support@oxygenlow.com",
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    }) as any;

    render(<WebmasterApp />);
    expect(await screen.findByText("Crawling")).toBeDefined();
    expect(await screen.findByText("Queued (1)")).toBeDefined();
  });

  it("lets admins switch between their own domains and all stored domains", async () => {
    vi.mocked(authHook.useAuth).mockReturnValue({
      session: {
        user: { id: "admin-user-id", role: "admin" },
        access_token: "test-token",
      },
      loading: false,
      error: null,
      signIn: vi.fn(),
      signUp: vi.fn(),
      signOut: vi.fn(),
    } as any);

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/webmaster/sites")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              sites: [
                {
                  id: "admin-site",
                  userId: "admin-user-id",
                  url: "https://admin-site.org",
                  domain: "admin-site.org",
                  status: "indexed",
                  verified: true,
                  verificationToken: "token-admin",
                  pageCount: 3,
                  createdAt: new Date().toISOString(),
                  logs: [],
                },
                {
                  id: "other-site",
                  userId: "other-user-id",
                  url: "https://other-site.org",
                  domain: "other-site.org",
                  status: "unverified",
                  verified: false,
                  verificationToken: "token-other",
                  pageCount: 0,
                  createdAt: new Date().toISOString(),
                  logs: [],
                },
              ],
            }),
        });
      }
      if (url.includes("/api/webmaster/stats")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              totalSites: 2,
              totalPagesIndexed: 3,
              globalIndexCount: 3,
              botUserAgent: "oxylow-search/1.0",
              botContactEmail: "support@oxygenlow.com",
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    }) as any;

    render(<WebmasterApp />);

    expect(
      await screen.findByText("https://admin-site.org"),
    ).toBeDefined();
    expect(screen.queryByText("https://other-site.org")).toBeNull();
    expect(screen.getByRole("tab", { name: /My Domains/ })).toBeDefined();

    const allDomainsTab = screen.getByRole("tab", { name: /All Domains/ });
    fireEvent.keyDown(allDomainsTab, { key: "Enter" });
    fireEvent.click(allDomainsTab);

    expect(await screen.findByText("https://other-site.org")).toBeDefined();
    expect(screen.getByText("https://admin-site.org")).toBeDefined();
  });
});
