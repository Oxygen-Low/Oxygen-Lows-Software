import { describe, expect, it } from "vitest";
import {
  getReasoningProviderFields,
  resolveReasoningCapability,
} from "./reasoning";

describe("reasoning capability registry", () => {
  it("marks known Pollinations reasoning models as native, but not unverified models", () => {
    const deepseek = resolveReasoningCapability(
      "pollinations",
      "deepseek/deepseek-v4.1-flash-1214",
    );
    expect(deepseek).toMatchObject({
      supported: true,
      canDisable: true,
      protocol: "pollinations",
    });

    expect(
      resolveReasoningCapability(
        "pollinations",
        "community/YoannDev90/vercel-nemotron-3.5-lightning:free",
      ).supported,
    ).toBe(true);

    const unsupported = resolveReasoningCapability(
      "pollinations",
      "community/example/unknown-chat-model",
    );
    expect(unsupported.supported).toBe(false);
    expect(
      resolveReasoningCapability("pollinations", "anthropic/claude-haiku-5.5")
        .supported,
    ).toBe(true);
  });

  it("resolves protocol-specific capabilities", () => {
    expect(resolveReasoningCapability("anthropic", "claude-sonnet-5")).toEqual({
      supported: true,
      canDisable: true,
      protocol: "anthropic",
      returns: "full",
      variant: "anthropic-adaptive-off",
    });
    expect(resolveReasoningCapability("anthropic", "claude-sonnet-4-6")).toMatchObject({
      supported: true,
      canDisable: true,
      variant: "anthropic-budget",
    });
    expect(resolveReasoningCapability("anthropic", "claude-opus-5.6")).toMatchObject({
      supported: true,
      canDisable: false,
      variant: "anthropic-adaptive-no-off",
    });
    expect(resolveReasoningCapability("google", "gemini-3.8-flash")).toEqual({
      supported: true,
      canDisable: true,
      protocol: "google",
      returns: "full",
    });
    expect(resolveReasoningCapability("openai", "gpt-5.4")).toMatchObject({
      supported: true,
      canDisable: true,
      protocol: "openai",
      returns: "summary",
    });
    expect(resolveReasoningCapability("openai", "o3")).toMatchObject({
      supported: true,
      canDisable: false,
    });
    expect(resolveReasoningCapability("openai", "gpt-4o-mini").supported).toBe(
      false,
    );
    expect(
      resolveReasoningCapability("local-ollama", "ollama:qwen3:8b"),
    ).toMatchObject({ supported: true, protocol: "ollama" });
  });
});

describe("reasoning provider fields", () => {
  it("maps Pollinations on/off to reasoning_effort", () => {
    const cap = resolveReasoningCapability(
      "pollinations",
      "deepseek/deepseek-v4.1-flash-1214",
    );
    expect(getReasoningProviderFields(cap, "on")).toEqual({
      reasoning_effort: "medium",
    });
    expect(getReasoningProviderFields(cap, "off")).toEqual({
      reasoning_effort: "none",
    });
  });

  it("maps Anthropic, Google, OpenRouter, Ollama and llama.cpp controls", () => {
    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("anthropic", "claude-sonnet-4-6"),
        "on",
      ),
    ).toMatchObject({ thinking: { type: "enabled" } });
    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("anthropic", "claude-sonnet-4-6"),
        "off",
      ),
    ).toEqual({ thinking: { type: "disabled" } });
    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("anthropic", "claude-sonnet-5"),
        "on",
      ),
    ).toEqual({
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
    });
    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("anthropic", "claude-sonnet-5"),
        "off",
      ),
    ).toEqual({ thinking: { type: "disabled" } });

    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("google", "gemini-3.8-flash"),
        "on",
      ),
    ).toEqual({
      generationConfig: {
        thinkingConfig: { includeThoughts: true, thinkingBudget: 4096 },
      },
    });
    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("google", "gemini-3.8-flash"),
        "off",
      ),
    ).toEqual({
      generationConfig: {
        thinkingConfig: { includeThoughts: false, thinkingBudget: 0 },
      },
    });

    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("openrouter", "deepseek/deepseek-r1"),
        "on",
      ),
    ).toMatchObject({ reasoning: { enabled: true }, include_reasoning: true });
    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("local-ollama", "ollama:qwen3:8b"),
        "off",
      ),
    ).toEqual({ think: false });
    expect(
      getReasoningProviderFields(
        resolveReasoningCapability("local-llamacpp", "llamacpp:8080:qwen3-8b"),
        "on",
      ),
    ).toEqual({ chat_template_kwargs: { enable_thinking: true } });
  });

  it("never sends a fake disable field for always-on models", () => {
    const cap = resolveReasoningCapability("openai", "o3");
    expect(getReasoningProviderFields(cap, "off")).toEqual({});
  });
});
