import { DEFAULT_GEMINI_MODEL, normalizeModelId } from "../models";

type Provider = "GEMINI" | "OPENAI" | "CLAUDE";

interface ResolvedModel {
  provider: Provider;
  model: string;
}

interface ApiErrorPayload {
  error?: { message?: string; status?: string };
}

const CACHE_PREFIX = "ai_cache_result_";
const CACHE_EPOCH_KEY = "ai_cache_epoch";
const memoryCache = new Map<string, string>();
let memoryCacheEpoch = readCacheEpoch();

function storageGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function readCacheEpoch(): string {
  return storageGet(CACHE_EPOCH_KEY) ?? "0";
}

function synchronizeCacheEpoch(): void {
  const currentEpoch = readCacheEpoch();
  if (currentEpoch !== memoryCacheEpoch) {
    memoryCache.clear();
    memoryCacheEpoch = currentEpoch;
  }
}

function readAliases(): Record<string, string> {
  try {
    const raw = storageGet("ai_model_aliases");
    if (!raw) return {};
    const aliases: unknown = JSON.parse(raw);
    if (!Array.isArray(aliases)) return {};
    return aliases.reduce<Record<string, string>>((result, item) => {
      if (typeof item?.alias === "string" && typeof item?.model === "string") {
        result[item.alias.trim().toLowerCase()] = item.model.trim();
      }
      return result;
    }, {});
  } catch {
    return {};
  }
}

function resolveModel(modelArgument?: string): ResolvedModel {
  const explicitModel = typeof modelArgument === "string" && modelArgument.trim().length > 0;
  const storedProvider = storageGet("ai_provider");
  const activeProvider: Provider = storedProvider === "OPENAI" || storedProvider === "CLAUDE"
    ? storedProvider
    : "GEMINI";
  const configuredModel = explicitModel ? modelArgument!.trim() : storageGet("ai_default_model")?.trim();
  const requestedModel = configuredModel
    || (activeProvider === "OPENAI" ? "gpt-4o-mini" : activeProvider === "GEMINI" ? DEFAULT_GEMINI_MODEL : "");
  const model = normalizeModelId(readAliases()[requestedModel.toLowerCase()] ?? requestedModel);

  if (!explicitModel) return { provider: activeProvider, model };

  const normalizedModel = model.toLowerCase();
  if (normalizedModel.startsWith("claude-")) return { provider: "CLAUDE", model };
  if (/^(gpt-|ft:gpt-|chatgpt-|o1(?:$|-)|o3(?:$|-)|o4(?:$|-))/.test(normalizedModel)) {
    return { provider: "OPENAI", model };
  }
  if (normalizedModel.startsWith("gemini-")) return { provider: "GEMINI", model };
  return { provider: activeProvider, model };
}

function cellToText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function serializeRange(range: any[][]): string {
  if (!Array.isArray(range)) return "";
  return range
    .map((row) => Array.isArray(row) ? row.map(cellToText).filter(Boolean).join(" | ") : "")
    .filter(Boolean)
    .join("\n");
}

async function createCacheKey(provider: Provider, model: string, prompt: string, data: string): Promise<string> {
  const payload = JSON.stringify([provider, model, prompt, data]);
  if (!globalThis.crypto?.subtle) return "";
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const digestBytes = new Uint8Array(digest);
  return Array.from(digestBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getCachedResponse(key: string): string | undefined {
  if (!key) return undefined;
  synchronizeCacheEpoch();
  const fromMemory = memoryCache.get(key);
  if (fromMemory !== undefined) return fromMemory;
  const fromStorage = storageGet(`${CACHE_PREFIX}${key}`);
  if (fromStorage !== null) memoryCache.set(key, fromStorage);
  return fromStorage ?? undefined;
}

function storeCachedResponse(key: string, response: string): void {
  if (!key) return;
  synchronizeCacheEpoch();
  memoryCache.set(key, response);
  try {
    globalThis.localStorage?.setItem(`${CACHE_PREFIX}${key}`, response);
  } catch {
    // Keep the in-memory result when persistent storage is unavailable or full.
  }
}

function errorMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const error = (payload as ApiErrorPayload).error;
  return typeof error?.message === "string" ? error.message : undefined;
}

async function postGemini(model: string, prompt: string, data: string, apiKey: string): Promise<string> {
  const url = new URL(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`);
  url.searchParams.set("key", apiKey);
  const response = await fetch(url.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `Instruction:\n${prompt}\n\nWorksheet data:\n${data || "(no non-empty cells)"}` }] }],
    }),
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    if (response.status === 429) throw new Error("Gemini rate limit reached. Wait a moment and try again.");
    throw new Error(errorMessage(payload) ?? `Gemini returned HTTP ${response.status}.`);
  }
  const candidates = (payload as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> } | undefined)?.candidates;
  const text = candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini returned no text for this request.");
  return text;
}

async function postOpenAI(model: string, prompt: string, data: string, apiKey: string): Promise<string> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: `Instruction:\n${prompt}\n\nWorksheet data:\n${data || "(no non-empty cells)"}` }],
    }),
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    if (response.status === 429) throw new Error("OpenAI rate limit reached. Wait a moment and try again.");
    throw new Error(errorMessage(payload) ?? `OpenAI returned HTTP ${response.status}.`);
  }
  const message = (payload as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  } | undefined)?.choices?.[0]?.message?.content;
  const text = typeof message === "string"
    ? message.trim()
    : message?.map((part) => part.text ?? "").join("").trim();
  if (!text) throw new Error("OpenAI returned no text for this request.");
  return text;
}

async function postClaude(model: string, prompt: string, data: string, apiKey: string): Promise<string> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      messages: [{ role: "user", content: `Instruction:\n${prompt}\n\nWorksheet data:\n${data || "(no non-empty cells)"}` }],
    }),
  });
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    if (response.status === 429) throw new Error("Claude rate limit reached. Wait a moment and try again.");
    throw new Error(errorMessage(payload) ?? `Claude returned HTTP ${response.status}.`);
  }
  const content = (payload as { content?: Array<{ type?: string; text?: string }> } | undefined)?.content;
  const text = content?.filter((block) => block.type === "text").map((block) => block.text ?? "").join("").trim();
  if (!text) throw new Error("Claude returned no text for this request.");
  return text;
}

/**
 * Runs an AI prompt against the supplied worksheet values.
 * @param range The worksheet cells to include as context.
 * @param prompt The instruction sent to the configured AI provider.
 * @param model Optional model ID or configured alias.
 * @returns The provider response, or a readable error message for the cell.
 */
export async function AI(range: any[][], prompt: string, model?: string): Promise<string> {
  const { provider, model: activeModel } = resolveModel(model);
  const serializedRange = serializeRange(range);
  if (!activeModel) return "Choose an available Claude model in AI Settings before using the formula.";

  const apiKeyKey = provider === "GEMINI"
    ? "ai_gemini_key"
    : provider === "OPENAI" ? "ai_openai_key" : "ai_claude_key";
  const providerName = provider === "GEMINI" ? "Gemini" : provider === "OPENAI" ? "OpenAI" : "Claude";
  const apiKey = storageGet(apiKeyKey);
  if (!apiKey) {
    return `${providerName} API key is missing. Open AI Settings and add your ${providerName} API key.`;
  }

  let cacheKey = "";
  try {
    cacheKey = await createCacheKey(provider, activeModel, prompt, serializedRange);
  } catch {
    // A missing Web Crypto implementation only disables caching, not the formula.
  }
  const cached = getCachedResponse(cacheKey);
  if (cached !== undefined) return cached;

  try {
    const result = provider === "GEMINI"
      ? await postGemini(activeModel, prompt, serializedRange, apiKey)
      : provider === "OPENAI"
        ? await postOpenAI(activeModel, prompt, serializedRange, apiKey)
        : await postClaude(activeModel, prompt, serializedRange, apiKey);
    storeCachedResponse(cacheKey, result);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown network or provider error.";
    return `AI request failed: ${message}`;
  }
}

/**
 * Excel custom function that asks an AI model about a worksheet range.
 * @customfunction
 * @param range The worksheet cells to include as context.
 * @param prompt The instruction sent to the configured AI provider.
 * @param model Optional model ID or configured alias.
 * @returns The provider response, or a readable error message for the cell.
 */
export async function ASK(range: any[][], prompt: string, model?: string): Promise<string> {
  return AI(range, prompt, model);
}

declare const CustomFunctions: {
  associate(id: string, handler: typeof ASK): void;
};

CustomFunctions.associate("ASK", ASK);