export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const MODEL_ID_REPLACEMENTS: Record<string, string> = {
  "gemini-2.5-flash": DEFAULT_GEMINI_MODEL,
};

export function normalizeModelId(modelId: string): string {
  const trimmedModelId = modelId.trim();
  return MODEL_ID_REPLACEMENTS[trimmedModelId.toLowerCase()] ?? trimmedModelId;
}
