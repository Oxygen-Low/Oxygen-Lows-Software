/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor, cleanup } from "@testing-library/react";
import React from "react";
import { useAiModels, BUILTIN_MODELS, SUPPORTED_PROVIDERS } from "./useAiModels";

vi.mock("@/lib/db", () => {
  const mockClient = {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: {
          session: { user: { id: "test-user-id" }, access_token: "mock-token" },
        },
        error: null,
      }),
      getUser: vi
        .fn()
        .mockResolvedValue({ data: { user: { id: "test-user-id" } } }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
  };

  return {
    db: mockClient,
    supabase: mockClient,
    getAuthenticatedClient: () => mockClient,
  };
});

vi.mock("@/services/pollinationsClient", () => ({
  fetchPollinationsBalance: vi.fn().mockImplementation(async (key?: string) => {
    if (key && key.trim()) {
      return 15.5;
    }
    return 0;
  }),
}));

describe("useAiModels Hook (Pollinations Exclusive)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (typeof url === "string" && url.includes("/api/ai/keys")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              success: true,
              prefix: "pk_test_12345",
              keys: [
                {
                  provider: "pollinations",
                  prefix: "pk_test_12345",
                  isConfigured: true,
                },
              ],
            }),
        });
      }
      if (typeof url === "string" && url.includes("/api/ai/free-usage")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              userId: "test-user-id",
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
        status: 200,
        json: () => Promise.resolve({ ok: true, balance: 15.5, pollen: 15.5 }),
        text: () => Promise.resolve(""),
      } as unknown as Response);
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    global.fetch = originalFetch;
  });

  it("loads only Pollinations in supported providers and derives free models from the server", async () => {
    const { result } = renderHook(() => useAiModels());

    expect(SUPPORTED_PROVIDERS.length).toBe(1);
    expect(SUPPORTED_PROVIDERS[0].id).toBe("pollinations");
    expect(BUILTIN_MODELS.length).toBe(0);

    await waitFor(() => {
      expect(result.current.freeModels.length).toBe(7);
    });
    expect(
      result.current.freeModels.some((m) => m.model_id === "anthropic/claude-opus-5.6" && m.name === "Frontier"),
    ).toBe(true);
    expect(
      result.current.freeModels.some((m) => m.model_id === "openai/gpt-6.3-astra" && m.name === "Alt Frontier"),
    ).toBe(true);
    expect(
      result.current.freeModels.some((m) => m.model_id === "moonshotai/kimi-k3.1-pro" && m.name === "Sub-Frontier"),
    ).toBe(true);
    expect(
      result.current.freeModels.some((m) => m.model_id === "deepseek/deepseek-v4.1-flash-1214" && m.name === "Best"),
    ).toBe(true);
    expect(
      result.current.freeModels.some((m) => m.model_id === "anthropic/claude-haiku-5.5" && m.name === "Standard"),
    ).toBe(true);
    expect(
      result.current.freeModels.some((m) => m.model_id === "openai/gpt-6-luna" && m.name === "Cheap"),
    ).toBe(true);
    expect(
      result.current.freeModels.some(
        (m) =>
          m.model_id === "community/YoannDev90/vercel-nemotron-3.5-lightning:free" &&
          m.name === "Free" &&
          m.provider === "pollinations",
      ),
    ).toBe(true);
    expect(
      result.current.models.some((m) => m.provider === "horde"),
    ).toBe(false);
    expect(
      result.current.freeModels.some((m) => m.model_id === "Qwen/Qwen3.6-35B-A3B"),
    ).toBe(false);
    expect((result.current as any).standardModels).toBeUndefined();
    expect((result.current as any).paidModels).toBeUndefined();
  });

  it("manages Pollinations API key server-side and queries Pollen balance", async () => {
    const { result } = renderHook(() => useAiModels());

    expect(result.current.pollinationsApiKey).toBe("");
    expect(result.current.pollenBalance).toBe(0);
    expect(result.current.isProviderConfigured("pollinations")).toBe(false);

    await act(async () => {
      await result.current.setPollinationsApiKey("pk_test_12345");
    });

    expect(result.current.isPollinationsConfigured).toBe(true);
    expect(result.current.isProviderConfigured("pollinations")).toBe(true);
    expect(result.current.configuredProviders).toContain("pollinations");
    expect(result.current.pollenBalance).toBe(15.5);
  });

  it("allows adding and removing custom Pollinations models", async () => {
    const { result } = renderHook(() => useAiModels());

    await act(async () => {
      await result.current.addCustomModel({
        model_id: "custom/my-fine-tuned-model",
        name: "My Custom Model",
      });
    });

    expect(
      result.current.models.some((m) => m.model_id === "custom/my-fine-tuned-model"),
    ).toBe(true);
    expect(
      result.current.customModels.some((m) => m.model_id === "custom/my-fine-tuned-model"),
    ).toBe(true);

    await act(async () => {
      await result.current.removeCustomModel("custom/my-fine-tuned-model");
    });

    expect(
      result.current.customModels.some((m) => m.model_id === "custom/my-fine-tuned-model"),
    ).toBe(false);
  });

  it("updates chatbot and feature default models", async () => {
    const { result } = renderHook(() => useAiModels());

    await act(async () => {
      await result.current.setChatbotDefault("deepseek-r1");
    });

    expect(result.current.chatbotDefaultModel).toBe("deepseek-r1");
  });

  it("toggles and persists pollinations supporter mode", async () => {
    const { result } = renderHook(() => useAiModels());

    expect(result.current.isPollinationsSupporter).toBe(false);

    act(() => {
      result.current.setIsPollinationsSupporter(true);
    });

    expect(result.current.isPollinationsSupporter).toBe(true);
    expect(localStorage.getItem("oxygen_pollinations_is_supporter")).toBe("true");

    act(() => {
      result.current.setIsPollinationsSupporter(false);
    });

    expect(result.current.isPollinationsSupporter).toBe(false);
    expect(localStorage.getItem("oxygen_pollinations_is_supporter")).toBe("false");
  });
});

