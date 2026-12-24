/**
 * Provider-aware SSE delta translation. Reasoning is emitted on a separate
 * channel and is never mixed into answer content.
 */

export interface StreamDelta {
  content: string;
  reasoning: string;
}

export interface ProviderStreamTranslator {
  translate: (parsed: any) => StreamDelta;
  flush: () => StreamDelta;
}

const EMPTY_DELTA: StreamDelta = { content: "", reasoning: "" };

function textFromReasoningValue(value: any): string {
  if (!value) return "";
  if (typeof value === "string") return value;

  if (Array.isArray(value)) {
    let out = "";
    for (const entry of value) out += textFromReasoningValue(entry);
    return out;
  }

  if (typeof value === "object") {
    const type = typeof value.type === "string" ? value.type.toLowerCase() : "";
    // Encrypted/redacted reasoning is opaque and must never be displayed.
    if (
      type.includes("encrypted") ||
      type.includes("redacted") ||
      type.includes("signature")
    ) {
      return "";
    }
    // OpenRouter reasoning_details commonly carry text in summary/text; some
    // providers use content. Avoid reading arbitrary nested fields.
    for (const key of ["text", "summary", "content", "reasoning_text"]) {
      const part = value[key];
      if (typeof part === "string" && part) return part;
    }
  }

  return "";
}

export function extractReasoningText(container: any): string {
  if (!container || typeof container !== "object") return "";
  for (const key of [
    "reasoning_content",
    "reasoning_text",
    "reasoning",
    "reasoning_details",
    "thinking",
  ]) {
    const text = textFromReasoningValue(container[key]);
    if (text) return text;
  }
  return "";
}

export function extractContentFromCompletion(data: any): string {
  if (typeof data === "string") return data;
  const message = data?.choices?.[0]?.message || data?.choices?.[0]?.delta;
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  if (typeof data?.output_text === "string") return data.output_text;
  if (typeof data?.choices?.[0]?.text === "string") return data.choices[0].text;
  if (typeof data?.content?.[0]?.text === "string") return data.content[0].text;
  if (typeof data?.response === "string") return data.response;

  // Google/Gemini non-streaming response.
  const parts = data?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    return parts
      .filter((part: any) => part && part.thought !== true)
      .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

export function extractReasoningFromCompletion(data: any): string {
  const message = data?.choices?.[0]?.message || data?.choices?.[0]?.delta;
  const direct = extractReasoningText(message) || extractReasoningText(data);
  if (direct) return direct;

  const parts = data?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    return parts
      .filter((part: any) => part && part.thought === true)
      .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }

  if (Array.isArray(data?.output)) {
    let out = "";
    for (const item of data.output) {
      if (item?.type === "reasoning") {
        for (const part of item.summary || item.content || []) {
          if (typeof part?.text === "string") out += part.text;
        }
      }
    }
    return out;
  }
  return "";
}

function applyCommonMessageDelta(
  parsed: any,
  addContent: (text: string) => void,
  addReasoning: (text: string) => void,
): boolean {
  const choice = parsed?.choices?.[0];
  const delta = choice?.delta || choice?.message;
  if (delta) {
    const content = delta.content;
    if (typeof content === "string") addContent(content);
    const reasoning = extractReasoningText(delta);
    if (reasoning) addReasoning(reasoning);
  }
  if (typeof parsed?.response === "string") addContent(parsed.response);
  if (typeof parsed?.output_text === "string") addContent(parsed.output_text);
  return Boolean(delta || parsed?.response || parsed?.output_text);
}

export function createProviderStreamTranslator(
  _provider?: string,
): ProviderStreamTranslator {
  const openAnthropicToolBlocks = new Map<number, { hasArgs: boolean }>();

  const closeOpenToolBlocks = (): string => {
    let out = "";
    if (openAnthropicToolBlocks.size > 0) {
      for (const [, block] of openAnthropicToolBlocks.entries()) {
        if (!block.hasArgs) out += "{}";
        out += "\n}</tool_call>";
      }
      openAnthropicToolBlocks.clear();
    }
    return out;
  };

  return {
    translate(parsed: any): StreamDelta {
      let content = "";
      let reasoning = "";

      const addContent = (text: string) => {
        if (text) content += text;
      };
      const addReasoning = (text: string) => {
        if (text) reasoning += text;
      };

      if (!parsed || typeof parsed !== "object") {
        return { content, reasoning };
      }

      // Anthropic Messages streaming events.
      if (
        parsed.type === "content_block_start" &&
        parsed.content_block?.type === "tool_use"
      ) {
        const idx = parsed.index ?? openAnthropicToolBlocks.size;
        openAnthropicToolBlocks.set(idx, { hasArgs: false });
        const nameStr = JSON.stringify(parsed.content_block.name || "");
        addContent(`<tool_call>\n{"name": ${nameStr}, "args": `);
      } else if (
        parsed.type === "content_block_start" &&
        parsed.content_block?.type === "thinking" &&
        typeof parsed.content_block.thinking === "string"
      ) {
        addReasoning(parsed.content_block.thinking);
      } else if (
        parsed.type === "content_block_start" &&
        parsed.content_block?.type === "text"
      ) {
        addContent(parsed.content_block.text || "");
      } else if (
        parsed.type === "content_block_delta" &&
        parsed.delta?.type === "input_json_delta"
      ) {
        const idx = parsed.index ?? openAnthropicToolBlocks.size - 1;
        if (openAnthropicToolBlocks.has(idx)) {
          openAnthropicToolBlocks.get(idx)!.hasArgs = true;
        }
        addContent(parsed.delta.partial_json || "");
      } else if (
        parsed.type === "content_block_delta" &&
        parsed.delta?.type === "text_delta"
      ) {
        addContent(parsed.delta.text || "");
      } else if (
        parsed.type === "content_block_delta" &&
        parsed.delta?.type === "thinking_delta"
      ) {
        addReasoning(parsed.delta.thinking || "");
      } else if (
        parsed.type === "content_block_delta" &&
        parsed.delta?.type === "signature_delta"
      ) {
        // Signatures are opaque transport data, never displayable reasoning.
      } else if (parsed.type === "content_block_stop") {
        const idx = parsed.index ?? openAnthropicToolBlocks.size - 1;
        if (openAnthropicToolBlocks.has(idx)) {
          const block = openAnthropicToolBlocks.get(idx)!;
          if (!block.hasArgs) addContent("{}");
          addContent("\n}</tool_call>");
          openAnthropicToolBlocks.delete(idx);
        }
      } else if (
        parsed.type === "message_stop" ||
        parsed.type === "message_delta"
      ) {
        addContent(closeOpenToolBlocks());
      } else if (parsed.type === "response.output_text.delta") {
        addContent(typeof parsed.delta === "string" ? parsed.delta : "");
      } else if (
        parsed.type === "response.reasoning_summary_text.delta" ||
        parsed.type === "response.reasoning_text.delta"
      ) {
        addReasoning(typeof parsed.delta === "string" ? parsed.delta : "");
      } else if (parsed.type === "response.output_item.done") {
        const item = parsed.item;
        if (item?.type === "message" && Array.isArray(item.content)) {
          let text = "";
          for (const part of item.content) {
            if (part?.type === "output_text" && typeof part.text === "string") {
              text += part.text;
            }
          }
          // Streaming deltas normally already delivered this text. Only use
          // the completed item as a fallback for providers that omit deltas.
          if (text && !parsed.delta) {
            // Do not add here: completed items would duplicate streamed text.
          }
        }
      } else if (Array.isArray(parsed?.candidates?.[0]?.content?.parts)) {
        // Google Gemini streaming response.
        for (const part of parsed.candidates[0].content.parts) {
          if (!part) continue;
          if (part.thought === true && typeof part.text === "string") {
            addReasoning(part.text);
          } else if (typeof part.text === "string") {
            addContent(part.text);
          }
          if (part.functionCall) {
            addContent(
              `<tool_call>\n{"name": ${JSON.stringify(part.functionCall.name || "")}, "args": ${JSON.stringify(part.functionCall.args || {})}}\n</tool_call>`,
            );
          }
        }
      } else if (parsed.type === "content_block_delta" && parsed.delta?.thinking) {
        addReasoning(parsed.delta.thinking);
      } else {
        // OpenAI-compatible chat completions and Ollama messages.
        const handled = applyCommonMessageDelta(
          parsed,
          addContent,
          addReasoning,
        );
        if (!handled && Array.isArray(parsed.candidates)) {
          for (const candidate of parsed.candidates) {
            const parts = candidate?.content?.parts;
            if (!Array.isArray(parts)) continue;
            for (const part of parts) {
              if (!part) continue;
              if (part.thought === true && typeof part.text === "string") {
                addReasoning(part.text);
              } else if (typeof part.text === "string") {
                addContent(part.text);
              }
            }
          }
        }

        const toolCall = parsed?.choices?.[0]?.delta?.tool_calls?.[0];
        if (toolCall) {
          if (toolCall.function?.name) {
            addContent(
              `<tool_call>\n{"name": ${JSON.stringify(toolCall.function.name)}, "args": `,
            );
          }
          if (toolCall.function?.arguments) {
            addContent(toolCall.function.arguments);
          }
        }
        if (parsed?.choices?.[0]?.finish_reason === "tool_calls") {
          addContent("\n}</tool_call>");
        }

        // Ollama native streaming shape.
        if (typeof parsed?.message?.thinking === "string") {
          addReasoning(parsed.message.thinking);
        }
      }

      return { content, reasoning };
    },

    flush(): StreamDelta {
      return { content: closeOpenToolBlocks(), reasoning: "" };
    },
  };
}

// Kept for callers that only need the text/tool-call channel.
export function createSseDeltaTranslator(): {
  translate: (parsed: any) => string;
  flush: () => string;
} {
  const translator = createProviderStreamTranslator();
  return {
    translate(parsed: any): string {
      return translator.translate(parsed).content;
    },
    flush(): string {
      return translator.flush().content;
    },
  };
}
