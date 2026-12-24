import {
  getReasoningProviderFields,
  resolveReasoningCapability,
  type ReasoningIntent,
} from "@shared/reasoning";
import {
  createProviderStreamTranslator,
  extractContentFromCompletion,
  extractReasoningFromCompletion,
} from "@shared/reasoningStream";

export { createSseDeltaTranslator } from "@shared/reasoningStream";

export class PollinationsRateLimitError extends Error {
  statusCode: number;
  constructor(message = "Pollinations AI rate limit exceeded (HTTP 429)") {
    super(message);
    this.name = "PollinationsRateLimitError";
    this.statusCode = 429;
  }
}

export class PollinationsNotFoundError extends Error {
  statusCode: number;
  constructor(message = "Pollinations AI endpoint or model not found (HTTP 404)") {
    super(message);
    this.name = "PollinationsNotFoundError";
    this.statusCode = 404;
  }
}

export class PollinationsAuthError extends Error {
  statusCode: number;
  constructor(message = "Pollinations AI authentication required (HTTP 401)") {
    super(message);
    this.name = "PollinationsAuthError";
    this.statusCode = 401;
  }
}

export interface PollinationsMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface PollinationsStreamOptions {
  model: string;
  messages: PollinationsMessage[];
  signal?: AbortSignal;
  apiKey?: string | null;
  reasoning?: ReasoningIntent;
  onChunk: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  onQueueInfo?: (info: any) => void;
}

export const POLLINATIONS_TEXT_API_URL = "https://gen.pollinations.ai/v1/chat/completions";

/**
 * Sends a streaming chat completion request directly to Pollinations AI from the browser client.
 * Throws PollinationsRateLimitError if the server returns HTTP 429.
 * Throws PollinationsNotFoundError if the server returns HTTP 404.
 * Throws PollinationsAuthError if the server returns HTTP 401 or 403.
 */
export async function streamPollinationsClient({
  model,
  messages,
  signal,
  apiKey,
  reasoning = "off",
  onChunk,
  onReasoning,
  onQueueInfo,
}: PollinationsStreamOptions): Promise<string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (apiKey && apiKey.trim()) {
    headers["Authorization"] = `Bearer ${apiKey.trim()}`;
  }

  const capability = resolveReasoningCapability("pollinations", model);
  const reasoningFields = getReasoningProviderFields(capability, reasoning);
  const exposeReasoning = reasoning === "on" && capability.supported;
  const requestMessages = messages;
  const fetchStream = (fields: Record<string, any>) =>
    fetch(POLLINATIONS_TEXT_API_URL, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({
        model,
        messages: requestMessages,
        stream: true,
        ...fields,
      }),
    });

  let response = await fetchStream(reasoningFields);
  if (
    (response.status === 400 || response.status === 422) &&
    reasoning === "on" &&
    capability.supported
  ) {
    // Capability drift: retry the same model with reasoning disabled.
    response = await fetchStream(
      getReasoningProviderFields(capability, "off"),
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new PollinationsAuthError();
  }

  if (response.status === 429) {
    throw new PollinationsRateLimitError();
  }

  if (response.status === 404) {
    throw new PollinationsNotFoundError();
  }

  if (!response.ok) {
    let errorText = `Pollinations error: ${response.status} ${response.statusText}`;
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) {
        errorText = errJson.error.message;
      } else if (errJson?.error) {
        errorText = typeof errJson.error === "string" ? errJson.error : JSON.stringify(errJson.error);
      }
    } catch {
      // fallback to status text
    }
    const err = new Error(errorText) as any;
    err.statusCode = response.status;
    throw err;
  }

  const reader = response.body?.getReader();
  if (!reader) {
    if (typeof (response as any).json === "function") {
      const data = await response.json();
      const text = extractContentFromCompletion(data);
      if (exposeReasoning) {
        const reasoningText = extractReasoningFromCompletion(data);
        if (reasoningText) onReasoning?.(reasoningText);
      }
      if (text) {
        onChunk(text);
        return text;
      }
    }
    throw new Error("Unable to read response stream from Pollinations.");
  }

  const decoder = new TextDecoder();
  let fullContent = "";
  let fullReasoning = "";
  let streamBuffer = "";
  let rawStreamText = "";
  const translator = createProviderStreamTranslator("pollinations");

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("data:")) return;
    const dataStr = trimmed.slice(5).trim();
    if (dataStr === "[DONE]") return;

    try {
      const parsed = JSON.parse(dataStr);
      if (parsed.queue_info) onQueueInfo?.(parsed.queue_info);
      const delta = translator.translate(parsed);

      if (delta.reasoning && exposeReasoning) {
        fullReasoning += delta.reasoning;
        onReasoning?.(delta.reasoning);
      }
      if (delta.content) {
        fullContent += delta.content;
        onChunk(delta.content);
      }
    } catch {
      // ignore parse error on partial chunks
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunkText = decoder.decode(value, { stream: true });
    rawStreamText += chunkText;
    streamBuffer += chunkText;
    const lines = streamBuffer.split("\n");
    streamBuffer = lines.pop() || "";

    for (const line of lines) {
      processLine(line);
    }
  }

  if (streamBuffer.trim()) {
    processLine(streamBuffer);
  }

  const flushed = translator.flush();
  if (flushed.content) {
    fullContent += flushed.content;
    onChunk(flushed.content);
  }

  // Fallback for custom Pollinations models that return a non-SSE JSON completion object
  if (!fullContent && rawStreamText.trim().startsWith("{")) {
    try {
      const parsedJson = JSON.parse(rawStreamText.trim());
      const fallbackText = extractContentFromCompletion(parsedJson);
      if (exposeReasoning) {
        const fallbackReasoning = extractReasoningFromCompletion(parsedJson);
        if (fallbackReasoning && !fullReasoning) {
          fullReasoning += fallbackReasoning;
          onReasoning?.(fallbackReasoning);
        }
      }
      if (fallbackText) {
        fullContent += fallbackText;
        onChunk(fallbackText);
      }
    } catch {
      // not valid single JSON object
    }
  }

  return fullContent;
}

/**
 * Sends a non-streaming chat completion request directly to Pollinations AI from the browser client.
 * Throws PollinationsRateLimitError if the server returns HTTP 429.
 * Throws PollinationsNotFoundError if the server returns HTTP 404.
 */
export async function fetchPollinationsClient({
  model,
  messages,
  signal,
  apiKey,
  reasoning = "off",
}: {
  model: string;
  messages: PollinationsMessage[];
  signal?: AbortSignal;
  apiKey?: string | null;
  reasoning?: ReasoningIntent;
}): Promise<string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (apiKey && apiKey.trim()) {
    headers["Authorization"] = `Bearer ${apiKey.trim()}`;
  }

  const capability = resolveReasoningCapability("pollinations", model);
  const reasoningFields = getReasoningProviderFields(capability, reasoning);

  const response = await fetch(POLLINATIONS_TEXT_API_URL, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model,
      messages,
      stream: false,
      ...reasoningFields,
    }),
  });

  if (response.status === 401 || response.status === 403) {
    throw new PollinationsAuthError();
  }

  if (response.status === 429) {
    throw new PollinationsRateLimitError();
  }

  if (response.status === 404) {
    throw new PollinationsNotFoundError();
  }

  if (!response.ok) {
    let errorText = `Pollinations error: ${response.status} ${response.statusText}`;
    try {
      const errJson = await response.json();
      if (errJson?.error?.message) {
        errorText = errJson.error.message;
      } else if (errJson?.error) {
        errorText = typeof errJson.error === "string" ? errJson.error : JSON.stringify(errJson.error);
      }
    } catch {}
    const err = new Error(errorText) as any;
    err.statusCode = response.status;
    throw err;
  }

  const data = await response.json();
  return extractContentFromCompletion(data);
}

export interface PollinationsBalanceResult {
  pollen: number;
  raw?: any;
}

/**
 * Fetches the user's Pollen wallet balance from Pollinations AI.
 * If a direct key is provided, calls Pollinations directly.
 * Otherwise, queries the server balance endpoint using the authenticated session.
 */
export async function fetchPollinationsBalance(
  tokenOrKey?: string | null,
): Promise<number> {
  const trimmed = tokenOrKey ? tokenOrKey.trim() : "";

  // If a direct Pollinations key (pk_... / sk_...) is provided, fetch directly
  if (trimmed && (trimmed.startsWith("pk_") || trimmed.startsWith("sk_"))) {
    try {
      const response = await fetch(
        "https://gen.pollinations.ai/account/balance",
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${trimmed}`,
          },
        },
      );

      if (!response || !response.ok || typeof response.json !== "function") {
        return 0;
      }

      const data = await response.json();
      if (typeof data?.pollen === "number") {
        return data.pollen;
      }
      if (typeof data?.balance === "number") {
        return data.pollen || data.balance;
      }
      if (typeof data?.credits === "number") {
        return data.credits;
      }
      return 0;
    } catch (err) {
      console.warn("Failed to fetch Pollinations balance:", err);
      return 0;
    }
  }

  // Otherwise, query the server-side balance endpoint with the session token
  try {
    const headers: Record<string, string> = {};
    if (trimmed) {
      headers["Authorization"] = `Bearer ${trimmed}`;
    }
    const res = await fetch("/api/ai/pollinations/balance", { headers });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.pollen === "number") return data.pollen;
      if (typeof data?.balance === "number") return data.balance;
    }
  } catch (err) {
    console.warn("Failed to fetch Pollinations balance from server:", err);
  }

  return 0;
}

