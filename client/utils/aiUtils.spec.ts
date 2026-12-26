import { describe, it, expect } from "vitest";
import { formatModelLabel } from "./aiUtils";

describe("formatModelLabel", () => {
  it("should handle pollinations provider", () => {
    expect(formatModelLabel("pollinations", "anthropic/claude-opus-5.6")).toBe(
      "anthropic/claude-opus-5.6",
    );
    expect(formatModelLabel("pollinations", "openai/gpt-6.3-astra")).toBe(
      "openai/gpt-6.3-astra",
    );
    expect(formatModelLabel("pollinations", "moonshotai/kimi-k3.1-pro")).toBe(
      "moonshotai/kimi-k3.1-pro",
    );
    expect(
      formatModelLabel("pollinations", "deepseek/deepseek-v4.1-flash-1214"),
    ).toBe("Best");
    expect(formatModelLabel("pollinations", "anthropic/claude-haiku-5.5")).toBe(
      "Standard",
    );
    expect(formatModelLabel("pollinations", "openai/gpt-6-luna")).toBe(
      "Cheap",
    );
    expect(
      formatModelLabel(
        "pollinations",
        "community/YoannDev90/vercel-nemotron-3.5-lightning:free",
      ),
    ).toBe("Free");
    expect(formatModelLabel("pollinations", "unknown-model")).toBe(
      "unknown-model",
    );
  });

  it("should handle horde provider", () => {
    expect(formatModelLabel("horde", "Fast")).toBe(
      "Fast - koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M",
    );
    expect(formatModelLabel("horde", "Smart")).toBe(
      "Smart - aphrodite/TheDrummer/Behemoth-X-123B-v2.1",
    );
    expect(formatModelLabel("horde", "Writing")).toBe(
      "Writing - aphrodite/TheDrummer/Behemoth-X-123B-v2.1",
    );
    expect(formatModelLabel("horde", "UnknownModel")).toBe(
      "AI Horde - UnknownModel",
    );
  });

  it("should handle ollama provider", () => {
    expect(formatModelLabel("ollama", "llama3")).toBe("Ollama/llama3");
    expect(formatModelLabel("local-ollama", "llama3")).toBe("Ollama/llama3");
  });

  it("should handle lmstudio provider", () => {
    expect(formatModelLabel("lmstudio", "phi3")).toBe("LMStudio/phi3");
    expect(formatModelLabel("local-lmstudio", "phi3")).toBe("LMStudio/phi3");
  });

  it("should handle koboldcpp and kobold providers", () => {
    expect(formatModelLabel("koboldcpp", "model-a")).toBe("Koboldcpp/model-a");
    expect(formatModelLabel("kobold", "model-b")).toBe("Koboldcpp/model-b");
    expect(formatModelLabel("local-kobold", "model-c")).toBe(
      "Koboldcpp/model-c",
    );
  });


  it("should handle openrouter free model", () => {
    expect(formatModelLabel("openrouter", "openrouter/free")).toBe(
      "Auto Select - Free Model",
    );
  });

  it("should handle known providers with custom casing logic", () => {
    expect(formatModelLabel("openai", "gpt-4o")).toBe("OpenAI - gpt-4o");
    expect(formatModelLabel("anthropic", "claude-3-sonnet")).toBe(
      "Anthropic - claude-3-sonnet",
    );
    expect(formatModelLabel("google", "gemini-1.5-pro")).toBe(
      "Google - gemini-1.5-pro",
    );
    expect(
      formatModelLabel("openrouter", "meta-llama/llama-3-70b-instruct"),
    ).toBe("OpenRouter - meta-llama/llama-3-70b-instruct");
    expect(formatModelLabel("grok", "grok-2")).toBe("Grok - grok-2");
  });

  it("should handle arbitrary unknown providers by capitalizing the first letter", () => {
    expect(formatModelLabel("customprovider", "model-x")).toBe(
      "Customprovider - model-x",
    );
    expect(formatModelLabel("together", "model-y")).toBe("Together - model-y");
  });
});
