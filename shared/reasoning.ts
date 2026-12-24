/**
 * Native reasoning capability and request-field mapping shared by the server
 * proxy and the browser client. Capabilities are deliberately explicit: an
 * unknown model is treated as not supporting native reasoning rather than
 * guessed from its name.
 */

export type ReasoningIntent = "on" | "off";

export type ReasoningProtocol =
  | "openai"
  | "openrouter"
  | "anthropic"
  | "google"
  | "xai"
  | "pollinations"
  | "ollama"
  | "llamacpp";

export type ReasoningReturns = "full" | "summary";

export interface ReasoningCapability {
  supported: boolean;
  canDisable: boolean;
  protocol: ReasoningProtocol;
  returns: ReasoningReturns;
  /** Optional provider-specific request variant (e.g. adaptive Anthropic thinking). */
  variant?: string;
}

export const NO_REASONING_CAPABILITY: ReasoningCapability = {
  supported: false,
  canDisable: true,
  protocol: "pollinations",
  returns: "summary",
};

const POLLINATIONS_REASONING_MODELS = new Set([
  "anthropic/claude-opus-5.6",
  "openai/gpt-6.3-astra",
  "moonshotai/kimi-k3.1-pro",
  "deepseek/deepseek-v4.1-flash-1214",
  "anthropic/claude-haiku-5.5",
  "openai/gpt-6-luna",
  "community/YoannDev90/vercel-nemotron-3.5-lightning:free",
]);

const REASONING_FAMILY_PATTERNS: RegExp[] = [
  /^openai\/(?:gpt-5|gpt-6|o[134])/i,
  /^anthropic\/claude-/i,
  /^google\/gemini-/i,
  /^deepseek\/deepseek-/i,
  /^x-ai\/grok-/i,
  /^moonshotai\/kimi-k/i,
  /^qwen\/qwen3/i,
  /^z-ai\/glm-5/i,
  /^nvidia\/nemotron-3/i,
];

const LOCAL_REASONING_PATTERNS: RegExp[] = [
  /(?:^|\/)(?:gpt-5|gpt-6|o[134]|claude-|gemini-|deepseek-|grok-|kimi-k|qwen3|glm-5|nemotron-3)/i,
];

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(value));
}

function stripLocalPrefix(model: string): string {
  const llama = /^llamacpp:\d+:/i.exec(model);
  if (llama) return model.slice(llama[0].length);
  const idx = model.indexOf(":");
  return idx >= 0 ? model.slice(idx + 1) : model;
}

function isPollinationsReasoningModel(model: string): boolean {
  return (
    POLLINATIONS_REASONING_MODELS.has(model) ||
    matchesAny(model, REASONING_FAMILY_PATTERNS)
  );
}

function isOpenAIReasoningModel(model: string): boolean {
  return /^(gpt-5|gpt-6|o[134])/i.test(model);
}

function canDisableOpenAIReasoning(model: string): boolean {
  // GPT-5.1+ and GPT-6 accept reasoning_effort "none". o-series and the
  // original GPT-5 generation are effectively always reasoning.
  return /^(?:gpt-5\.[1-9]|gpt-[6-9])/i.test(model);
}

export function resolveReasoningCapability(
  provider: string | undefined,
  model: string | undefined,
): ReasoningCapability {
  const p = String(provider || "").trim().toLowerCase();
  const m = String(model || "").trim();
  if (!m) return { ...NO_REASONING_CAPABILITY };

  if (p === "pollinations" || p === "") {
    if (!isPollinationsReasoningModel(m)) {
      return { ...NO_REASONING_CAPABILITY };
    }
    return {
      supported: true,
      canDisable: true,
      protocol: "pollinations",
      returns: /^openai\//i.test(m) ? "summary" : "full",
    };
  }

  if (p === "openai") {
    if (!isOpenAIReasoningModel(m)) {
      return { ...NO_REASONING_CAPABILITY };
    }
    return {
      supported: true,
      canDisable: canDisableOpenAIReasoning(m),
      protocol: "openai",
      returns: "summary",
    };
  }

  if (p === "anthropic") {
    if (!/^claude-/i.test(m)) return { ...NO_REASONING_CAPABILITY };
    const lower = m.toLowerCase();
    // Claude 5.x uses adaptive thinking. Several models reject enabled/disabled
    // entirely; others accept disabled only alongside high effort.
    if (
      /^claude-(?:opus-5\.[56]|sonnet-5\.[56]|fable-5|mythos-5)/.test(lower)
    ) {
      return {
        supported: true,
        canDisable: false,
        protocol: "anthropic",
        returns: "full",
        variant: "anthropic-adaptive-no-off",
      };
    }
    if (/^claude-(?:haiku-5\.5|opus-5(?:$|[:@-]))/.test(lower)) {
      return {
        supported: true,
        canDisable: true,
        protocol: "anthropic",
        returns: "full",
        variant: "anthropic-adaptive-off-high",
      };
    }
    if (/^claude-sonnet-5(?:$|[:@-])/.test(lower)) {
      return {
        supported: true,
        canDisable: true,
        protocol: "anthropic",
        returns: "full",
        variant: "anthropic-adaptive-off",
      };
    }
    return {
      supported: true,
      canDisable: true,
      protocol: "anthropic",
      returns: "full",
      variant: "anthropic-budget",
    };
  }

  if (p === "google" || p === "gemini") {
    if (!/^gemini-/i.test(m)) return { ...NO_REASONING_CAPABILITY };
    return {
      supported: true,
      canDisable: true,
      protocol: "google",
      returns: "full",
    };
  }

  if (p === "openrouter") {
    if (!matchesAny(m, REASONING_FAMILY_PATTERNS)) {
      return { ...NO_REASONING_CAPABILITY };
    }
    return {
      supported: true,
      canDisable: true,
      protocol: "openrouter",
      returns: /^openai\//i.test(m) ? "summary" : "full",
    };
  }

  if (p === "grok" || p === "xai") {
    if (!/^grok-/i.test(m)) return { ...NO_REASONING_CAPABILITY };
    return {
      supported: true,
      canDisable: true,
      protocol: "xai",
      returns: "full",
    };
  }

  if (p === "local-ollama") {
    const bare = stripLocalPrefix(m);
    if (!matchesAny(bare, LOCAL_REASONING_PATTERNS)) {
      return { ...NO_REASONING_CAPABILITY };
    }
    return {
      supported: true,
      canDisable: true,
      protocol: "ollama",
      returns: "full",
    };
  }

  if (p === "local-llamacpp") {
    const bare = stripLocalPrefix(m);
    if (!matchesAny(bare, LOCAL_REASONING_PATTERNS)) {
      return { ...NO_REASONING_CAPABILITY };
    }
    return {
      supported: true,
      canDisable: true,
      protocol: "llamacpp",
      returns: "full",
    };
  }

  return { ...NO_REASONING_CAPABILITY };
}

export function parseReasoningIntent(value: unknown): ReasoningIntent {
  return value === "on" ? "on" : "off";
}

export interface ReasoningFieldOptions {
  thinkingBudgetTokens?: number;
}

/**
 * Maps the canonical reasoning intent to provider request fields.
 * For Google the returned `generationConfig` must be merged into the body.
 */
export function getReasoningProviderFields(
  capability: ReasoningCapability,
  intent: ReasoningIntent,
  options: ReasoningFieldOptions = {},
): Record<string, any> {
  if (!capability.supported) return {};

  const enabled = intent === "on";
  // A caller cannot disable an always-reasoning model. The proxy rejects an
  // explicit off request; internal callers simply omit the unsupported field.
  if (!enabled && !capability.canDisable) return {};

  switch (capability.protocol) {
    case "pollinations":
    case "openai":
      return { reasoning_effort: enabled ? "medium" : "none" };
    case "openrouter":
      return enabled
        ? { reasoning: { enabled: true }, include_reasoning: true }
        : { reasoning: { enabled: false }, include_reasoning: false };
    case "anthropic": {
      const variant = capability.variant || "anthropic-budget";
      if (variant === "anthropic-adaptive-no-off") {
        return {
          thinking: { type: "adaptive" },
          output_config: { effort: "high" },
        };
      }
      if (variant === "anthropic-adaptive-off-high") {
        return enabled
          ? {
              thinking: { type: "adaptive" },
              output_config: { effort: "high" },
            }
          : {
              thinking: { type: "disabled" },
              output_config: { effort: "high" },
            };
      }
      if (variant === "anthropic-adaptive-off") {
        return enabled
          ? {
              thinking: { type: "adaptive" },
              output_config: { effort: "high" },
            }
          : { thinking: { type: "disabled" } };
      }
      if (!enabled) return { thinking: { type: "disabled" } };
      const budget = Math.max(
        1024,
        Math.floor(options.thinkingBudgetTokens || 4096),
      );
      return { thinking: { type: "enabled", budget_tokens: budget } };
    }
    case "google":
      return {
        generationConfig: {
          thinkingConfig: enabled
            ? { includeThoughts: true, thinkingBudget: 4096 }
            : { includeThoughts: false, thinkingBudget: 0 },
        },
      };
    case "xai":
      return { reasoning_effort: enabled ? "high" : "none" };
    case "ollama":
      return { think: enabled };
    case "llamacpp":
      return { chat_template_kwargs: { enable_thinking: enabled } };
    default:
      return {};
  }
}

export function getAnthropicThinkingBudget(
  capability: ReasoningCapability,
  options: ReasoningFieldOptions = {},
): number {
  return Math.max(1024, Math.floor(options.thinkingBudgetTokens || 4096));
}
