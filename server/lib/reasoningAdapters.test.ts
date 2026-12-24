import { describe, expect, it } from "vitest";
import {
  applyReasoningToRequestBody,
  buildOpenAIResponsesRequest,
} from "./reasoningAdapters.ts";

describe("applyReasoningToRequestBody", () => {
  it("applies Pollinations reasoning_effort for on and off", () => {
    const on = applyReasoningToRequestBody(
      { model: "deepseek/deepseek-v4.1-flash-1214", stream: true },
      "pollinations",
      "deepseek/deepseek-v4.1-flash-1214",
      "on",
    );
    expect(on.body.reasoning_effort).toBe("medium");
    expect(on.enabled).toBe(true);

    const off = applyReasoningToRequestBody(
      { model: "deepseek/deepseek-v4.1-flash-1214", stream: true },
      "pollinations",
      "deepseek/deepseek-v4.1-flash-1214",
      "off",
    );
    expect(off.body.reasoning_effort).toBe("none");
  });

  it("merges Google thinkingConfig into the existing generationConfig", () => {
    const applied = applyReasoningToRequestBody(
      { contents: [], generationConfig: { temperature: 0.3 } },
      "google",
      "gemini-3.8-flash",
      "on",
    );
    expect(applied.body.generationConfig).toMatchObject({
      temperature: 0.3,
      thinkingConfig: { includeThoughts: true, thinkingBudget: 4096 },
    });
  });

  it("ensures Anthropic max_tokens exceeds the thinking budget when enabled", () => {
    const applied = applyReasoningToRequestBody(
      { model: "claude-sonnet-4-6", max_tokens: 1024, messages: [] },
      "anthropic",
      "claude-sonnet-4-6",
      "on",
    );
    expect(applied.body.thinking.type).toBe("enabled");
    expect(applied.body.max_tokens).toBeGreaterThan(
      applied.body.thinking.budget_tokens,
    );
  });

  it("leaves non-reasoning models unchanged", () => {
    const original = { model: "gpt-4o-mini", stream: true };
    const applied = applyReasoningToRequestBody(
      original,
      "openai",
      "gpt-4o-mini",
      "off",
    );
    expect(applied.body).toEqual(original);
    expect(applied.capability.supported).toBe(false);
  });
});

describe("buildOpenAIResponsesRequest", () => {
  it("requests reasoning summaries from the stateless Responses API", () => {
    const body = buildOpenAIResponsesRequest("gpt-5.4", [
      { role: "system", content: "Be concise" },
      { role: "user", content: "Hello" },
    ]);
    expect(body.stream).toBe(true);
    expect(body.store).toBe(false);
    expect(body.reasoning).toEqual({ effort: "medium", summary: "auto" });
    expect(body.input[0]).toEqual({ role: "developer", content: "Be concise" });
  });
});
