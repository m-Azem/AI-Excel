import { DEFAULT_GEMINI_MODEL, normalizeModelId } from "../models";

type Provider = "GEMINI" | "OPENAI";

interface ModelAlias {
  alias: string;
  model: string;
}

const STORAGE_KEYS = {
  provider: "ai_provider",
  geminiKey: "ai_gemini_key",
  openaiKey: "ai_openai_key",
  defaultModel: "ai_default_model",
  aliases: "ai_model_aliases",
  cacheEpoch: "ai_cache_epoch",
} as const;

const DEFAULT_ALIASES: ModelAlias[] = [
  { alias: "hydrogen", model: "gemini-2.5-pro" },
  { alias: "neon", model: DEFAULT_GEMINI_MODEL },
];

const MODEL_SUGGESTIONS: Record<Provider, string> = {
  GEMINI: DEFAULT_GEMINI_MODEL,
  OPENAI: "gpt-4o-mini",
};

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing taskpane element: ${id}`);
  return element as T;
}

function readAliases(): ModelAlias[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.aliases);
    if (!stored) return DEFAULT_ALIASES.map((item) => ({ ...item }));
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return DEFAULT_ALIASES.map((item) => ({ ...item }));
    return parsed.filter((item): item is ModelAlias =>
      typeof item?.alias === "string" && typeof item?.model === "string",
    ).map(({ alias, model }) => ({ alias, model: normalizeModelId(model) }));
  } catch {
    return DEFAULT_ALIASES.map((item) => ({ ...item }));
  }
}

function setStatus(message: string, isError = false): void {
  const status = getElement<HTMLParagraphElement>("status");
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function appendAliasRow(alias = "", model = ""): void {
  const row = document.createElement("tr");
  const aliasCell = document.createElement("td");
  const modelCell = document.createElement("td");
  const removeCell = document.createElement("td");
  const aliasInput = document.createElement("input");
  const modelInput = document.createElement("input");
  const removeButton = document.createElement("button");

  aliasInput.type = "text";
  aliasInput.value = alias;
  aliasInput.placeholder = "hydrogen";
  aliasInput.setAttribute("aria-label", "Alias name");
  modelInput.type = "text";
  modelInput.value = model;
  modelInput.placeholder = "gemini-2.5-pro";
  modelInput.setAttribute("aria-label", "Model ID for alias");
  removeButton.type = "button";
  removeButton.className = "remove";
  removeButton.textContent = "×";
  removeButton.setAttribute("aria-label", "Remove alias");
  removeButton.addEventListener("click", () => row.remove());

  aliasCell.append(aliasInput);
  modelCell.append(modelInput);
  removeCell.append(removeButton);
  row.append(aliasCell, modelCell, removeCell);
  getElement<HTMLTableSectionElement>("alias-rows").append(row);
}

function updateModelSuggestion(): void {
  const provider = getElement<HTMLSelectElement>("provider").value as Provider;
  const modelInput = getElement<HTMLInputElement>("default-model");
  const previousSuggestion = modelInput.dataset.suggestion;
  const nextSuggestion = MODEL_SUGGESTIONS[provider];
  if (!modelInput.value || modelInput.value === previousSuggestion) {
    modelInput.value = nextSuggestion;
  }
  modelInput.placeholder = nextSuggestion;
  modelInput.dataset.suggestion = nextSuggestion;
}

function loadSettings(): void {
  const provider = localStorage.getItem(STORAGE_KEYS.provider);
  const providerInput = getElement<HTMLSelectElement>("provider");
  providerInput.value = provider === "OPENAI" ? "OPENAI" : "GEMINI";
  getElement<HTMLInputElement>("gemini-key").value = localStorage.getItem(STORAGE_KEYS.geminiKey) ?? "";
  getElement<HTMLInputElement>("openai-key").value = localStorage.getItem(STORAGE_KEYS.openaiKey) ?? "";
  const defaultModel = localStorage.getItem(STORAGE_KEYS.defaultModel) ?? "";
  getElement<HTMLInputElement>("default-model").value = normalizeModelId(defaultModel);

  const aliases = readAliases();
  (aliases.length ? aliases : [{ alias: "", model: "" }]).forEach(({ alias, model }) => appendAliasRow(alias, model));
  updateModelSuggestion();
}

function saveSettings(): void {
  const provider = getElement<HTMLSelectElement>("provider").value as Provider;
  const defaultModel = getElement<HTMLInputElement>("default-model").value.trim();
  const aliasRows = Array.from(getElement<HTMLTableSectionElement>("alias-rows").rows);
  const aliases: ModelAlias[] = [];

  for (const row of aliasRows) {
    const inputs = row.querySelectorAll<HTMLInputElement>("input");
    const alias = inputs[0]?.value.trim().toLowerCase() ?? "";
    const model = normalizeModelId(inputs[1]?.value ?? "");
    if (!alias && !model) continue;
    if (!alias || !model) {
      setStatus("Each alias needs both a name and a model ID.", true);
      return;
    }
    aliases.push({ alias, model });
  }

  const uniqueAliases = new Set(aliases.map(({ alias }) => alias));
  if (uniqueAliases.size !== aliases.length) {
    setStatus("Alias names must be unique.", true);
    return;
  }

  try {
    localStorage.setItem(STORAGE_KEYS.provider, provider);
    localStorage.setItem(STORAGE_KEYS.geminiKey, getElement<HTMLInputElement>("gemini-key").value.trim());
    localStorage.setItem(STORAGE_KEYS.openaiKey, getElement<HTMLInputElement>("openai-key").value.trim());
    localStorage.setItem(STORAGE_KEYS.defaultModel, normalizeModelId(defaultModel || MODEL_SUGGESTIONS[provider]));
    localStorage.setItem(STORAGE_KEYS.aliases, JSON.stringify(aliases));
    setStatus("Settings saved.");
  } catch {
    setStatus("Settings could not be saved in this Excel session.", true);
  }
}

function clearCache(): void {
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith("ai_cache_") && key !== STORAGE_KEYS.cacheEpoch) {
        localStorage.removeItem(key);
      }
    }
    const epoch = Number(localStorage.getItem(STORAGE_KEYS.cacheEpoch) ?? "0");
    localStorage.setItem(STORAGE_KEYS.cacheEpoch, String(epoch + 1));
    setStatus("Cached responses cleared.");
  } catch {
    setStatus("The response cache could not be cleared.", true);
  }
}

function initialize(): void {
  try {
    loadSettings();
    getElement<HTMLSelectElement>("provider").addEventListener("change", updateModelSuggestion);
    getElement<HTMLButtonElement>("use-suggestion").addEventListener("click", () => {
      const provider = getElement<HTMLSelectElement>("provider").value as Provider;
      getElement<HTMLInputElement>("default-model").value = MODEL_SUGGESTIONS[provider];
      setStatus("");
    });
    getElement<HTMLButtonElement>("add-alias").addEventListener("click", () => appendAliasRow());
    getElement<HTMLButtonElement>("save").addEventListener("click", saveSettings);
    getElement<HTMLButtonElement>("clear-cache").addEventListener("click", clearCache);
  } catch {
    setStatus("Settings could not be loaded. Check browser storage permissions.", true);
  }
}

document.addEventListener("DOMContentLoaded", initialize);