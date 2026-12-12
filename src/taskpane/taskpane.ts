import { DEFAULT_GEMINI_MODEL, normalizeModelId } from "../models";

type Provider = "GEMINI" | "OPENAI" | "CLAUDE";

interface ModelAlias {
  alias: string;
  model: string;
}

interface AvailableModel {
  id: string;
  displayName: string;
  deprecated?: boolean;
}

interface ApiErrorPayload {
  error?: { message?: string };
}

const STORAGE_KEYS = {
  provider: "ai_provider",
  geminiKey: "ai_gemini_key",
  openaiKey: "ai_openai_key",
  claudeKey: "ai_claude_key",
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
  CLAUDE: "",
};

const API_KEY_FIELDS: Record<Provider, { elementId: string; name: string }> = {
  GEMINI: { elementId: "gemini-key", name: "Gemini" },
  OPENAI: { elementId: "openai-key", name: "OpenAI" },
  CLAUDE: { elementId: "claude-key", name: "Claude" },
};

let availableModels: AvailableModel[] = [];
let selectedAvailableModel = "";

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

async function fetchJson(url: string, init: RequestInit, providerName: string): Promise<unknown> {
  const response = await fetch(url, init);
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = (payload as ApiErrorPayload | undefined)?.error?.message;
    throw new Error(message ?? `${providerName} returned HTTP ${response.status}.`);
  }
  return payload;
}

async function listGeminiModels(apiKey: string): Promise<AvailableModel[]> {
  const models = new Map<string, AvailableModel>();
  let pageToken: string | undefined;
  do {
    const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
    url.searchParams.set("pageSize", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const payload = await fetchJson(url.toString(), {
      headers: { "x-goog-api-key": apiKey },
    }, "Gemini");
    const page = payload as {
      models?: Array<{
        name?: string;
        baseModelId?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
      nextPageToken?: string;
    } | undefined;
    for (const model of page?.models ?? []) {
      if (!model.supportedGenerationMethods?.includes("generateContent")) continue;
      const id = model.baseModelId || model.name?.replace(/^models\//, "");
      if (id) models.set(id, { id, displayName: model.displayName || id });
    }
    pageToken = page?.nextPageToken;
  } while (pageToken);
  return Array.from(models.values());
}

async function listOpenAIModels(apiKey: string): Promise<AvailableModel[]> {
  const payload = await fetchJson("https://api.openai.com/v1/models", {
    headers: { Authorization: `Bearer ${apiKey}` },
  }, "OpenAI");
  const data = (payload as { data?: Array<{ id?: string }> } | undefined)?.data ?? [];
  return data
    .map(({ id }) => id)
    .filter((id): id is string => typeof id === "string" && /^(gpt-|ft:gpt-|chatgpt-|o1(?:$|-)|o3(?:$|-)|o4(?:$|-))/.test(id))
    .map((id) => ({ id, displayName: id }));
}

async function listClaudeModels(apiKey: string): Promise<AvailableModel[]> {
  const models = new Map<string, AvailableModel>();
  let afterId: string | undefined;
  do {
    const url = new URL("https://api.anthropic.com/v1/models");
    url.searchParams.set("limit", "1000");
    if (afterId) url.searchParams.set("after_id", afterId);
    const payload = await fetchJson(url.toString(), {
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    }, "Claude");
    const page = payload as {
      data?: Array<{ id?: string; display_name?: string; lifecycle?: string }>;
      has_more?: boolean;
      last_id?: string | null;
    } | undefined;
    for (const model of page?.data ?? []) {
      if (!model.id || model.lifecycle === "retired") continue;
      models.set(model.id, {
        id: model.id,
        displayName: model.display_name || model.id,
        deprecated: model.lifecycle === "deprecated",
      });
    }
    if (page?.has_more && !page.last_id) {
      throw new Error("Claude returned another model page without a pagination cursor.");
    }
    afterId = page?.has_more && page.last_id ? page.last_id : undefined;
  } while (afterId);
  return Array.from(models.values());
}

async function listAvailableModels(provider: Provider, apiKey: string): Promise<AvailableModel[]> {
  if (provider === "GEMINI") return listGeminiModels(apiKey);
  if (provider === "OPENAI") return listOpenAIModels(apiKey);
  return listClaudeModels(apiKey);
}

function resetAvailableModels(): void {
  availableModels = [];
  selectedAvailableModel = "";
  getElement<HTMLInputElement>("model-search").value = "";
  setModelPickerOpen(false);
  updateModelPickerLabel();
  renderAvailableModels();
  updateSelectedModel();
}

function updateSelectedModel(): void {
  const model = selectedAvailableModel;
  getElement<HTMLElement>("selected-model").textContent = model || "No model selected";
  getElement<HTMLButtonElement>("add-selected-alias").disabled = !model;
}

function renderAvailableModels(): void {
  const options = getElement<HTMLDivElement>("available-model-options");
  const emptyState = getElement<HTMLParagraphElement>("model-empty-state");
  const query = getElement<HTMLInputElement>("model-search").value.trim().toLowerCase();
  const filteredModels = availableModels.filter((model) =>
    `${model.displayName} ${model.id}`.toLowerCase().includes(query),
  );
  options.replaceChildren();

  for (const model of filteredModels) {
    const option = document.createElement("button");
    const lifecycle = model.deprecated ? " (deprecated)" : "";
    option.type = "button";
    option.className = "model-option";
    option.textContent = `${model.displayName} — ${model.id}${lifecycle}`;
    option.setAttribute("aria-pressed", String(model.id === selectedAvailableModel));
    option.addEventListener("click", () => selectAvailableModel(model.id));
    options.append(option);
  }

  emptyState.hidden = filteredModels.length > 0;
  emptyState.textContent = availableModels.length
    ? "No models match your search."
    : "Find models to populate this list.";
}

function setModelPickerOpen(open: boolean): void {
  const trigger = getElement<HTMLButtonElement>("available-model-trigger");
  const popover = getElement<HTMLDivElement>("available-model-popover");
  popover.hidden = !open;
  trigger.setAttribute("aria-expanded", String(open));
  if (open) getElement<HTMLInputElement>("model-search").focus();
}

function selectAvailableModel(modelId: string): void {
  selectedAvailableModel = modelId;
  getElement<HTMLInputElement>("default-model").value = modelId;
  updateModelPickerLabel();
  updateSelectedModel();
  renderAvailableModels();
  setModelPickerOpen(false);
  getElement<HTMLButtonElement>("available-model-trigger").focus();
}

function updateModelPickerLabel(): void {
  const model = availableModels.find(({ id }) => id === selectedAvailableModel);
  getElement<HTMLSpanElement>("available-model-trigger-label").textContent = model
    ? `${model.displayName} — ${model.id}`
    : "Choose an available model";
}

async function discoverModels(): Promise<void> {
  const providerInput = getElement<HTMLSelectElement>("provider");
  const provider = providerInput.value as Provider;
  const keyField = API_KEY_FIELDS[provider];
  const keyInput = getElement<HTMLInputElement>(keyField.elementId);
  const apiKey = keyInput.value.trim();
  if (!apiKey) {
    setStatus(`Enter your ${keyField.name} API key to find available models.`, true);
    return;
  }

  const button = getElement<HTMLButtonElement>("discover-models");
  button.disabled = true;
  providerInput.disabled = true;
  keyInput.disabled = true;
  setStatus(`Checking models available to this ${keyField.name} API key...`);
  try {
    const models = await listAvailableModels(provider, apiKey);
    models.sort((left, right) => left.displayName.localeCompare(right.displayName));
    availableModels = models;
    const currentModel = normalizeModelId(getElement<HTMLInputElement>("default-model").value);
    selectedAvailableModel = models.some(({ id }) => id === currentModel) ? currentModel : "";
    updateModelPickerLabel();
    updateSelectedModel();
    renderAvailableModels();
    setStatus(models.length
      ? `Found ${models.length} models available to this ${keyField.name} API key.`
      : `No models supporting this add-in were found for ${keyField.name}.`, models.length === 0);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown model discovery error.";
    setStatus(`Could not load models: ${message}`, true);
  } finally {
    button.disabled = false;
    providerInput.disabled = false;
    keyInput.disabled = false;
  }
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

function addSelectedModelAlias(): void {
  const alias = getElement<HTMLInputElement>("new-alias-name").value.trim().toLowerCase();
  const model = selectedAvailableModel;
  if (!model) {
    setStatus("Find and select a model before adding an alias.", true);
    return;
  }
  if (!alias) {
    setStatus("Enter a name for the selected model.", true);
    return;
  }

  const rows = Array.from(getElement<HTMLTableSectionElement>("alias-rows").rows);
  const duplicate = rows.some((row) =>
    row.querySelector<HTMLInputElement>("input")?.value.trim().toLowerCase() === alias,
  );
  if (duplicate) {
    setStatus(`The alias "${alias}" already exists. Choose a different name.`, true);
    return;
  }

  appendAliasRow(alias, model);
  getElement<HTMLInputElement>("new-alias-name").value = "";
  setStatus(`Added "${alias}" for ${model}. Save settings to use it in formulas.`);
}

function modelProvider(model: string): Provider | undefined {
  const normalizedModel = normalizeModelId(model).toLowerCase();
  if (normalizedModel.startsWith("gemini-")) return "GEMINI";
  if (normalizedModel.startsWith("claude-")) return "CLAUDE";
  if (/^(gpt-|ft:gpt-|chatgpt-|o1(?:$|-)|o3(?:$|-)|o4(?:$|-))/.test(normalizedModel)) return "OPENAI";
  return undefined;
}

function updateModelSuggestion(): void {
  const provider = getElement<HTMLSelectElement>("provider").value as Provider;
  const modelInput = getElement<HTMLInputElement>("default-model");
  const previousSuggestion = modelInput.dataset.suggestion;
  const nextSuggestion = MODEL_SUGGESTIONS[provider];
  const configuredProvider = modelProvider(modelInput.value);
  if (!modelInput.value || modelInput.value === previousSuggestion || (configuredProvider && configuredProvider !== provider)) {
    modelInput.value = nextSuggestion;
  }
  modelInput.placeholder = nextSuggestion || "Choose a discovered Claude model";
  modelInput.dataset.suggestion = nextSuggestion;
  getElement<HTMLButtonElement>("use-suggestion").disabled = !nextSuggestion;
  document.querySelectorAll<HTMLElement>("[data-provider-key]").forEach((field) => {
    field.hidden = field.dataset.providerKey !== provider;
  });
}

function loadSettings(): void {
  const provider = localStorage.getItem(STORAGE_KEYS.provider);
  const providerInput = getElement<HTMLSelectElement>("provider");
  providerInput.value = provider === "OPENAI" || provider === "CLAUDE" ? provider : "GEMINI";
  getElement<HTMLInputElement>("gemini-key").value = localStorage.getItem(STORAGE_KEYS.geminiKey) ?? "";
  getElement<HTMLInputElement>("openai-key").value = localStorage.getItem(STORAGE_KEYS.openaiKey) ?? "";
  getElement<HTMLInputElement>("claude-key").value = localStorage.getItem(STORAGE_KEYS.claudeKey) ?? "";
  const defaultModel = localStorage.getItem(STORAGE_KEYS.defaultModel) ?? "";
  getElement<HTMLInputElement>("default-model").value = normalizeModelId(defaultModel);

  const aliases = readAliases();
  (aliases.length ? aliases : [{ alias: "", model: "" }]).forEach(({ alias, model }) => appendAliasRow(alias, model));
  updateModelSuggestion();
  resetAvailableModels();
}

function saveSettings(): void {
  const provider = getElement<HTMLSelectElement>("provider").value as Provider;
  const defaultModel = getElement<HTMLInputElement>("default-model").value.trim();
  if (provider === "CLAUDE" && !defaultModel) {
    setStatus("Choose or enter a Claude model before saving.", true);
    return;
  }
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
    localStorage.setItem(STORAGE_KEYS.claudeKey, getElement<HTMLInputElement>("claude-key").value.trim());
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
    getElement<HTMLSelectElement>("provider").addEventListener("change", () => {
      updateModelSuggestion();
      resetAvailableModels();
    });
    getElement<HTMLButtonElement>("use-suggestion").addEventListener("click", () => {
      const provider = getElement<HTMLSelectElement>("provider").value as Provider;
      getElement<HTMLInputElement>("default-model").value = MODEL_SUGGESTIONS[provider];
      setStatus("");
    });
    getElement<HTMLButtonElement>("discover-models").addEventListener("click", () => void discoverModels());
    const modelPicker = getElement<HTMLDivElement>("model-picker");
    const modelTrigger = getElement<HTMLButtonElement>("available-model-trigger");
    const modelOptions = getElement<HTMLDivElement>("available-model-options");
    modelTrigger.addEventListener("click", () => {
      setModelPickerOpen(getElement<HTMLDivElement>("available-model-popover").hidden);
    });
    getElement<HTMLInputElement>("model-search").addEventListener("input", renderAvailableModels);
    modelPicker.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        setModelPickerOpen(false);
        modelTrigger.focus();
        return;
      }

      const options = Array.from(modelOptions.querySelectorAll<HTMLButtonElement>(".model-option"));
      if (event.key === "ArrowDown" && event.target === getElement<HTMLInputElement>("model-search")) {
        event.preventDefault();
        options[0]?.focus();
        return;
      }
      const currentIndex = options.indexOf(event.target as HTMLButtonElement);
      if (currentIndex < 0 || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
      event.preventDefault();
      const nextIndex = event.key === "ArrowDown"
        ? Math.min(currentIndex + 1, options.length - 1)
        : Math.max(currentIndex - 1, 0);
      options[nextIndex]?.focus();
    });
    document.addEventListener("click", (event) => {
      if (event.target instanceof Node && !modelPicker.contains(event.target)) {
        setModelPickerOpen(false);
      }
    });
    getElement<HTMLButtonElement>("add-selected-alias").addEventListener("click", addSelectedModelAlias);
    getElement<HTMLButtonElement>("add-alias").addEventListener("click", () => appendAliasRow());
    getElement<HTMLButtonElement>("save").addEventListener("click", saveSettings);
    getElement<HTMLButtonElement>("clear-cache").addEventListener("click", clearCache);
  } catch {
    setStatus("Settings could not be loaded. Check browser storage permissions.", true);
  }
}

document.addEventListener("DOMContentLoaded", initialize);