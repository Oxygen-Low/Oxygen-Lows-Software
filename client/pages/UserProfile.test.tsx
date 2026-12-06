/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import UserProfile from "./UserProfile";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/db";

let mockProfileData: any = {
  user_id: "user-123",
  username: "testuser",
  display_name: "Test User",
  bio: "Hello world",
  show_email: false,
  email: "test@example.com",
  language: "English",
  additional_languages: [],
};

vi.mock("@/hooks/useAuth", () => ({
  useAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const mockClient = {
    from: vi.fn((table: string) => {
      let username: string | undefined;
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn((field: string, value: string) => {
          if (field === "username") username = value;
          return builder;
        }),
        or: vi.fn(() => builder),
        single: vi.fn(() => {
          if (table === "profiles") {
            return Promise.resolve({
              data:
                mockProfileData?.username === username ? mockProfileData : null,
              error: null,
            });
          }
          if (table === "user_preferences") {
            return Promise.resolve({
              data: { profile_picture_path: null },
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        }),
        maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      };
      return builder;
    }),
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: "" } }),
      })),
    },
  };

  return {
    db: mockClient,
    supabase: mockClient,
  };
});

vi.mock("@/components/Layout", () => ({
  __esModule: true,
  default: ({ children }: any) => <div data-testid="layout">{children}</div>,
}));

describe("UserProfile Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({
      session: { user: { id: "user-123", email: "test@example.com" } },
      loading: false,
    });
    mockProfileData = {
      user_id: "user-123",
      username: "testuser",
      display_name: "Test User",
      bio: "Hello world",
      show_email: false,
      email: "test@example.com",
      language: "English",
      additional_languages: [],
    };
  });

  afterEach(() => {
    cleanup();
  });

  it("renders user profile with public language and flag", async () => {
    render(
      <MemoryRouter initialEntries={["/users/testuser"]}>
        <Routes>
          <Route path="/users/:username" element={<UserProfile />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Test User")).toBeDefined();
      expect(screen.getByText("@testuser")).toBeDefined();
      expect(screen.getByText("English")).toBeDefined();
      const flagImg = document.querySelector(
        "img[src*='flagcdn.com/w40/gb.png']",
      );
      expect(flagImg).not.toBeNull();
    });
  });

  it("shows User not found when the profile query returns no row and no error", async () => {
    mockProfileData = null;

    render(
      <MemoryRouter initialEntries={["/users/missing"]}>
        <Routes>
          <Route path="/users/:username" element={<UserProfile />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("User not found")).toBeDefined();
    expect(supabase.from).toHaveBeenCalledTimes(1);
    expect(supabase.from).toHaveBeenCalledWith("profiles");
  });

  it("renders user profile with additional cosmetic languages and flags", async () => {
    mockProfileData = {
      user_id: "user-456",
      username: "polyglot",
      display_name: "Polyglot User",
      bio: "I speak multiple languages!",
      show_email: false,
      email: "poly@example.com",
      language: "English",
      additional_languages: ["Korean", "Japanese", "Spanish"],
    };

    render(
      <MemoryRouter initialEntries={["/users/polyglot"]}>
        <Routes>
          <Route path="/users/:username" element={<UserProfile />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Polyglot User")).toBeDefined();
      expect(screen.getByText("@polyglot")).toBeDefined();
      expect(screen.getByText("English")).toBeDefined();
      expect(screen.getByText("Korean")).toBeDefined();
      expect(screen.getByText("Japanese")).toBeDefined();
      expect(screen.getByText("Spanish")).toBeDefined();

      expect(
        document.querySelector("img[src*='flagcdn.com/w40/gb.png']"),
      ).not.toBeNull();
      expect(
        document.querySelector("img[src*='flagcdn.com/w40/kr.png']"),
      ).not.toBeNull();
      expect(
        document.querySelector("img[src*='flagcdn.com/w40/jp.png']"),
      ).not.toBeNull();
      expect(
        document.querySelector("img[src*='flagcdn.com/w40/es.png']"),
      ).not.toBeNull();
    });
  });

  it.each(["oxygen-low", "test-user"])(
    "loads the profile for the hyphenated username %s",
    async (username) => {
      mockProfileData = { ...mockProfileData, username };

      render(
        <MemoryRouter initialEntries={[`/users/${username}`]}>
          <Routes>
            <Route path="/users/:username" element={<UserProfile />} />
          </Routes>
        </MemoryRouter>,
      );

      expect(await screen.findByText(`@${username}`)).toBeDefined();
    },
  );
});
