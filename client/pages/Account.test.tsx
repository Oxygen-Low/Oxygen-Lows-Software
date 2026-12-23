/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import React from "react";
import Account from "./Account";
import { useAuth } from "@/hooks/useAuth";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@/contexts/ThemeContext";

// Full mock of db
vi.mock("@/lib/db", () => {
  const mockClient = {
    auth: {
      updateUser: vi.fn().mockResolvedValue({ data: {}, error: null }),
      getUser: vi
        .fn()
        .mockResolvedValue({ data: { user: { id: "u", identities: [] } } }),
      getSession: vi.fn().mockResolvedValue({
        data: { session: { user: { id: "u" }, access_token: "t" } },
        error: null,
      }),
      onAuthStateChange: vi
        .fn()
        .mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    from: vi.fn((table) => {
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn(() => builder),
        order: vi.fn(() => builder),
        single: vi.fn(() => {
          if (table === "user_preferences")
            return Promise.resolve({
              data: {
                theme: "default",
                use_gradient: true,
                chatbot_default_model: "gpt-4o",
                chatbot_default_provider: "openai",
                research_agent_default_model:
                  "koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M",
                research_agent_default_provider: "horde",
                research_summarizer_default_model:
                  "koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M",
                research_summarizer_default_provider: "horde",
              },
              error: null,
            });
          return Promise.resolve({ data: null, error: null });
        }),
        insert: vi.fn(() =>
          Promise.resolve({ data: [{ id: "m-new" }], error: null }),
        ),
        upsert: vi.fn(() => Promise.resolve({ data: null, error: null })),
        delete: vi.fn(() => builder),
      };
      return builder;
    }),
    rpc: vi.fn((name) => {
      if (name === "upsert_user_preferences")
        return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: [], error: null });
    }),
    storage: {
      from: vi.fn().mockReturnThis(),
      getPublicUrl: vi.fn().mockReturnValue({ data: { publicUrl: "" } }),
      upload: vi.fn().mockResolvedValue({ data: { path: "" } }),
      remove: vi.fn().mockResolvedValue({}),
    },
  };

  return {
    getAuthenticatedClient: vi.fn(() => ({
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            single: vi.fn(() => Promise.resolve({ data: {}, error: null })),
          })),
        })),
      })),
      rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
    })),
    db: mockClient,
    supabase: mockClient,
  };
});

vi.mock("@/hooks/useAuth", () => ({ useAuth: vi.fn() }));
vi.mock("@/components/Layout", () => ({
  __esModule: true,
  default: ({ children }: any) => <div data-testid="layout">{children}</div>,
}));

// Mock Radix UI Tabs to always render children
vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: any) => <div>{children}</div>,
  TabsList: ({ children }: any) => <div>{children}</div>,
  TabsTrigger: ({ children, value }: any) => (
    <button data-value={value}>{children}</button>
  ),
  TabsContent: ({ children, value, ...props }: any) => (
    <div data-testid={`tab-${value}`} {...props}>
      {children}
    </div>
  ),
}));

// Mock sonner and toast
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

function renderAccount() {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <Account />
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe("Account Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({
      session: { user: { id: "u", email: "e@e.com" }, access_token: "t" },
    });
    // mock global fetch
    global.fetch = vi.fn().mockImplementation((url) => {
      if (String(url).includes("/api/ai/local-providers")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([]),
        });
      }
      if (String(url).includes("/api/ai/horde-status")) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({}),
        });
      }
      if (String(url).includes("/api/ai/free-usage")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              userId: "u",
              ip: "127.0.0.1",
              date: "2026-12-23",
              userCountOnIp: 1,
              models: {
                "anthropic/claude-opus-5.6": {
                  id: "anthropic/claude-opus-5.6",
                  name: "Frontier",
                  tierName: "Frontier",
                  provider: "pollinations",
                  rateDisplay: "~0.93 pts / 1k",
                },
                "openai/gpt-6.3-astra": {
                  id: "openai/gpt-6.3-astra",
                  name: "Alt Frontier",
                  tierName: "Alt Frontier",
                  provider: "pollinations",
                  rateDisplay: "~1.4 pts / 1k",
                },
                "moonshotai/kimi-k3.1-pro": {
                  id: "moonshotai/kimi-k3.1-pro",
                  name: "Sub-Frontier",
                  tierName: "Sub-Frontier",
                  provider: "pollinations",
                  rateDisplay: "~0.40 pts / 1k",
                },
                "deepseek/deepseek-v4.1-flash-1214": {
                  id: "deepseek/deepseek-v4.1-flash-1214",
                  name: "Best",
                  tierName: "Best",
                  provider: "pollinations",
                  rateDisplay: "~0.04 pts / 1k",
                },
                "anthropic/claude-haiku-5.5": {
                  id: "anthropic/claude-haiku-5.5",
                  name: "Standard",
                  tierName: "Standard",
                  provider: "pollinations",
                  rateDisplay: "~0.018 pts / 1k",
                },
                "openai/gpt-6-luna": {
                  id: "openai/gpt-6-luna",
                  name: "Cheap",
                  tierName: "Cheap",
                  provider: "pollinations",
                  rateDisplay: "~0.03 pts / 1k",
                },
                "community/YoannDev90/vercel-nemotron-3.5-lightning:free": {
                  id: "community/YoannDev90/vercel-nemotron-3.5-lightning:free",
                  name: "Free",
                  tierName: "Free",
                  provider: "pollinations",
                  rateDisplay: "0 pts",
                },
              },
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve([]),
      });
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders with correct header", async () => {
    renderAccount();
    const headers = screen.getAllByText("Your Account", { selector: "h1" });
    expect(headers.length).toBeGreaterThan(0);
  });

  it("renders the language section and display language selector", async () => {
    renderAccount();
    expect(screen.getByText("Language")).toBeDefined();
    expect(screen.getByText("Display Language")).toBeDefined();
    expect(screen.getByText("English")).toBeDefined();
  });

  it("renders additional languages section with controls", async () => {
    renderAccount();
    expect(screen.getByText("Additional Languages")).toBeDefined();
    expect(screen.getByText("Add Language")).toBeDefined();
    expect(screen.getByText("No additional languages added.")).toBeDefined();
  });

  it("shows the saved username immediately", async () => {
    const { getAuthenticatedClient, supabase } = await import("@/lib/db");
    const profile = {
      user_id: "u",
      username: "oldname",
      display_name: "Test User",
    };
    const upsert = vi.fn().mockResolvedValue({
      data: { ...profile, username: "newname" },
      error: null,
    });
    const originalGetAuthenticatedClient =
      vi.mocked(getAuthenticatedClient).getMockImplementation()!;
    // ThemeProvider also calls getAuthenticatedClient when loading
    // user_preferences, so handle both callers instead of using a one-shot mock.
    vi.mocked(getAuthenticatedClient).mockImplementation((() => ({
      from: (table: string) => {
        if (table === "profiles") {
          return { upsert };
        }
        const builder: any = {
          select: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          single: vi.fn(() => Promise.resolve({ data: null, error: null })),
        };
        return builder;
      },
      rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
    })) as any);
    const originalFrom = vi.mocked(supabase.from).getMockImplementation()!;
    vi.mocked(supabase.from).mockImplementation((table) => {
      const builder = originalFrom(table);
      if (table === "profiles") {
        vi.mocked(builder.single).mockResolvedValue({
          data: profile,
          error: null,
          count: null,
        });
      }
      return builder;
    });

    try {
      renderAccount();
      await screen.findByText("@oldname");
      fireEvent.change(screen.getByLabelText("Username"), {
        target: { value: "newname" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
      expect(await screen.findByText("@newname")).toBeDefined();
      expect(upsert).toHaveBeenCalledWith(
        expect.objectContaining({ username: "newname" }),
      );
    } finally {
      vi.mocked(getAuthenticatedClient).mockImplementation(
        originalGetAuthenticatedClient,
      );
      vi.mocked(supabase.from).mockImplementation(originalFrom);
    }
  });

  it("renders profile picture with null crop_data without throwing error", async () => {
    const { supabase } = await import("@/lib/db");
    const { storage } = await import("@/lib/storage");

    vi.spyOn(storage, "from").mockReturnValue({
      createSignedUrl: vi.fn().mockResolvedValue({
        data: { signedUrl: "https://example.com/avatar.png" },
        error: null,
      }),
    } as any);

    (supabase.from as any).mockImplementation((table: string) => {
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn(() => builder),
        order: vi.fn(() => builder),
        single: vi.fn(() => {
          if (table === "profile_pictures") {
            return Promise.resolve({
              data: {
                id: "pic-1",
                user_id: "u",
                image_url: "avatar.png",
                crop_data: null,
              },
              error: null,
            });
          }
          if (table === "profiles") {
            return Promise.resolve({
              data: {
                user_id: "u",
                username: "testuser",
                display_name: "Test User",
              },
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        }),
      };
      return builder;
    });

    renderAccount();
    expect(await screen.findByAltText("Test User")).toBeDefined();
  });

  it("renders profile picture with valid crop_data properly", async () => {
    const { supabase } = await import("@/lib/db");
    const { storage } = await import("@/lib/storage");

    vi.spyOn(storage, "from").mockReturnValue({
      createSignedUrl: vi.fn().mockResolvedValue({
        data: { signedUrl: "https://example.com/avatar.png" },
        error: null,
      }),
    } as any);

    (supabase.from as any).mockImplementation((table: string) => {
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn(() => builder),
        order: vi.fn(() => builder),
        single: vi.fn(() => {
          if (table === "profile_pictures") {
            return Promise.resolve({
              data: {
                id: "pic-1",
                user_id: "u",
                image_url: "https://example.com/avatar.png",
                crop_data: { x: 10, y: 20, width: 50, height: 50 },
              },
              error: null,
            });
          }
          if (table === "profiles") {
            return Promise.resolve({
              data: {
                user_id: "u",
                username: "testuser",
                display_name: "Test User",
              },
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        }),
      };
      return builder;
    });

    const { container } = renderAccount();
    await screen.findByText("Test User");
    const croppedDiv = container.querySelector(
      'div[style*="background-image: url(\\"https://example.com/avatar.png\\")"]',
    );
    expect(croppedDiv).toBeDefined();
  });

  it("renders Models tab and feature default pickers", async () => {
    renderAccount();
    expect(screen.getByTestId("models-tab-content")).toBeDefined();
    expect(screen.getAllByText("Models").length).toBeGreaterThan(0);
    expect(screen.getByText("Feature Default Models")).toBeDefined();
    expect(screen.getByTestId("chatbot-default-card")).toBeDefined();
    expect(screen.getByTestId("research-agent-default-card")).toBeDefined();
    expect(
      screen.getByTestId("research-summarizer-default-card"),
    ).toBeDefined();
    expect(screen.getByText("Active & Custom Models")).toBeDefined();
    expect(screen.getByText("Free Models")).toBeDefined();
    expect(
      screen.getByText(
        "No Pollinations account needed. Daily 25 points usage limit applies per user and splits between accounts sharing an IP.",
      ),
    ).toBeDefined();
    await screen.findByText("anthropic/claude-opus-5.6");
    expect(screen.getByText("openai/gpt-6.3-astra")).toBeDefined();
    expect(screen.getByText("moonshotai/kimi-k3.1-pro")).toBeDefined();
    expect(screen.getByText("deepseek/deepseek-v4.1-flash-1214")).toBeDefined();
    expect(screen.getByText("anthropic/claude-haiku-5.5")).toBeDefined();
    expect(screen.getByText("openai/gpt-6-luna")).toBeDefined();
    expect(
      screen.getByText("community/YoannDev90/vercel-nemotron-3.5-lightning:free"),
    ).toBeDefined();
    expect(screen.getByText("Frontier")).toBeDefined();
    expect(screen.getByText("Alt Frontier")).toBeDefined();
    expect(screen.getByText("Sub-Frontier")).toBeDefined();
    expect(screen.getByText("~0.40 pts / 1k")).toBeDefined();
    expect(screen.getByText("~0.04 pts / 1k")).toBeDefined();
    expect(screen.getByText("~0.03 pts / 1k")).toBeDefined();
    expect(screen.queryByText("Standard Models")).toBeNull();
    expect(screen.queryByText("Paid Models")).toBeNull();
    expect(screen.queryByText("openai/gpt-oss-20b")).toBeNull();
    expect(screen.queryByText("Qwen/Qwen3.6-35B-A3B")).toBeNull();
    expect(screen.queryByText("xiaomi/mimo-v2.5")).toBeNull();
  });

  it("opens Add Model dialog when clicking Add Model button", async () => {
    renderAccount();
    const addBtn = screen.getByTestId("add-model-btn");
    expect(addBtn).toBeDefined();
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.getByText("Register AI Model")).toBeDefined();
      expect(screen.getByLabelText(/Model ID/i)).toBeDefined();
      expect(screen.getByTestId("submit-add-model-btn")).toBeDefined();
    });
  });
});
