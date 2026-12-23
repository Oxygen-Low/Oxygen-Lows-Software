import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getModelPricing,
  calculatePointsCost,
  refreshPollinationsPricing,
  _resetPricingCacheForTesting,
  FALLBACK_MODEL_PRICING,
} from "./pollinationsPricing.ts";

describe("Pollinations Pricing Module", () => {
  beforeEach(() => {
    _resetPricingCacheForTesting();
    vi.restoreAllMocks();
  });

  it("returns fallback pricing for known free models", () => {
    const deepseek = getModelPricing("deepseek/deepseek-v4.1-flash-1214");
    expect(deepseek.promptPointsPer1k).toBe(0.015);
    expect(deepseek.completionPointsPer1k).toBe(0.06);

    const luna = getModelPricing("openai/gpt-6-luna");
    expect(luna.promptPointsPer1k).toBe(0.01);
    expect(luna.completionPointsPer1k).toBe(0.05);

    const haiku = getModelPricing("anthropic/claude-haiku-5.5");
    expect(haiku.promptPointsPer1k).toBe(0.0075);
    expect(haiku.completionPointsPer1k).toBe(0.0375);

    const opus = getModelPricing("anthropic/claude-opus-5.6");
    expect(opus.promptPointsPer1k).toBe(0.4);
    expect(opus.completionPointsPer1k).toBe(2.0);

    const astra = getModelPricing("openai/gpt-6.3-astra");
    expect(astra.promptPointsPer1k).toBe(0.6);
    expect(astra.completionPointsPer1k).toBe(3.0);

    const kimi = getModelPricing("moonshotai/kimi-k3.1-pro");
    expect(kimi.promptPointsPer1k).toBe(0.1725);
    expect(kimi.completionPointsPer1k).toBe(0.8625);

    const free = getModelPricing(
      "community/YoannDev90/vercel-nemotron-3.5-lightning:free",
    );
    expect(free.promptPointsPer1k).toBe(0);
    expect(free.completionPointsPer1k).toBe(0);
  });

  it("calculates points cost correctly (1 Pollen = 100 Points = 100 Cents)", () => {
    // 1000 prompt tokens for GPT-6 Luna = 1000 * 0.0000001 Pollen = 0.0001 Pollen = 0.01 Points (1 cent)
    // 1000 completion tokens for GPT-6 Luna = 1000 * 0.0000005 Pollen = 0.0005 Pollen = 0.05 Points (5 cents)
    const cost = calculatePointsCost("openai/gpt-6-luna", 1000, 1000);
    expect(cost).toBe(0.06);
  });

  it("refreshes pricing from Pollinations API and caches result", async () => {
    const mockApiResponse = {
      data: [
        {
          id: "openai/gpt-6-luna",
          pricing: {
            promptTextTokens: "0.0000002",
            completionTextTokens: "0.0000008",
          },
        },
      ],
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => mockApiResponse,
    } as any);

    await refreshPollinationsPricing(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const updatedLuna = getModelPricing("openai/gpt-6-luna");
    expect(updatedLuna.promptPointsPer1k).toBe(0.02);
    expect(updatedLuna.completionPointsPer1k).toBe(0.08);

    // Second call within 10 minutes should use cache without refetching
    await refreshPollinationsPricing();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("falls back gracefully when API returns error status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: false,
      status: 500,
    } as any);

    await refreshPollinationsPricing(true);
    const luna = getModelPricing("openai/gpt-6-luna");
    expect(luna.promptPointsPer1k).toBe(FALLBACK_MODEL_PRICING["openai/gpt-6-luna"].promptPointsPer1k);
  });
});
