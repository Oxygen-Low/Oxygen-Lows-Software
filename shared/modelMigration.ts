/**
 * Shared helpers for migrating saved model preferences when the roster changes.
 */

export const FREE_FALLBACK_MODEL =
  "community/YoannDev90/vercel-nemotron-3.5-lightning:free";
export const FREE_FALLBACK_PROVIDER = "pollinations";

export const LEGACY_MODEL_MIGRATIONS: Record<string, string> = {
  "deepseek/deepseek-v4.1-flash": "deepseek/deepseek-v4.1-flash-1214",
  "openai/gpt-oss-20b": "openai/gpt-6-luna",
  "community/Saauf/mistral-large-4": FREE_FALLBACK_MODEL,
  "Qwen/Qwen3.6-35B-A3B": FREE_FALLBACK_MODEL,
  "Horde Model": FREE_FALLBACK_MODEL,
  "koboldcpp/qwen3-coder-next": FREE_FALLBACK_MODEL,
  Fast: FREE_FALLBACK_MODEL,
  Smart: FREE_FALLBACK_MODEL,
  Writing: FREE_FALLBACK_MODEL,
  "amazon/nova-micro-v1": FREE_FALLBACK_MODEL,
  "openai/gpt-5.6-terra": FREE_FALLBACK_MODEL,
  "openai/gpt-6.1-sol": FREE_FALLBACK_MODEL,
  "openai/gpt-6-astra": FREE_FALLBACK_MODEL,
  "xiaomi/mimo-v2.5": FREE_FALLBACK_MODEL,
  "google/gemini-3.8-flash": FREE_FALLBACK_MODEL,
  "google/gemini-4-argon": FREE_FALLBACK_MODEL,
  "anthropic/claude-fable-5.1": FREE_FALLBACK_MODEL,
  "aphrodite/TheDrummer/Behemoth-X-123B-v2.1": FREE_FALLBACK_MODEL,
  "koboldcpp/NVIDIA-Nemotron-3-Nano-4B-Q4_K_M": FREE_FALLBACK_MODEL,
};

export function migrateModelId(modelId: any): any {
  if (typeof modelId !== "string") return modelId;
  const trimmed = modelId.trim();
  if (!trimmed) return modelId;
  if (trimmed.startsWith("@cf/")) return FREE_FALLBACK_MODEL;
  return LEGACY_MODEL_MIGRATIONS[trimmed] ?? modelId;
}

export function migrateProvider(provider: any): any {
  if (typeof provider !== "string") return provider;
  const normalized = provider.trim().toLowerCase();
  if (
    normalized === "horde" ||
    normalized === "cloudflare" ||
    normalized === "ai horde" ||
    normalized === "ai-horde"
  ) {
    return FREE_FALLBACK_PROVIDER;
  }
  return provider;
}

export interface ModelPreferenceFields {
  last_model_id?: unknown;
  last_provider?: unknown;
  chatbot_default_model?: unknown;
  chatbot_default_provider?: unknown;
  research_agent_default_model?: unknown;
  research_agent_default_provider?: unknown;
  research_summarizer_default_model?: unknown;
  research_summarizer_default_provider?: unknown;
}

const MODEL_FIELDS: Array<keyof ModelPreferenceFields> = [
  "last_model_id",
  "chatbot_default_model",
  "research_agent_default_model",
  "research_summarizer_default_model",
];

const PROVIDER_FIELDS: Array<keyof ModelPreferenceFields> = [
  "last_provider",
  "chatbot_default_provider",
  "research_agent_default_provider",
  "research_summarizer_default_provider",
];

/**
 * Migrates saved model IDs and providers in a preferences-like object.
 * Returns a new object; the input is not mutated.
 */
export function migrateModelPreferences<T extends ModelPreferenceFields>(
  prefs: T,
): T {
  if (!prefs || typeof prefs !== "object") return prefs;
  const updated: any = { ...prefs };
  for (const field of MODEL_FIELDS) {
    if (field in updated) {
      updated[field] = migrateModelId(updated[field]);
    }
  }
  for (const field of PROVIDER_FIELDS) {
    if (field in updated) {
      updated[field] = migrateProvider(updated[field]);
    }
  }
  return updated;
}
