import { describe, expect, it } from "vitest";
import {
  createProviderStreamTranslator,
  extractReasoningFromCompletion,
} from "./reasoningStream";

describe("native reasoning stream translation", () => {
  it("keeps OpenAI-compatible reasoning separate from content", () => {
    const t = createProviderStreamTranslator("pollinations");
    expect(
      t.translate({
        choices: [{ delta: { reasoning_content: "Step one. " } }],
      }),
    ).toEqual({ content: "", reasoning: "Step one. " });
    expect(
      t.translate({ choices: [{ delta: { content: "Answer" } }] }),
    ).toEqual({ content: "Answer", reasoning: "" });
  });

  it("reads OpenRouter reasoning_details but ignores encrypted entries", () => {
    expect(
      extractReasoningFromCompletion({
        choices: [
          {
            message: {
              reasoning_details: [
                { type: "reasoning.encrypted", data: "secret" },
                { type: "reasoning.text", text: "Visible reasoning" },
              ],
            },
          },
        ],
      }),
    ).toBe("Visible reasoning");
  });

  it("translates Anthropic thinking blocks and ignores signatures", () => {
    const t = createProviderStreamTranslator("anthropic");
    expect(
      t.translate({
        type: "content_block_delta",
        delta: { type: "thinking_delta", thinking: "Consider this." },
      }),
    ).toEqual({ content: "", reasoning: "Consider this." });
    expect(
      t.translate({
        type: "content_block_delta",
        delta: { type: "signature_delta", signature: "opaque" },
      }),
    ).toEqual({ content: "", reasoning: "" });
    expect(
      t.translate({
        type: "content_block_delta",
        delta: { type: "text_delta", text: "Answer." },
      }),
    ).toEqual({ content: "Answer.", reasoning: "" });
  });

  it("splits Gemini thought parts from answer parts", () => {
    const t = createProviderStreamTranslator("google");
    expect(
      t.translate({
        candidates: [
          {
            content: {
              parts: [
                { text: "Thinking...", thought: true },
                { text: "Answer." },
              ],
            },
          },
        ],
      }),
    ).toEqual({ content: "Answer.", reasoning: "Thinking..." });
  });

  it("translates OpenAI Responses reasoning summaries and output text", () => {
    const t = createProviderStreamTranslator("openai");
    expect(
      t.translate({ type: "response.reasoning_summary_text.delta", delta: "Summary" }),
    ).toEqual({ content: "", reasoning: "Summary" });
    expect(
      t.translate({ type: "response.output_text.delta", delta: "Final" }),
    ).toEqual({ content: "Final", reasoning: "" });
  });
});
