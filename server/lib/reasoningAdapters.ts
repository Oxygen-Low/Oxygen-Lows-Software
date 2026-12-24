import {
  getAnthropicThinkingBudget,
  getReasoningProviderFields,
  resolveReasoningCapability,
  type ReasoningCapability,
  type ReasoningIntent,
} from "../../shared/reasoning.ts";

export interface AppliedReasoningRequest {
  body: any;
  capability: ReasoningCapability;
  enabled: boolean;
}

/**
 * Applies the canonical reasoning intent to a provider request body.
 * `provider`/`model` are used to resolve capabilities so callers never pass
 * provider-specific reasoning switches from the client.
 */
export function applyReasoningToRequestBody(
  requestBody: any,
  provider: string,
  model: string,
  intent: ReasoningIntent,
): AppliedReasoningRequest {
  const capability = resolveReasoningCapability(provider, model);
  if (!capability.supported) {
    return { body: requestBody, capability, enabled: false };
  }

  // An always-on model cannot be disabled. Internal calls omit the field;
  // the proxy rejects an explicit off request before reaching this helper.
  if (intent === "off" && !capability.canDisable) {
    return { body: requestBody, capability, enabled: false };
  }

  const enabled = intent === "on";
  const fields = getReasoningProviderFields(capability, intent, {
    thinkingBudgetTokens: getAnthropicThinkingBudget(capability),
  });

  if (capability.protocol === "google") {
    const extra = fields.generationConfig || {};
    return {
      body: {
        ...requestBody,
        generationConfig: {
          ...(requestBody?.generationConfig || {}),
          ...extra,
        },
      },
      capability,
      enabled,
    };
  }

  if (capability.protocol === "anthropic") {
    const next = { ...requestBody, ...fields };
    if (enabled) {
      const budget = getAnthropicThinkingBudget(capability);
      // Anthropic requires max_tokens to be greater than the thinking budget.
      next.max_tokens = Math.max(
        Number(next.max_tokens) || 4096,
        budget + 1024,
      );
    }
    return { body: next, capability, enabled };
  }

  return {
    body: { ...requestBody, ...fields },
    capability,
    enabled,
  };
}

/**
 * Stateless OpenAI Responses API request used when reasoning is requested on
 * streamed official-OpenAI calls. Chat Completions exposes reasoning effort but
 * does not return reasoning summaries, so the Responses endpoint is required.
 */
export function buildOpenAIResponsesRequest(
  model: string,
  messages: any[],
  options: { effort?: string } = {},
): any {
  const input = messages.map((message: any) => ({
    role: message.role === "system" ? "developer" : message.role,
    content:
      typeof message.content === "string"
        ? message.content
        : JSON.stringify(message.content ?? ""),
  }));

  return {
    model,
    input,
    stream: true,
    store: false,
    reasoning: {
      effort: options.effort || "medium",
      summary: "auto",
    },
  };
}
